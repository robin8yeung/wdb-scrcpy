using System;
using System.Diagnostics;
using System.Drawing;

namespace WdbScrcpy {
    // SendInput can report success while another application blocks delivery.
    // Observe the physical cursor without injecting an independent probe.
    sealed class PointerProgress {
        const int Tolerance = 3;
        readonly long timeout = 2 * Stopwatch.Frequency;
        Point target, observed;
        long lastProgress;
        bool pending;

        static bool Near(Point a, Point b) {
            return Math.Abs((long)a.X-b.X)<=Tolerance && Math.Abs((long)a.Y-b.Y)<=Tolerance;
        }
        public void Reset() { pending=false; }
        public void Observe(Point actual, long now) {
            if (!pending) return;
            if (Near(actual,target)) { Reset(); return; }
            if (!Near(actual,observed)) { observed=actual; lastProgress=now; return; }
            if (now-lastProgress>=timeout)
                throw new InvalidOperationException("INPUT_STALLED: Windows cursor did not respond to remote input. Check whether another remote-control application (such as UU Remote) is blocking input, or the cursor is confined. End that session normally and reconnect with wdb-scrcpy. If UU has no active session, its input may recover after reconnecting, operating once, and disconnecting.");
        }
        public void Request(Point position, Point actual, long now) {
            Observe(actual,now);
            target=position;
            if (Near(actual,target)) { Reset(); return; }
            if (!pending) { pending=true; observed=actual; lastProgress=now; }
        }
    }
}
