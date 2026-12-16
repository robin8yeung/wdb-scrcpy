# Controlled dynamic scene for desktop performance acceptance. Own window only.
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
    readonly Stopwatch clock=Stopwatch.StartNew();
    readonly Timer timer=new Timer();
    readonly int seconds;
    int painted;
    public WdbScrcpyMotion(int duration) {
        seconds=duration; Text="wdb-scrcpy controlled motion test";
        DoubleBuffered=true; WindowState=FormWindowState.Maximized;
        timer.Interval=16;
        timer.Tick+=(s,e)=>{ if(clock.Elapsed.TotalSeconds>=seconds) Close(); else Invalidate(); };
        timer.Start();
    }
    protected override void OnPaint(PaintEventArgs e) {
        double time=clock.Elapsed.TotalSeconds; int w=ClientSize.Width,h=ClientSize.Height;
        e.Graphics.Clear(Color.FromArgb(12,28,52));
        for(int i=0;i<12;i++) {
            int x=(int)((time*700+i*w/12)%(w+200))-100;
            using(var brush=new SolidBrush(Color.FromArgb(30+i*12,130+i*7,220))) e.Graphics.FillRectangle(brush,x,80+i*(h-250)/12,160,50);
        }
        using(var font=new Font("Consolas",36)) e.Graphics.DrawString("wdb-scrcpy | dynamic 4K source | painted "+(++painted)+" | "+time.ToString("F2")+" s",font,Brushes.White,40,25);
        using(var brush=new SolidBrush(Color.FromArgb((int)(time*23)%255,(int)(time*37)%255,160))) e.Graphics.FillRectangle(brush,40,h-120,w-80,80);
    }
    protected override void OnFormClosed(FormClosedEventArgs e) { timer.Stop(); timer.Dispose(); Console.WriteLine("Painted="+painted+";Seconds="+clock.Elapsed.TotalSeconds); base.OnFormClosed(e); }
    [STAThread] public static void Run(int duration) { SetProcessDPIAware(); Application.Run(new WdbScrcpyMotion(duration)); }
}
'@
[WdbScrcpyMotion]::Run($Seconds)
