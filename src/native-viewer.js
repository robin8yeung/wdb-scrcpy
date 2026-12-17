'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const readline = require('node:readline');
const { validateControl, validateCursor, frame, TYPES } = require('./protocol');
function resolveNative(options = {}) {
  const executable = process.platform === 'win32' ? 'wdb-scrcpy-viewer.exe' : 'wdb-scrcpy-viewer';
  const root = path.resolve(__dirname, '..');
  const override = process.env.WDB_SCRCPY_NATIVE_BINARY;
  const candidates = override ? [path.resolve(override)] : [
    ...(process.platform === 'darwin' ? [path.join(root, 'native', process.platform + '-' + process.arch, 'wdb-scrcpy-viewer.app/Contents/MacOS/wdb-scrcpy-viewer')] : []),
    path.join(root, 'native', process.platform + '-' + process.arch, executable),
    path.join(root, 'dist/native', process.platform + '-' + process.arch, executable),
    ...(process.platform === 'darwin' ? [path.join(root, '.runtime/native/wdb-scrcpy-viewer.app/Contents/MacOS/wdb-scrcpy-viewer')] : []),
    path.join(root, '.runtime/native', executable)
  ];
  const found = candidates.find(file => fs.existsSync(file) && fs.statSync(file).isFile());
  if (!found) throw new Error('Native SDL/FFmpeg client is not built. Run npm run build:native; see README.md for development dependencies.');
  return found;
}
class NativeViewer extends EventEmitter {
  constructor(session, options, executable, runner = spawn) {
    super(); this.session = session; this.options = options; this.executable = executable; this.spawn = runner;
    this.on('failure', () => {});
    this.onHello = meta => this.start(meta);
    this.onVideo = bytes => this.write(frame(TYPES.VIDEO, bytes));
    this.onCursor = bytes => { try { this.write(frame(TYPES.CURSOR, validateCursor(bytes))); } catch (error) { session.fail(error); } };
    session.on('hello', this.onHello); session.on('video', this.onVideo); session.on('cursor', this.onCursor);
  }
  start(meta) {
    if (this.child || this.closing) return;
    const args = ['--framed-input', '--width', String(meta.width), '--height', String(meta.height), '--title', this.options.windowTitle || `wdb-scrcpy - ${this.session.info?.hostname || 'Windows'}`];
    if (meta.container === 'nut') args.push('--format', 'nut');
    if (this.options.noControl) args.push('--no-control');
    if (this.options.fullscreen) args.push('--fullscreen');
    if (this.options.alwaysOnTop) args.push('--always-on-top');
    if (this.options.borderless) args.push('--borderless');
    if (this.options.windowWidth) args.push('--window-width', String(this.options.windowWidth));
    if (this.options.windowHeight) args.push('--window-height', String(this.options.windowHeight));
    const child = this.child = this.spawn(this.executable, args, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.exited = new Promise(resolve => child.once('close', code => {
      this.exitCode = code; resolve(); this.lines?.close();
      child.stdin.removeListener('drain', this.onDrain);
      if (!this.ownerStopped && code !== 0) { const error = new Error('Native viewer exited: ' + this.diagnostics); this.emit('failure', error); this.session.fail(error); }
      else if (!this.session.closing) void this.session.close();
    }));
    this.diagnostics = '';
    child.stderr.on('data', bytes => { this.diagnostics = (this.diagnostics + bytes.toString()).slice(-8192); });
    child.once('error', error => this.session.fail(error));
    child.stdin.on('error', error => { if (!this.closing) this.session.fail(error); });
    this.onDrain = () => {
      if (!this.closing && this.backpressured) { this.backpressured = false; this.session.resumeMedia?.(); }
    };
    child.stdin.on('drain', this.onDrain);
    this.lines = readline.createInterface({ input: child.stdout });
    this.lines.on('line', line => {
      try {
        if (line.length > 65536) throw new Error('Native control exceeded message limit');
        const message = JSON.parse(line);
        if (['ready', 'stats', 'first-frame', 'cursor'].includes(message.event)) { this.emit(message.event, message); return; }
        validateControl(message);
        if (message.type === 'stop') { this.endInput('viewer'); void this.session.close(); }
        else this.session.control(message);
      } catch (error) { this.session.fail(error); }
    });
  }
  write(bytes) {
    if (this.closing || !this.child || this.child.stdin.destroyed || this.child.stdin.writableEnded) return;
    if (this.child.stdin.writableLength + bytes.length > 4 * 1024 * 1024) { this.session.fail(new Error('Native decoder fell behind; session stopped to bound video queue')); return; }
    if (!this.child.stdin.write(bytes)) {
      this.backpressured = true;
      this.session.pauseMedia?.();
    }
  }
  endInput(reason = 'owner') { if (!this.closing) { this.ownerStopped = reason === 'owner'; this.closing = true; this.child?.stdin.end(); } }
  close() {
    if (this.closePromise) return this.closePromise;
    this.endInput();
    this.session.removeListener('hello', this.onHello); this.session.removeListener('video', this.onVideo);
    this.session.removeListener('cursor', this.onCursor);
    this.closePromise = (async () => {
      if (!this.child) return;
      const terminate = setTimeout(() => this.child.kill('SIGTERM'), 3000);
      const kill = setTimeout(() => this.child.kill('SIGKILL'), 5000);
      await this.exited; clearTimeout(terminate); clearTimeout(kill);
    })();
    return this.closePromise;
  }
}
module.exports = { NativeViewer, resolveNative };
