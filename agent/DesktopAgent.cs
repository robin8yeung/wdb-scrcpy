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
        static volatile bool Running;
        static long LastPing;
        static NetworkStream Stream;
        static Process Encoder;
        static IntPtr EncoderJob;
        static System.Drawing.Rectangle Bounds;
        static bool ReadOnly;
        static IInputBackend Input;
        static long EncodedFrames;
        [DllImport("kernel32.dll")] static extern uint SetErrorMode(uint mode);
        [DllImport("user32.dll")] internal static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] static extern bool GetPhysicalCursorPos(out System.Drawing.Point point);
        static readonly PointerProgress Pointer = new PointerProgress();
        [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
        static bool PhysicalCursor(out System.Drawing.Point point) {
            var previous=SetThreadDpiAwarenessContext(new IntPtr(-4));
            try { return GetPhysicalCursorPos(out point); }
            finally { if(previous!=IntPtr.Zero) SetThreadDpiAwarenessContext(previous); }
        }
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
        internal static void EnsureDesktop() {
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
            byte[] packet = new byte[payload.Length+5];
            packet[0]=(byte)(length>>24); packet[1]=(byte)(length>>16); packet[2]=(byte)(length>>8); packet[3]=(byte)length; packet[4]=(byte)type;
            Buffer.BlockCopy(payload,0,packet,5,payload.Length);
            lock (WriteLock) { Stream.Write(packet,0,packet.Length); }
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
        static void Release() {
            Pointer.Reset();
            if(Input==null)return;
            try { string summary=Input.Execute(new InputCommand { type="release" });if(summary!=null)Console.WriteLine(summary); }
            catch(Exception error){Console.Error.WriteLine(error.Message);}
        }
        static void Control(Dictionary<string, object> msg) {
            string type = (string)msg["type"];
            if (type == "ping") {
                Interlocked.Exchange(ref LastPing, Stopwatch.GetTimestamp());
                System.Drawing.Point actual;
                if (!ReadOnly) { Input.Execute(new InputCommand { type="ping" }); if(PhysicalCursor(out actual))Pointer.Observe(actual,Stopwatch.GetTimestamp()); }
                return;
            }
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
                System.Drawing.Point actual;
                if (PhysicalCursor(out actual)) Pointer.Request(new System.Drawing.Point(px,py),actual,Stopwatch.GetTimestamp());
                // Absolute virtual-desktop input generates normal Windows mouse
                // movement/hover events without DPI-virtualized cursor APIs.
                Input.Execute(new InputCommand { type="pointer",
                    x=(int)Math.Round((px-desktop.X)*65535.0/Math.Max(1,desktop.Width-1)),
                    y=(int)Math.Round((py-desktop.Y)*65535.0/Math.Max(1,desktop.Height-1)) });
            } else if (type == "button") {
                Input.Execute(new InputCommand { type=type,button=Convert.ToInt32(msg["button"]),down=(bool)msg["down"] });
            } else if (type == "key") {
                Input.Execute(new InputCommand { type=type,code=(string)msg["code"],down=(bool)msg["down"] });
            } else if (type == "wheel") {
                Input.Execute(new InputCommand { type=type,delta=Convert.ToInt32(msg["delta"]) });
            } else if (type == "text") {
                Input.Execute(new InputCommand { type=type,text=(string)msg["text"] });
            } else throw new InvalidDataException("Unsupported control");
        }
        static bool ProbeEncoder(string ffmpeg,string args,out string diagnostics) {
            Encoder=new Process { StartInfo=new ProcessStartInfo(ffmpeg,args) { UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true } };
            try {
                Encoder.Start(); OwnEncoder();
                var stdout=Encoder.StandardOutput.ReadToEndAsync(); var stderr=Encoder.StandardError.ReadToEndAsync();
                if(!Encoder.WaitForExit(8000)) { Encoder.Kill(); Encoder.WaitForExit(2000); diagnostics="probe timed out"; return false; }
                diagnostics=Encoder.ExitCode==0 ? stdout.Result.Trim() : "exit " + Encoder.ExitCode + ": " + stderr.Result;
                if(diagnostics.Length>2048) diagnostics=diagnostics.Substring(diagnostics.Length-2048);
                return Encoder.ExitCode==0;
            } finally {
                try { if(!Encoder.HasExited) Encoder.Kill(); } catch {}
                Encoder.Dispose(); Encoder=null;
                if(EncoderJob!=IntPtr.Zero) { CloseHandle(EncoderJob); EncoderJob=IntPtr.Zero; }
            }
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
        public static void Run(int port, string token, string ffmpeg, int monitor, double fps, int bitrate, int maxSize, bool readOnly, bool elevatedControl, string readyPath) {
            if ((port!=0 && port<1024) || port<0 || port>65535 || token.Length!=64 || Double.IsNaN(fps) || Double.IsInfinity(fps) || fps<0 || fps>240 || bitrate<0 || maxSize<0 || maxSize>65535) throw new ArgumentException("Invalid configuration");
            if(readOnly && elevatedControl)throw new ArgumentException("Elevated control and read-only are mutually exclusive");
            SetProcessDPIAware(); SetErrorMode(0x0002); EnsureDesktop();
            if(Process.GetCurrentProcess().SessionId==0) throw new InvalidOperationException("DESKTOP_UNAVAILABLE: Session 0 is not a user desktop");
            var screens=PhysicalMonitors();
            if (monitor<0 || monitor>=screens.Length) throw new ArgumentException("MONITOR_UNAVAILABLE");
            MonitorIndex=monitor; Bounds=screens[monitor]; ReadOnly=readOnly;
            var listener=new TcpListener(IPAddress.Loopback,port); TcpClient client=null; Timer timer=null; Thread reader=null; CursorMonitor cursor=null;
            try {
                // Obtain the explicit UAC authorization before declaring the server ready.
                if(elevatedControl)Input=new ElevatedInput();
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
                if (!readOnly) { EnsureDesktop(); if(Input==null)Input=new WinRtInput();Input.Execute(new InputCommand { type="ping" }); }
                if (fps == 0) fps = DesktopRefreshRate(monitor); // No user cap; capture at the desktop refresh cadence.
                if (bitrate == 0) bitrate = 8000000;
                double scale=maxSize == 0 ? 1.0 : Math.Min(1.0,(double)maxSize/Math.Max(Bounds.Width,Bounds.Height));
                int width=Math.Max(2,((int)(Bounds.Width*scale)/2)*2), height=Math.Max(2,((int)(Bounds.Height*scale)/2)*2);
                if(width>8192 || height>8192) throw new InvalidOperationException("Unsupported capture dimensions; use --max-size");
                string captureArgs=String.Format(System.Globalization.CultureInfo.InvariantCulture,
                    "--monitor {0} --fps {1} --bitrate {2} --max-size {3} --cursor {4}",monitor,fps,bitrate,maxSize,readOnly?1:0);
                string metadata;
                if(!ProbeEncoder(ffmpeg,captureArgs+" --probe",out metadata)) throw new InvalidOperationException("ENCODER_UNAVAILABLE: "+metadata);
                var selected=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(metadata);
                string mode=Convert.ToString(selected["mode"]);
                if(!new HashSet<string> {"qsv-gpu-low-power","qsv-gpu","qsv-download-low-power","qsv-download","mf-hardware","mf-software"}.Contains(mode) ||
                    Convert.ToString(selected["capture"])!="windows-graphics-capture" || Convert.ToInt32(selected["width"])!=width || Convert.ToInt32(selected["height"])!=height)
                    throw new InvalidDataException("Invalid native capture metadata");
                string backend=mode.StartsWith("qsv") ? (mode.Contains("download") ? "quick-sync" : "quick-sync-gpu") :
                    (mode=="mf-software" ? "media-foundation-software" : "media-foundation-hardware");
                string scaler=Convert.ToString(selected["scaling"]);
                string args=captureArgs+" --mode "+mode;
                Encoder=new Process { StartInfo=new ProcessStartInfo(ffmpeg,args) { UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,RedirectStandardInput=true } };
                string diagnostics="";
                Encoder.ErrorDataReceived+=(s,e)=>{
                    if(e.Data==null) return;
                    long frameCount;
                    if(e.Data.StartsWith("frame=") && Int64.TryParse(e.Data.Substring(6),out frameCount)) Interlocked.Exchange(ref EncodedFrames,frameCount);
                    else if(!e.Data.Contains("=")) lock(WriteLock) { diagnostics=e.Data.Length>2048 ? e.Data.Substring(0,2048) : e.Data; }
                };
                Encoder.Start(); OwnEncoder(); Encoder.BeginErrorReadLine();
                SendJson(1,new { version=1, codec="h264", container="nut", capture="windows-graphics-capture", scaling=scaler, encoder=backend, lowPower=Convert.ToBoolean(selected["lowPower"]), width=width,height=height,fps=fps,monitor=monitor, inputBackend=readOnly ? "none" : elevatedControl ? "winrt-input-injector-elevated" : "winrt-input-injector",
                    bounds=new { x=Bounds.X,y=Bounds.Y,width=Bounds.Width,height=Bounds.Height },
                    capabilities=new { video=true, keyboard=!readOnly,mouse=!readOnly,text=!readOnly,cursor=!readOnly,audio=false,clipboard=false,touch=false,gamepad=false,virtualDisplay=false } });
                Running=true; LastPing=Stopwatch.GetTimestamp(); long start=LastPing;
                if(!readOnly)cursor=new CursorMonitor(payload=>Send(6,payload),error=>{if(Running)try{SendJson(4,new {message=error.Message});}catch{}Running=false;try{client.Close();}catch{}try{if(!Encoder.HasExited)Encoder.Kill();}catch{}});
                timer=new Timer(s=>{
                    long now=Stopwatch.GetTimestamp();
                    try { EnsureDesktop(); SendJson(5,new { encodedFrames=Interlocked.Read(ref EncodedFrames),elapsedMs=(long)((now-start)*1000.0/Stopwatch.Frequency) }); } catch { Running=false; try { client.Close(); } catch {} try { if(!Encoder.HasExited) Encoder.Kill(); } catch {} }
                    if ((now-Interlocked.Read(ref LastPing))/(double)Stopwatch.Frequency>15 || (now-start)/(double)Stopwatch.Frequency>3600) {
                        Running=false; try { client.Close(); } catch {} try { if(!Encoder.HasExited) Encoder.Kill(); } catch {}
                    }
                },null,1000,1000);
                reader=new Thread(()=>{
                    Exception failure=null;
                    try {
                        while(Running) {
                            var message=ReadMessage();
                            if ((string)message["type"]=="stop") break;
                            Control(message);
                        }
                    } catch(Exception error) { if(Running) failure=error; }
                    finally {
                        Release();
                        if(Input!=null)Input.Dispose();
                        if(failure!=null) try { SendJson(4,new { message=failure.Message }); } catch {}
                        Running=false; try { if(!Encoder.HasExited) Encoder.Kill(); } catch {}
                    }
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
                listener.Stop();
                // Unblock the reader on encoder failure without closing the peer's
                // connection before the reader releases its owned input.
                if(client!=null) try { client.Client.Shutdown(SocketShutdown.Receive); } catch {}
                if(reader!=null) { if(!reader.Join(5000)&&elevatedControl&&Input!=null){Input.Dispose();reader.Join(2000);} }
                else { Release(); if(Input!=null)Input.Dispose(); }
                if(client!=null) client.Close();
                if(cursor!=null)cursor.Dispose();
                if(Encoder!=null) { try { if(!Encoder.HasExited) Encoder.Kill(); Encoder.WaitForExit(5000); } catch {} Encoder.Dispose(); }
                if(EncoderJob!=IntPtr.Zero) { CloseHandle(EncoderJob); EncoderJob=IntPtr.Zero; }
            }
        }
    }
}
