# Controlled dynamic scene. Update only the moving region so the source itself
# does not become a 4K GDI+ full-frame repaint benchmark.
param([int]$Seconds=120)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms,System.Drawing -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Windows.Forms;
public class WdbScrcpyMotion : Form {
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint period);
    [DllImport("winmm.dll")] static extern uint timeEndPeriod(uint period);
    readonly Stopwatch clock=Stopwatch.StartNew();
    readonly Timer timer=new Timer();
    readonly int seconds;
    int painted, previousCount;
    double previousTime;
    Rectangle moving;
    public WdbScrcpyMotion(int duration) {
        seconds=duration; Text="wdb-scrcpy controlled motion test";
        SetStyle(ControlStyles.OptimizedDoubleBuffer|ControlStyles.AllPaintingInWmPaint|ControlStyles.UserPaint|ControlStyles.Opaque,true);
        BackColor=Color.FromArgb(12,28,52); WindowState=FormWindowState.Maximized;
        timer.Interval=8;
        timer.Tick+=(s,e)=>{
            double time=clock.Elapsed.TotalSeconds;
            if(time>=seconds) { Close(); return; }
            int w=ClientSize.Width,h=ClientSize.Height;
            var next=new Rectangle((int)((time*700)%(Math.Max(1,w-320))),h/2,320,160);
            var dirty=Rectangle.Union(moving,next); moving=next; Invalidate(dirty);
            if(time-previousTime>=1) {
                Text="wdb-scrcpy controlled motion test | source "+((painted-previousCount)/(time-previousTime)).ToString("F1")+" fps | painted "+painted;
                previousCount=painted; previousTime=time;
            }
        };
        timer.Start();
    }
    protected override void OnPaintBackground(PaintEventArgs e) { }
    protected override void OnPaint(PaintEventArgs e) {
        using(var brush=new SolidBrush(BackColor)) e.Graphics.FillRectangle(brush,e.ClipRectangle);
        using(var brush=new SolidBrush(Color.FromArgb(44,168,240))) e.Graphics.FillRectangle(brush,moving);
        if(e.ClipRectangle.Top<140) {
            using(var font=new Font("Consolas",28)) e.Graphics.DrawString("wdb-scrcpy | dynamic 4K source | partial redraw",font,Brushes.White,40,30);
        }
        painted++;
    }
    protected override void OnFormClosed(FormClosedEventArgs e) { timer.Stop(); timer.Dispose(); Console.WriteLine("Painted="+painted+";Seconds="+clock.Elapsed.TotalSeconds); base.OnFormClosed(e); }
    [STAThread] public static void Run(int duration) {
        SetProcessDPIAware(); bool precision=timeBeginPeriod(1)==0;
        try { Application.Run(new WdbScrcpyMotion(duration)); } finally { if(precision)timeEndPeriod(1); }
    }
}
'@
[WdbScrcpyMotion]::Run($Seconds)
