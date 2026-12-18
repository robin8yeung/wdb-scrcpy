using System;
using System.Diagnostics;
using System.Drawing;
using WdbScrcpy;

class PointerProgressTest {
    static void Main() {
        long second=Stopwatch.Frequency;
        var stalled=new PointerProgress();
        var origin=new Point(10,10);
        stalled.Request(new Point(100,100),origin,0);
        stalled.Request(new Point(200,100),origin,second);
        try {
            stalled.Observe(origin,2*second);
            throw new Exception("Expected stalled input detection");
        } catch(InvalidOperationException e) {
            if (!e.Message.StartsWith("INPUT_STALLED")) throw;
        }
        var moving=new PointerProgress();
        moving.Request(new Point(100,100),origin,0);
        moving.Observe(new Point(50,50),second);
        moving.Observe(new Point(90,90),2*second);
        moving.Observe(new Point(101,100),3*second);
        moving.Observe(new Point(101,100),10*second);
        moving.Request(new Point(300,300),new Point(101,100),11*second);
        moving.Reset();
        moving.Observe(new Point(101,100),20*second);
    }
}
