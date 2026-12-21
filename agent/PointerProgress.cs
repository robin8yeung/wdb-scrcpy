using System;
using System.Diagnostics;
using System.Drawing;

namespace WdbScrcpy {
    // Input injection can return successfully while actual cursor delivery stalls.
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
                throw new InvalidOperationException("INPUT_STALLED: Windows cursor did not respond to WinRT input. Check the active desktop, cursor confinement and other remote-control sessions before reconnecting.");
        }
        public void Request(Point position, Point actual, long now) {
            Observe(actual,now);
            target=position;
            if (Near(actual,target)) { Reset(); return; }
            if (!pending) { pending=true; observed=actual; lastProgress=now; }
        }
    }
}
