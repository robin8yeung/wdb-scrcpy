'use strict';
// The parent's pipe is the lifetime lease. EOF also arrives when the owner is
// killed, so the public WDB forward process cannot outlive this session.
const { spawn } = require('node:child_process');
const child = spawn(process.execPath, process.argv.slice(2), { stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true });
let stopping = false, killTimer;
function stop() {
  if (stopping) return;
  stopping = true; child.kill('SIGINT');
  killTimer = setTimeout(() => child.kill('SIGKILL'), 4000);
}
process.stdin.resume(); process.stdin.once('end', stop); process.stdin.once('error', stop);
process.once('SIGINT', stop); process.once('SIGTERM', stop);
child.once('error', error => { console.error(error.message); process.exitCode = 1; process.stdin.destroy(); });
child.once('close', (code, signal) => { clearTimeout(killTimer); process.stdin.destroy(); process.exitCode = stopping ? 0 : code || (signal ? 1 : 0); });
