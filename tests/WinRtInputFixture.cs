using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Web.Script.Serialization;
using System.Windows.Forms;

// A real, disposable Windows window for end-to-end SDL input acceptance.
sealed class WinRtInputFixture : Form {
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    readonly string path;
    readonly List<object> events=new List<object>();
    readonly TextBox text=new TextBox();
    readonly Button click=new Button();
    readonly Panel drag=new Panel();
    readonly ListBox wheel=new ListBox();
    readonly Label label=new Label();
    readonly Timer observer=new Timer();
    readonly Stopwatch lifetime=Stopwatch.StartNew();
    bool dragging;
    Point dragStart;
    Point lastDrag;
    int dragMoves;
    int wheelStart;
    int clicks;
    int rightClicks;
    int middleClicks;
    int mouseUps;
    int keyDowns;
    int keyUps;
    int wheelDelta;
    int windowMoves;
    Point initialLocation;
    bool shown;
    static object PointValue(Point value) { return new { x=value.X,y=value.Y }; }
    static object ScreenRegion(Control control) { var p=control.PointToScreen(Point.Empty); return new { x=p.X,y=p.Y,width=control.Width,height=control.Height }; }
    public WinRtInputFixture(string file) {
        path=file; Text="wdb-scrcpy WinRT input acceptance"; AutoScaleMode=AutoScaleMode.None;
        StartPosition=FormStartPosition.Manual; Location=new Point(960,480); ClientSize=new Size(1800,1150);
        TopMost=true; BackColor=Color.FromArgb(242,246,253);
        label.Text="wdb-scrcpy input acceptance"; label.Font=new Font("Segoe UI",32); label.Bounds=new Rectangle(40,30,1700,75); Controls.Add(label);
        click.Name="click"; click.Text="Click test"; click.Font=new Font("Segoe UI",26); click.Bounds=new Rectangle(40,140,650,160); Controls.Add(click);
        click.Click+=(s,e)=>{clicks++;Record("click",clicks);};
        text.Name="keyboard"; text.Font=new Font("Segoe UI",28); text.Bounds=new Rectangle(40,340,1720,110); Controls.Add(text);
        text.KeyDown+=(s,e)=>{keyDowns++;Record("keyDown",e.KeyCode.ToString());};
        text.KeyUp+=(s,e)=>{keyUps++;Record("keyUp",e.KeyCode.ToString());};
        text.TextChanged+=(s,e)=>Record("text",text.Text);
        drag.Name="drag"; drag.BackColor=Color.FromArgb(197,223,242); drag.Bounds=new Rectangle(40,500,900,590); Controls.Add(drag);
        drag.Paint+=(s,e)=>{e.Graphics.DrawString("Drag test area",new Font("Segoe UI",28),Brushes.Black,20,20); if(dragMoves>0)e.Graphics.FillEllipse(Brushes.RoyalBlue,lastDrag.X-14,lastDrag.Y-14,28,28);};
        drag.MouseDown+=(s,e)=>{
            if(e.Button==MouseButtons.Left){dragging=true;drag.Capture=true;dragStart=e.Location;dragMoves=0;Record("dragDown",PointValue(e.Location));}
            if(e.Button==MouseButtons.Right){rightClicks++;Record("rightDown",rightClicks);}
            if(e.Button==MouseButtons.Middle){middleClicks++;Record("middleDown",middleClicks);}
        };
        drag.MouseMove+=(s,e)=>{if(dragging){lastDrag=e.Location;dragMoves++;drag.Invalidate();Record("dragMove",PointValue(e.Location));}};
        drag.MouseUp+=(s,e)=>{mouseUps++;if(e.Button==MouseButtons.Left){dragging=false;drag.Capture=false;lastDrag=e.Location;Record("dragUp",PointValue(e.Location));}else Record("mouseUp",e.Button.ToString());};
        drag.MouseCaptureChanged+=(s,e)=>{if(dragging&&!drag.Capture){dragging=false;Record("dragCaptureLost",PointValue(lastDrag));}};
        wheel.Name="wheel"; wheel.Font=new Font("Segoe UI",20); wheel.Bounds=new Rectangle(1000,500,760,590); Controls.Add(wheel);
        for(int i=0;i<100;i++) wheel.Items.Add("Scrollable row "+i);
        wheel.MouseWheel+=(s,e)=>{wheelDelta+=e.Delta;Record("wheel",e.Delta);};
        Shown+=(s,e)=>{Activate();initialLocation=Location;wheelStart=wheel.TopIndex;shown=true;Save();};
        LocationChanged+=(s,e)=>{if(shown){windowMoves++;Record("windowMove",PointValue(Location));}};
        observer.Interval=200;observer.Tick+=(s,e)=>{if(File.Exists(path+".close")||lifetime.ElapsedMilliseconds>600000)Close();else Save();};observer.Start();
        FormClosed+=(s,e)=>{observer.Stop();observer.Dispose();};
    }
    void Record(string name,object value) { if(events.Count<2048)events.Add(new { name=name,value=value }); }
    void Save() {
        if(!shown)return;
        var state=new { pid=Process.GetCurrentProcess().Id, administrator=new WindowsPrincipal(WindowsIdentity.GetCurrent()).IsInRole(WindowsBuiltInRole.Administrator), foreground=Form.ActiveForm==this,
            title=Text, window=new { x=Left,y=Top,width=Width,height=Height }, clickRegion=ScreenRegion(click), textRegion=ScreenRegion(text), dragRegion=ScreenRegion(drag), wheelRegion=ScreenRegion(wheel),
            clicks=clicks,rightClicks=rightClicks,middleClicks=middleClicks,mouseUps=mouseUps,keyDowns=keyDowns,keyUps=keyUps,text=text.Text,
            dragMoves=dragMoves,dragging=dragging,captured=drag.Capture,dragStart=PointValue(dragStart),dragEnd=PointValue(lastDrag),wheelDelta=wheelDelta,wheelStart=wheelStart,wheelTop=wheel.TopIndex,
            windowMoves=windowMoves,initialLocation=PointValue(initialLocation),leftHeld=(GetAsyncKeyState(1)&0x8000)!=0,ctrlHeld=(GetAsyncKeyState(17)&0x8000)!=0, events=events };
        string json=new JavaScriptSerializer { MaxJsonLength=4000000 }.Serialize(state);
        try { File.WriteAllText(path+".tmp",json); if(File.Exists(path))File.Replace(path+".tmp",path,null);else File.Move(path+".tmp",path); } catch(IOException) { }
    }
    [STAThread] static void Main(string[] args) {
        SetProcessDpiAwarenessContext(new IntPtr(-4)); Application.EnableVisualStyles();
        Application.Run(new WinRtInputFixture(args[0]));
    }
}
