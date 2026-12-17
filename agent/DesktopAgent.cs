using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Timer = System.Threading.Timer;

namespace WdbScrcpy {
    // Standalone agent. No references to WDB sources, service internals or secrets.
    public static class DesktopAgent {
        const int MaxFrame = 1024 * 1024;
        static readonly object WriteLock = new object();
        static readonly HashSet<ushort> Keys = new HashSet<ushort>();
        static readonly HashSet<int> Buttons = new HashSet<int>();
        static volatile bool Running;
        static long LastPing;
        static NetworkStream Stream;
        static Process Encoder;
        static IntPtr EncoderJob;
        static System.Drawing.Rectangle Bounds;
        static bool ReadOnly;
        static long EncodedFrames;
        [DllImport("kernel32.dll")] static extern uint SetErrorMode(uint mode);
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] static extern bool SetPhysicalCursorPos(int x, int y);
        [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
        [StructLayout(LayoutKind.Sequential)] struct RECT { public int left,top,right,bottom; }
        delegate bool MonitorCallback(IntPtr monitor, IntPtr dc, ref RECT rectangle, IntPtr data);
        [DllImport("user32.dll")] static extern bool EnumDisplayMonitors(IntPtr dc,IntPtr clip,MonitorCallback callback,IntPtr data);
        static System.Drawing.Rectangle[] PhysicalMonitors() {
            var previous=SetThreadDpiAwarenessContext(new IntPtr(-4));
            try {
                var monitors=new List<System.Drawing.Rectangle>();
                MonitorCallback collect=delegate(IntPtr monitor,IntPtr dc,ref RECT r,IntPtr data) { monitors.Add(new System.Drawing.Rectangle(r.left,r.top,r.right-r.left,r.bottom-r.top)); return true; };
                if (!EnumDisplayMonitors(IntPtr.Zero,IntPtr.Zero,collect,IntPtr.Zero)) throw new InvalidOperationException("Monitor enumeration failed");
                return monitors.ToArray();
            } finally { if(previous!=IntPtr.Zero) SetThreadDpiAwarenessContext(previous); }
        }
        [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint mapType);
        [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint count, INPUT[] inputs, int size);
        [DllImport("user32.dll", SetLastError=true)] static extern IntPtr OpenInputDesktop(uint flags, bool inherit, uint access);
        [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr desktop);
        [DllImport("user32.dll", SetLastError=true)] static extern bool GetUserObjectInformation(IntPtr obj, int index, StringBuilder info, int length, out int needed);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
        [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr job, int infoClass, ref JOBLIMIT info, uint length);
        [DllImport("kernel32.dll", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
        [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
        [StructLayout(LayoutKind.Sequential)] struct BASICLIMIT {
            public long processTime, jobTime; public uint flags; public UIntPtr minWorkingSet, maxWorkingSet;
            public uint activeProcessLimit; public UIntPtr affinity; public uint priorityClass, schedulingClass;
        }
        [StructLayout(LayoutKind.Sequential)] struct IOCOUNTERS { public ulong readOps, writeOps, otherOps, readBytes, writeBytes, otherBytes; }
        [StructLayout(LayoutKind.Sequential)] struct JOBLIMIT {
            public BASICLIMIT basic; public IOCOUNTERS io; public UIntPtr processMemoryLimit, jobMemoryLimit, peakProcessMemory, peakJobMemory;
        }
        static void OwnEncoder() {
            EncoderJob=CreateJobObject(IntPtr.Zero,null);
            var limit=new JOBLIMIT { basic=new BASICLIMIT { flags=0x2000 } };
            if (EncoderJob==IntPtr.Zero || !SetInformationJobObject(EncoderJob,9,ref limit,(uint)Marshal.SizeOf(typeof(JOBLIMIT))) || !AssignProcessToJobObject(EncoderJob,Encoder.Handle))
                throw new InvalidOperationException("Cannot establish encoder process ownership");
        }
        [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION data; }
        [StructLayout(LayoutKind.Explicit)] struct UNION {
            [FieldOffset(0)] public MOUSE mouse;
            [FieldOffset(0)] public KEY key;
        }
        [StructLayout(LayoutKind.Sequential)] struct MOUSE { public int x, y; public uint data, flags, time; public UIntPtr extra; }
        [StructLayout(LayoutKind.Sequential)] struct KEY { public ushort vk, scan; public uint flags, time; public UIntPtr extra; }

        static void EnsureDesktop() {
            IntPtr desktop = OpenInputDesktop(0, false, 1);
            if (desktop == IntPtr.Zero) throw new InvalidOperationException("DESKTOP_UNAVAILABLE: desktop is locked or inaccessible");
            try {
                int needed; var name = new StringBuilder(256);
                if (!GetUserObjectInformation(desktop, 2, name, 512, out needed) || !String.Equals(name.ToString(), "Default", StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("DESKTOP_UNAVAILABLE: secure desktop cannot be controlled");
            } finally { CloseDesktop(desktop); }
        }
        static void Send(int type, byte[] payload) {
            if (payload.Length > MaxFrame) throw new InvalidDataException("Frame too large");
            int length = payload.Length + 1;
            byte[] header = { (byte)(length >> 24), (byte)(length >> 16), (byte)(length >> 8), (byte)length, (byte)type };
            lock (WriteLock) { Stream.Write(header, 0, 5); Stream.Write(payload, 0, payload.Length); }
        }
        static void SendJson(int type, object value) { Send(type, Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(value))); }
        static byte[] ReadExact(int count) {
            var bytes = new byte[count]; int offset = 0;
            while (offset < count) { int n = Stream.Read(bytes, offset, count-offset); if (n == 0) throw new EndOfStreamException(); offset += n; }
            return bytes;
        }
        static Dictionary<string, object> ReadMessage() {
            byte[] h = ReadExact(5);
            long length = ((long)h[0] << 24) | ((long)h[1] << 16) | ((long)h[2] << 8) | h[3];
            if (length < 1 || length > MaxFrame + 1 || h[4] != 3) throw new InvalidDataException("Invalid control frame");
            return new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(ReadExact((int)length-1)));
        }
        static void Inject(INPUT input) {
            if (SendInput(1, new INPUT[] { input }, Marshal.SizeOf(typeof(INPUT))) != 1) throw new InvalidOperationException("INPUT_REJECTED: UIPI or desktop boundary");
        }
        static bool Extended(ushort vk) { return (vk >= 0x21 && vk <= 0x2e) || vk == 0xa3 || vk == 0xa5 || vk == 0x5b || vk == 0x5c; }
        static void Key(ushort vk, bool down) {
            Inject(new INPUT { type=1, data=new UNION { key=new KEY { vk=vk, scan=(ushort)(MapVirtualKey(vk,4)&0xff), flags=(down ? 0u : 2u) | (Extended(vk) ? 1u : 0u) } } });
        }
        static void Button(int button, bool down) {
            uint[] downs = { 2, 32, 8, 128, 128 }; uint[] ups = { 4, 64, 16, 256, 256 };
            Inject(new INPUT { type=0, data=new UNION { mouse=new MOUSE { flags=down ? downs[button] : ups[button], data=button < 3 ? 0u : (uint)(button-2) } } });
        }
        static ushort VirtualKey(string code) {
            if (code.Length == 4 && code.StartsWith("Key") && code[3] >= 'A' && code[3] <= 'Z') return code[3];
            if (code.Length == 6 && code.StartsWith("Digit") && code[5] >= '0' && code[5] <= '9') return code[5];
            int n; if (code.StartsWith("F") && Int32.TryParse(code.Substring(1), out n) && n >= 1 && n <= 24) return (ushort)(111+n);
            var map = new Dictionary<string, ushort> {
                {"Enter",13},{"Escape",27},{"Tab",9},{"Space",32},{"Backspace",8},{"Delete",46},{"Insert",45},
                {"Home",36},{"End",35},{"PageUp",33},{"PageDown",34},{"ArrowLeft",37},{"ArrowUp",38},{"ArrowRight",39},{"ArrowDown",40},
                {"ShiftLeft",160},{"ShiftRight",161},{"ControlLeft",162},{"ControlRight",163},{"AltLeft",164},{"AltRight",165},
                {"MetaLeft",91},{"MetaRight",92},{"CapsLock",20},{"Minus",189},{"Equal",187},{"BracketLeft",219},{"BracketRight",221},
                {"Backslash",220},{"Semicolon",186},{"Quote",222},{"Backquote",192},{"Comma",188},{"Period",190},{"Slash",191}
            };
            ushort key; if (!map.TryGetValue(code, out key)) throw new InvalidDataException("Unsupported key"); return key;
        }
        static void Release() {
            foreach (ushort key in Keys) { try { Key(key, false); } catch {} } Keys.Clear();
            foreach (int button in Buttons) { try { Button(button, false); } catch {} } Buttons.Clear();
        }
        static void Control(Dictionary<string, object> msg) {
            string type = (string)msg["type"];
            if (type == "ping") { Interlocked.Exchange(ref LastPing, Stopwatch.GetTimestamp()); return; }
            if (type == "stop") { Running=false; return; }
            if (type == "release") { Release(); return; }
            if (ReadOnly) throw new InvalidOperationException("CONTROL_DISABLED");
            EnsureDesktop();
            var monitors=PhysicalMonitors();
            if (monitors.Length <= MonitorIndex || monitors[MonitorIndex] != Bounds) throw new InvalidOperationException("DISPLAY_CHANGED: restart with current monitor layout");
            if (type == "pointer") {
                double x=Convert.ToDouble(msg["x"]), y=Convert.ToDouble(msg["y"]);
                if (Double.IsNaN(x) || Double.IsNaN(y) || x<0 || x>1 || y<0 || y>1) throw new InvalidDataException("Invalid position");
                System.Drawing.Rectangle desktop=monitors[0];for(int i=1;i<monitors.Length;i++)desktop=System.Drawing.Rectangle.Union(desktop,monitors[i]);
                int px=Bounds.X+(int)Math.Round(x*(Bounds.Width-1)),py=Bounds.Y+(int)Math.Round(y*(Bounds.Height-1));
                // Absolute virtual-desktop input generates normal Windows mouse
                // movement/hover events without DPI-virtualized cursor APIs.
                Inject(new INPUT { type=0, data=new UNION { mouse=new MOUSE { x=(int)Math.Round((px-desktop.X)*65535.0/Math.Max(1,desktop.Width-1)), y=(int)Math.Round((py-desktop.Y)*65535.0/Math.Max(1,desktop.Height-1)), flags=0xc001 } } });
            } else if (type == "button") {
                int button=Convert.ToInt32(msg["button"]); if (button<0 || button>4) throw new InvalidDataException("Invalid button");
                bool down=(bool)msg["down"]; Button(button,down); if (down) Buttons.Add(button); else Buttons.Remove(button);
            } else if (type == "key") {
                ushort vk=VirtualKey((string)msg["code"]); bool down=(bool)msg["down"];
                Key(vk,down); if (down) Keys.Add(vk); else Keys.Remove(vk);
            } else if (type == "wheel") {
                int delta=Convert.ToInt32(msg["delta"]); if (Math.Abs((long)delta)>1200) throw new InvalidDataException("Invalid wheel");
                Inject(new INPUT { type=0, data=new UNION { mouse=new MOUSE { flags=0x800, data=unchecked((uint)delta) } } });
            } else if (type == "text") {
                string text=(string)msg["text"]; if (text.Length>16384 || text.IndexOf('\0')>=0) throw new InvalidDataException("Invalid text");
                foreach(char ch in text) {
                    Inject(new INPUT { type=1, data=new UNION { key=new KEY { scan=ch, flags=4 } } });
                    Inject(new INPUT { type=1, data=new UNION { key=new KEY { scan=ch, flags=6 } } });
                }
            } else throw new InvalidDataException("Unsupported control");
        }
        static bool ProbeEncoder(string ffmpeg,string args,out string diagnostics) {
            Encoder=new Process { StartInfo=new ProcessStartInfo(ffmpeg,args) { UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true } };
            try {
                Encoder.Start(); OwnEncoder();
                var stdout=Encoder.StandardOutput.ReadToEndAsync(); var stderr=Encoder.StandardError.ReadToEndAsync();
                if(!Encoder.WaitForExit(8000)) { Encoder.Kill(); Encoder.WaitForExit(2000); diagnostics="probe timed out"; return false; }
                diagnostics="exit " + Encoder.ExitCode + ": " + stderr.Result;
                if(diagnostics.Length>2048) diagnostics=diagnostics.Substring(diagnostics.Length-2048);
                return Encoder.ExitCode==0;
            } finally {
                try { if(!Encoder.HasExited) Encoder.Kill(); } catch {}
                Encoder.Dispose(); Encoder=null;
                if(EncoderJob!=IntPtr.Zero) { CloseHandle(EncoderJob); EncoderJob=IntPtr.Zero; }
            }
        }
        static bool ProbeQuickSync(string ffmpeg,ref string prefix,out string diagnostics) {
            string original=prefix; diagnostics="";
            foreach(int mode in new int[] {1,0}) {
                string candidate=original+" -low_power "+mode;
                if(ProbeEncoder(ffmpeg,candidate+" -frames:v 4 -f null -",out diagnostics)) { prefix=candidate; return true; }
            }
            return false;
        }
        [StructLayout(LayoutKind.Sequential,CharSet=CharSet.Unicode)] struct MONITORINFOEX {
            public int size; public RECT monitor,work; public uint flags;
            [MarshalAs(UnmanagedType.ByValTStr,SizeConst=32)] public string device;
        }
        [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr monitor,ref MONITORINFOEX info);
        [DllImport("gdi32.dll",CharSet=CharSet.Unicode)] static extern IntPtr CreateDC(string driver,string device,string output,IntPtr init);
        [DllImport("gdi32.dll")] static extern int GetDeviceCaps(IntPtr dc,int index);
        [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
        static int DesktopRefreshRate(int index) {
            int current=0,rate=0;
            MonitorCallback read=delegate(IntPtr monitor,IntPtr unused,ref RECT rectangle,IntPtr data) {
                if(current++==index) {
                    var info=new MONITORINFOEX { size=Marshal.SizeOf(typeof(MONITORINFOEX)) };
                    if(GetMonitorInfo(monitor,ref info)) {
                        IntPtr dc=CreateDC("DISPLAY",info.device,null,IntPtr.Zero);
                        if(dc!=IntPtr.Zero) { try { rate=GetDeviceCaps(dc,116); } finally { DeleteDC(dc); } }
                    }
                }
                return true;
            };
            EnumDisplayMonitors(IntPtr.Zero,IntPtr.Zero,read,IntPtr.Zero);
            if(rate<2 || rate>240) throw new InvalidOperationException("Cannot determine desktop refresh rate; specify --max-fps");
            return rate;
        }
        static int MonitorIndex;
        public static void Run(int port, string token, string ffmpeg, int monitor, double fps, int bitrate, int maxSize, bool readOnly, string readyPath) {
            if ((port!=0 && port<1024) || port<0 || port>65535 || token.Length!=64 || Double.IsNaN(fps) || Double.IsInfinity(fps) || fps<0 || fps>240 || bitrate<0 || maxSize<0 || maxSize>65535) throw new ArgumentException("Invalid configuration");
            SetProcessDPIAware(); SetErrorMode(0x0002); EnsureDesktop();
            if(Process.GetCurrentProcess().SessionId==0) throw new InvalidOperationException("DESKTOP_UNAVAILABLE: Session 0 is not a user desktop");
            var screens=PhysicalMonitors();
            if (monitor<0 || monitor>=screens.Length) throw new ArgumentException("MONITOR_UNAVAILABLE");
            MonitorIndex=monitor; Bounds=screens[monitor]; ReadOnly=readOnly;
            var listener=new TcpListener(IPAddress.Loopback,port); TcpClient client=null; Timer timer=null; Thread reader=null; CursorMonitor cursor=null;
            try {
                listener.Start(1);
                File.WriteAllText(readyPath+".tmp",new JavaScriptSerializer().Serialize(new {port=((IPEndPoint)listener.LocalEndpoint).Port}));
                File.Move(readyPath+".tmp",readyPath);
                Console.WriteLine("WDB_SCRCPY_READY"); Console.Out.Flush();
                var accept=listener.BeginAcceptTcpClient(null,null);
                if (!accept.AsyncWaitHandle.WaitOne(45000)) throw new TimeoutException("No client connected within 45 seconds");
                client=listener.EndAcceptTcpClient(accept); listener.Stop();
                client.NoDelay=true; client.SendTimeout=10000; client.ReceiveTimeout=10000; Stream=client.GetStream();
                var auth=ReadMessage();
                if ((string)auth["type"]!="auth" || (string)auth["token"]!=token || Convert.ToInt32(auth["version"])!=1) throw new InvalidDataException("Authentication failed");
                if (fps == 0) fps = DesktopRefreshRate(monitor); // No user cap; capture at the desktop refresh cadence.
                if (bitrate == 0) bitrate = 8000000;
                double scale=maxSize == 0 ? 1.0 : Math.Min(1.0,(double)maxSize/Math.Max(Bounds.Width,Bounds.Height));
                int width=Math.Max(2,((int)(Bounds.Width*scale)/2)*2), height=Math.Max(2,((int)(Bounds.Height*scale)/2)*2);
                if(width>8192 || height>8192) throw new InvalidOperationException("Unsupported capture dimensions; use --max-size");
                // Keep the capture cadence even on an unchanged desktop. With
                // event-only frames, encoder/filter stages may hold the latest
                // interaction until a later desktop update (hundreds of ms).
                string source=String.Format(System.Globalization.CultureInfo.InvariantCulture,
                    "-hide_banner -loglevel warning -f lavfi -i \"ddagrab=output_idx={0}:framerate={1}:draw_mouse={2}:dup_frames=1",monitor,fps,readOnly?1:0);
                string capture=source+String.Format(System.Globalization.CultureInfo.InvariantCulture,
                    ",scale_d3d11=width={0}:height={1}:format=nv12",width,height);
                string rate=String.Format(System.Globalization.CultureInfo.InvariantCulture," -b:v {0} -g {1} -bf 0",bitrate,Math.Max(1,(int)Math.Ceiling(fps)));
                string qsvOptions=" -an -c:v h264_qsv -preset veryfast -look_ahead 0 -async_depth 1"+rate;
                string prefix=source+String.Format(System.Globalization.CultureInfo.InvariantCulture,
                    ",hwmap=derive_device=qsv,format=qsv,vpp_qsv=w={0}:h={1}:format=nv12:async_depth=1\"",width,height)+qsvOptions;
                string backend="quick-sync-vpp", scaler="quick-sync", probeError;
                bool found=ProbeQuickSync(ffmpeg,ref prefix,out probeError);
                if(!found) {
                    Console.Error.WriteLine("Quick Sync scaling unavailable: "+probeError);
                    prefix=capture+",hwmap=derive_device=qsv,format=qsv\""+qsvOptions;
                    backend="quick-sync-gpu"; scaler="direct3d11";
                    found=ProbeQuickSync(ffmpeg,ref prefix,out probeError);
                }
                if(!found) {
                    Console.Error.WriteLine("Quick Sync GPU mapping unavailable: "+probeError);
                    prefix=capture+",hwdownload,format=nv12\""+qsvOptions; backend="quick-sync";
                    found=ProbeQuickSync(ffmpeg,ref prefix,out probeError);
                }
                if(!found) {
                    string mf=capture+",hwdownload,format=nv12\" -an -c:v h264_mf -flags +low_delay -rate_control cbr -scenario display_remoting"+rate;
                    prefix=mf+" -hw_encoding 1"; backend="media-foundation-hardware";
                    found=ProbeEncoder(ffmpeg,prefix+" -frames:v 4 -f null -",out probeError);
                    if(!found) {
                        Console.Error.WriteLine("Hardware encoder unavailable: "+probeError+"; checking system software encoder");
                        prefix=mf+" -hw_encoding 0"; backend="media-foundation-software";
                        found=ProbeEncoder(ffmpeg,prefix+" -frames:v 4 -f null -",out probeError);
                    }
                }
                if(!found) throw new InvalidOperationException("ENCODER_UNAVAILABLE: " + probeError);
                string args=prefix+" -fps_mode passthrough -flush_packets 1 -progress pipe:2 -stats_period 1 -f nut pipe:1";
                Encoder=new Process { StartInfo=new ProcessStartInfo(ffmpeg,args) { UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,RedirectStandardInput=true } };
                string diagnostics="";
                Encoder.ErrorDataReceived+=(s,e)=>{
                    if(e.Data==null) return;
                    long frameCount;
                    if(e.Data.StartsWith("frame=") && Int64.TryParse(e.Data.Substring(6),out frameCount)) Interlocked.Exchange(ref EncodedFrames,frameCount);
                    else if(!e.Data.Contains("=")) lock(WriteLock) { diagnostics=e.Data.Length>2048 ? e.Data.Substring(0,2048) : e.Data; }
                };
                Encoder.Start(); OwnEncoder(); Encoder.BeginErrorReadLine();
                SendJson(1,new { version=1, codec="h264", container="nut", capture="desktop-duplication", scaling=scaler, encoder=backend, lowPower=prefix.Contains("-low_power 1"), width=width,height=height,fps=fps,monitor=monitor,
                    bounds=new { x=Bounds.X,y=Bounds.Y,width=Bounds.Width,height=Bounds.Height },
                    capabilities=new { video=true, keyboard=!readOnly,mouse=!readOnly,text=!readOnly,cursor=!readOnly,audio=false,clipboard=false,touch=false,gamepad=false,virtualDisplay=false } });
                Running=true; LastPing=Stopwatch.GetTimestamp(); long start=LastPing;
                if(!readOnly)cursor=new CursorMonitor(payload=>Send(6,payload),error=>{if(Running)try{SendJson(4,new {message=error.Message});}catch{}Running=false;try{client.Close();}catch{}try{if(!Encoder.HasExited)Encoder.Kill();}catch{}});
                timer=new Timer(s=>{
                    long now=Stopwatch.GetTimestamp();
                    try { SendJson(5,new { encodedFrames=Interlocked.Read(ref EncodedFrames),elapsedMs=(long)((now-start)*1000.0/Stopwatch.Frequency) }); } catch { Running=false; try { client.Close(); } catch {} try { if(!Encoder.HasExited) Encoder.Kill(); } catch {} }
                    if ((now-Interlocked.Read(ref LastPing))/(double)Stopwatch.Frequency>15 || (now-start)/(double)Stopwatch.Frequency>3600) {
                        Running=false; try { client.Close(); } catch {} try { if(!Encoder.HasExited) Encoder.Kill(); } catch {}
                    }
                },null,1000,1000);
                reader=new Thread(()=>{
                    try { while(Running) Control(ReadMessage()); }
                    catch(Exception e) { if(Running) try { SendJson(4,new { message=e.Message }); } catch {} }
                    finally { Running=false; Release(); try { if(!Encoder.HasExited) Encoder.Kill(); } catch {} }
                }); reader.IsBackground=true; reader.Start();
                var buffer=new byte[65536]; int count;
                while(Running && (count=Encoder.StandardOutput.BaseStream.Read(buffer,0,buffer.Length))>0) {
                    var bytes=new byte[count]; Buffer.BlockCopy(buffer,0,bytes,0,count); Send(2,bytes);
                }
                if (Running) throw new InvalidOperationException("ENCODER_EXITED: " + diagnostics);
            } catch(Exception e) {
                if(Stream!=null) try { SendJson(4,new { message=e.Message }); } catch {}
                throw;
            } finally {
                Running=false; if(timer!=null) timer.Dispose();
                if(client!=null) client.Close(); listener.Stop();
                if(cursor!=null)cursor.Dispose();
                if(Encoder!=null) { try { if(!Encoder.HasExited) Encoder.Kill(); Encoder.WaitForExit(5000); } catch {} Encoder.Dispose(); }
                if(EncoderJob!=IntPtr.Zero) { CloseHandle(EncoderJob); EncoderJob=IntPtr.Zero; }
                if(reader!=null) reader.Join(2000); Release();
            }
        }
    }
}
