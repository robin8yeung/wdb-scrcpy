using System;
using System.ComponentModel;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Threading;

namespace WdbScrcpy {
    // Watches shape/visibility only. Cursor position is never sent back to the client.
    sealed class CursorMonitor : IDisposable {
        const uint NameChanged=0x800c, Show=0x8002, Hide=0x8003, Quit=0x12;
        const int CursorObject=-9;
        delegate void EventProc(IntPtr hook,uint kind,IntPtr window,int obj,int child,uint thread,uint time);
        [StructLayout(LayoutKind.Sequential)] struct POINT { public int x,y; }
        [StructLayout(LayoutKind.Sequential)] struct INFO { public int size; public uint flags; public IntPtr cursor; public POINT position; }
        [StructLayout(LayoutKind.Sequential)] struct ICON { public bool icon; public uint x,y; public IntPtr mask,color; }
        [StructLayout(LayoutKind.Sequential)] struct BITMAP { public int type,width,height,stride; public ushort planes,bits; public IntPtr pixels; }
        [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr window; public uint message; public UIntPtr wParam; public IntPtr lParam; public uint time; public POINT point; public uint extra; }
        [DllImport("user32.dll",SetLastError=true)] static extern bool GetCursorInfo(ref INFO info);
        [DllImport("user32.dll",SetLastError=true)] static extern bool GetIconInfo(IntPtr icon,out ICON info);
        [DllImport("user32.dll",SetLastError=true)] static extern IntPtr CopyIcon(IntPtr icon);
        [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr icon);
        [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr value);
        [DllImport("gdi32.dll")] static extern int GetObject(IntPtr value,int length,out BITMAP data);
        [DllImport("user32.dll",SetLastError=true)] static extern bool DrawIconEx(IntPtr dc,int x,int y,IntPtr icon,int width,int height,uint step,IntPtr brush,uint flags);
        [DllImport("user32.dll")] static extern uint GetDpiForSystem();
        [DllImport("user32.dll",SetLastError=true)] static extern IntPtr SetWinEventHook(uint first,uint last,IntPtr module,EventProc callback,uint process,uint thread,uint flags);
        [DllImport("user32.dll")] static extern bool UnhookWinEvent(IntPtr hook);
        [DllImport("user32.dll")] static extern int GetMessage(out MSG message,IntPtr window,uint first,uint last);
        [DllImport("user32.dll")] static extern bool PeekMessage(out MSG message,IntPtr window,uint first,uint last,uint remove);
        [DllImport("user32.dll")] static extern bool TranslateMessage(ref MSG message);
        [DllImport("user32.dll")] static extern IntPtr DispatchMessage(ref MSG message);
        [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread,uint message,UIntPtr wParam,IntPtr lParam);
        [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
        readonly Action<byte[]> send;
        readonly Action<Exception> failure;
        readonly ManualResetEvent ready=new ManualResetEvent(false);
        readonly Thread thread;
        Exception startupError;
        uint threadId;
        volatile bool stopping;
        byte[] previous;
        bool capturing;
        public CursorMonitor(Action<byte[]> output,Action<Exception> error) {
            send=output;failure=error;
            thread=new Thread(Watch);thread.IsBackground=true;thread.Name="wdb-scrcpy cursor";thread.Start();
            if(!ready.WaitOne(5000)){Dispose();throw new TimeoutException("Cursor observer did not start");}
            if(startupError!=null){Dispose();throw new InvalidOperationException("CURSOR_UNAVAILABLE",startupError);}
        }
        void Watch() {
            IntPtr shape=IntPtr.Zero,visibility=IntPtr.Zero;GCHandle root=new GCHandle();
            try {
                threadId=GetCurrentThreadId();MSG message;PeekMessage(out message,IntPtr.Zero,0,0,0);
                EventProc callback=delegate(IntPtr h,uint kind,IntPtr window,int obj,int child,uint owner,uint time) {
                    if(stopping || obj!=CursorObject || capturing)return;
                    try{Capture();}catch(Exception e){if(!stopping)failure(e);}
                };
                root=GCHandle.Alloc(callback);
                shape=SetWinEventHook(NameChanged,NameChanged,IntPtr.Zero,callback,0,0,0);
                visibility=SetWinEventHook(Show,Hide,IntPtr.Zero,callback,0,0,0);
                if(shape==IntPtr.Zero || visibility==IntPtr.Zero)throw new Win32Exception(Marshal.GetLastWin32Error(),"Cannot observe cursor changes");
                Capture();ready.Set();
                while(!stopping && GetMessage(out message,IntPtr.Zero,0,0)>0){TranslateMessage(ref message);DispatchMessage(ref message);}
            }catch(Exception e){startupError=e;if(ready.WaitOne(0) && !stopping)failure(e);}
            finally{if(shape!=IntPtr.Zero)UnhookWinEvent(shape);if(visibility!=IntPtr.Zero)UnhookWinEvent(visibility);if(root.IsAllocated)root.Free();ready.Set();}
        }
        void Capture() {
            capturing=true;
            try {
                var current=new INFO {size=Marshal.SizeOf(typeof(INFO))};
                if(!GetCursorInfo(ref current))throw new Win32Exception(Marshal.GetLastWin32Error(),"Cannot read cursor");
                byte[] packet=(current.flags&1)==0 || current.cursor==IntPtr.Zero ? new byte[9] : Raster(current.cursor);
                bool same=previous!=null && previous.Length==packet.Length;
                if(same)for(int i=0;i<packet.Length;i++)if(previous[i]!=packet[i]){same=false;break;}
                if(!same){send(packet);previous=packet;}
            }finally{capturing=false;}
        }
        static byte[] Draw(IntPtr cursor,int width,int height,Color background) {
            using(var bitmap=new Bitmap(width,height,PixelFormat.Format32bppArgb)) {
                using(var graphics=Graphics.FromImage(bitmap)) {
                    graphics.Clear(background);IntPtr dc=graphics.GetHdc();
                    try{if(!DrawIconEx(dc,0,0,cursor,width,height,0,IntPtr.Zero,3))throw new Win32Exception(Marshal.GetLastWin32Error(),"Cannot draw cursor");}
                    finally{graphics.ReleaseHdc(dc);}
                }
                var data=bitmap.LockBits(new Rectangle(0,0,width,height),ImageLockMode.ReadOnly,PixelFormat.Format32bppArgb);
                try{var pixels=new byte[width*height*4];for(int y=0;y<height;y++)Marshal.Copy(IntPtr.Add(data.Scan0,y*data.Stride),pixels,y*width*4,width*4);return pixels;}
                finally{bitmap.UnlockBits(data);}
            }
        }
        byte[] Raster(IntPtr handle) {
            IntPtr cursor=CopyIcon(handle);if(cursor==IntPtr.Zero)throw new Win32Exception(Marshal.GetLastWin32Error(),"Cannot copy cursor");
            var icon=new ICON();
            try {
                if(!GetIconInfo(cursor,out icon))throw new Win32Exception(Marshal.GetLastWin32Error(),"Cannot inspect cursor");
                BITMAP bitmap;if(GetObject(icon.color!=IntPtr.Zero?icon.color:icon.mask,Marshal.SizeOf(typeof(BITMAP)),out bitmap)==0)throw new InvalidOperationException("Invalid cursor bitmap");
                int rawHeight=icon.color!=IntPtr.Zero?bitmap.height:bitmap.height/2;
                if(bitmap.width<=0 || rawHeight<=0 || bitmap.width>512 || rawHeight>512)throw new InvalidOperationException("CURSOR_SIZE_UNSUPPORTED");
                if(icon.x>=(uint)bitmap.width || icon.y>=(uint)rawHeight)throw new InvalidOperationException("Invalid cursor hotspot");
                // System cursors may be DPI-expanded (e.g. 96px at 300%).
                // Transfer logical cursor pixels, independent of video scaling.
                // Legacy app-provided 32px cursors are already logical assets.
                uint dpi=GetDpiForSystem();double factor=(bitmap.width<=32 && rawHeight<=32)?1.0:Math.Min(1.0,96.0/Math.Max(96,dpi));
                int width=Math.Max(1,(int)Math.Round(bitmap.width*factor)),height=Math.Max(1,(int)Math.Round(rawHeight*factor));
                if(width>256 || height>256)throw new InvalidOperationException("CURSOR_SIZE_UNSUPPORTED");
                var black=Draw(cursor,width,height,Color.Black);var white=Draw(cursor,width,height,Color.White);var packet=new byte[9+black.Length];packet[0]=1;
                Put(packet,1,width);Put(packet,3,height);Put(packet,5,Math.Min(width-1,(int)Math.Round(icon.x*factor)));Put(packet,7,Math.Min(height-1,(int)Math.Round(icon.y*factor)));
                var inversion=new bool[width*height];
                for(int i=0;i<black.Length;i+=4){int delta=Math.Max(white[i]-black[i],Math.Max(white[i+1]-black[i+1],white[i+2]-black[i+2]));int alpha=Math.Max(0,Math.Min(255,255-delta));bool invert=white[i]<black[i] || white[i+1]<black[i+1] || white[i+2]<black[i+2];inversion[i/4]=invert;for(int c=0;c<3;c++)packet[9+i+c]=(byte)(alpha==0 || invert?0:Math.Min(255,black[i+2-c]*255/alpha));packet[9+i+3]=(byte)alpha;}
                // Hardware XOR cursors cannot be represented by RGBA. A white
                // outline keeps their black geometry visible over dark content.
                for(int y=0;y<height;y++)for(int x=0;x<width;x++)if(inversion[y*width+x])for(int dy=-1;dy<=1;dy++)for(int dx=-1;dx<=1;dx++){int xx=x+dx,yy=y+dy;if(xx<0||yy<0||xx>=width||yy>=height)continue;int p=9+(yy*width+xx)*4;if(packet[p+3]==0){packet[p]=packet[p+1]=packet[p+2]=packet[p+3]=255;}}
                return packet;
            }finally{if(icon.mask!=IntPtr.Zero)DeleteObject(icon.mask);if(icon.color!=IntPtr.Zero)DeleteObject(icon.color);DestroyIcon(cursor);}
        }
        static void Put(byte[] target,int offset,int value){target[offset]=(byte)(value>>8);target[offset+1]=(byte)value;}
        public void Dispose(){stopping=true;if(threadId!=0)PostThreadMessage(threadId,Quit,UIntPtr.Zero,IntPtr.Zero);if(Thread.CurrentThread!=thread)thread.Join(2000);if(!thread.IsAlive)ready.Dispose();}
    }
}
