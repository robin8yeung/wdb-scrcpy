'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const net = require('node:net');
const { Wdb, psQuote } = require('./wdb');
const { loadServerBundle, deployServer } = require('./server-package');
const { serverInstall } = require('./wdb-install');
const { Decoder, TYPES, frame, validateControl, validateCursor } = require('./protocol');

function taskResult(value) { const task = value?.task ?? value; return task?.data ?? task?.result ?? task; }
function shellResult(value) {
  const result = taskResult(value);
  if (result?.exitCode !== 0) throw new Error(`Remote script failed: ${result?.stderr || result?.stdout || 'missing shell result'}`);
  return result.stdout;
}
class Session extends EventEmitter {
  constructor(options, wdb = new Wdb(options), bundle) {
    super(); this.options = options; this.wdb = wdb; this.bundle = bundle;
    this.token = crypto.randomBytes(32).toString('hex');
    this.remotePort = 0; // Let Windows avoid reserved/excluded TCP port ranges.
    this.on('failure', () => {});
    this.abort = new AbortController();
  }
  async prepare() {
    this.preparing = this.prepareResources();
    try {
      await this.preparing;
      return this;
    } catch (e) { await this.close(); throw e; }
  }
  checkOpen() { if (this.closing) throw new Error('Session was closed during startup'); }
  async prepareResources() {
      this.checkOpen();
      if (!this.options.device) {
        const devices = await this.wdb.run(['devices']);
        this.checkOpen();
        if (!Array.isArray(devices)) throw new Error('Invalid wdb device list');
        const connected = devices.filter(device => device.connected === true && device.enabled !== false);
        if (connected.length === 0) {
          if(devices.some(device=>device.enabled!==false && device.connectionState==='approval_required')) throw new Error('wdb authorization needs renewal. Run: wdb connect <Windows-IP>:18766, then approve on Windows.');
          throw new Error('No connected wdb device. Run: wdb connect <Windows-IP>:18766\nIf wdb is not installed on Windows:\n' + serverInstall());
        }
        if (connected.length !== 1) throw new Error('More than one connected WDB device. Select one with -s/--serial.');
        const device = connected[0].deviceId;
        if (typeof device !== 'string' || !device) throw new Error('WDB did not identify the connected device');
        this.options = { ...this.options, device };
        this.wdb.options = { ...this.wdb.options, device };
      }
      this.emit('log', this.options.device ? 'Selecting WDB device ' + this.options.device : 'Selecting the connected WDB device…');
      const info = await this.wdb.run(['info']);
      this.checkOpen();
      if (info.streaming?.version !== 1 || info.streaming.tcpForward !== true) throw new Error('The wdb server needs TCP forwarding v1. Install or upgrade the Windows fork server:\n' + serverInstall());
      if (info.desktop?.available !== true) throw new Error('Windows desktop is unavailable; sign in and unlock the desktop');
      this.info = info;
      // Every call is a published CLI command. No custom WDB screen capability.
      const created = await this.wdb.run(['shell', '--script', "$p=Join-Path $env:LOCALAPPDATA ('wdb-scrcpy\\'+[guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Path $p -ErrorAction Stop | Out-Null; @{directory=$p}|ConvertTo-Json -Compress"]);
      const directory = JSON.parse(shellResult(created).trim()).directory;
      if (typeof directory !== 'string' || !/^[A-Za-z]:\\[^\0\r\n]*\\wdb-scrcpy\\[a-f0-9]{32}$/i.test(directory) || directory.split('\\').some(part => part === '..' || part === '.')) throw new Error('Invalid deployment directory');
      this.remoteDirectory = directory;
      this.checkOpen();
      const bundle = this.bundle || await loadServerBundle();
      this.serverDirectory = await deployServer(this.wdb, bundle, this.remoteDirectory, message => this.emit('log', message), () => this.checkOpen(), shellResult);
      this.localDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'wdb-scrcpy-'));
      this.checkOpen();
      const config = path.join(this.localDirectory, 'session.json');
      const { monitor, fps, bitrate, maxSize, noControl, elevatedControl } = this.options;
      await fs.writeFile(config, JSON.stringify({ monitor, fps, bitrate, maxSize, noControl: !!noControl, elevatedControl: !!elevatedControl, port: this.remotePort, token: this.token }), { mode: 0o600 });
      await this.wdb.run(['push', config, this.remoteDirectory + '\\session.json']);
      this.checkOpen();
      this.emit('log', 'Starting Windows desktop server as the logged-in user…');
      if (elevatedControl) this.emit('log', 'Approve the administrator input helper in the Windows UAC dialog before the viewer opens.');
      const start = `& ${psQuote(this.serverDirectory + '\\WdbScrcpyAgent.exe')} ${psQuote(this.remoteDirectory + '\\session.json')}; if($LASTEXITCODE -ne 0) { throw 'Desktop server exited with code ' + $LASTEXITCODE }`;
      const task = await this.wdb.run(['shell', '--script', start, '--detach', '--timeout', '3660000']);
      this.taskId = task.task?.id || task.id || task.taskId;
      if (!this.taskId) throw new Error('wdb did not return the remote task identity');
      this.checkOpen();
      // Ordinary-user shell output need not be streamed through the WDB helper.
      // Observe a per-session readiness file in one bounded remote task instead.
      const readyFile = psQuote(this.remoteDirectory + '\\session.json.ready');
      const errorFile = psQuote(this.remoteDirectory + '\\session.json.error');
      const readySeconds = elevatedControl ? 165 : 35;
      const readyTimeout = (readySeconds + 5) * 1000;
      const readyTask = await this.wdb.run(['shell', '--script', `$deadline=[DateTime]::UtcNow.AddSeconds(${readySeconds}); while(-not (Test-Path -LiteralPath ${readyFile})) { if([IO.File]::Exists(${errorFile})) { throw [IO.File]::ReadAllText(${errorFile}) }; if([DateTime]::UtcNow -gt $deadline) { throw 'Desktop agent startup timed out; inspect its task output' }; Start-Sleep -Milliseconds 200 }; Write-Output ([IO.File]::ReadAllText(${readyFile}))`, '--timeout', String(readyTimeout), '--detach']);
      this.readyTaskId = readyTask.task?.id || readyTask.id || readyTask.taskId;
      if (!this.readyTaskId) throw new Error('wdb did not identify the startup watcher task');
      this.checkOpen();
      const waiting = await this.wdb.run(['task', 'wait', this.readyTaskId, '--wait-timeout', String(readyTimeout)], { signal: this.abort.signal, timeout: readyTimeout + 10000 });
      this.readyTaskId = null;
      const readiness=JSON.parse(shellResult(waiting));
      if (!Number.isInteger(readiness.port) || readiness.port<1024 || readiness.port>65535) throw new Error('Invalid desktop agent port');
      this.remotePort=readiness.port;
      this.checkOpen();
      this.emit('log', 'Opening the wdb tunnel…');
      this.forward = await this.wdb.forward(this.remotePort, error => this.fail(error));
      this.checkOpen();
  }
  fail(error) { if (!this.closing) { this.emit('failure', error); void this.close(); } }
  async connect() {
    if (this.closing || this.socket) throw new Error('Session closed or already attached');
    // Agent READY was observed before forwarding; never reconnect/replay a stream.
    this.socket = await new Promise((resolve, reject) => {
      const s = net.connect(this.forward.port, this.forward.host); this.dialSocket = s;
      s.setTimeout(10000, () => s.destroy(new Error('Agent dial timed out')));
      s.once('error', reject); s.once('connect', () => { s.removeListener('error', reject); resolve(s); });
    });
    this.checkOpen();
    const socket = this.socket;
    socket.setTimeout(45000, () => this.fail(new Error('Agent media timed out')));
    socket.setNoDelay(true);
    socket.on('error', error => this.fail(error));
    socket.once('close', () => this.fail(new Error('Agent disconnected')));
    const decoder = new Decoder();
    decoder.on('error', error => this.fail(error));
    socket.pipe(decoder); this.decoder = decoder;
    this.hello = false;
    decoder.on('data', message => {
      try {
        if (message.type === TYPES.ERROR) throw new Error(JSON.parse(message.payload).message);
        if (message.type === TYPES.HELLO) {
          const hello = JSON.parse(message.payload);
          if (this.hello || hello.version !== 1 || hello.codec !== 'h264' || (hello.container !== undefined && !['mp4', 'nut'].includes(hello.container)) || !Number.isInteger(hello.width) || !Number.isInteger(hello.height) || hello.width < 2 || hello.height < 2 || hello.width > 8192 || hello.height > 8192) throw new Error('Invalid agent handshake');
          if (this.options.elevatedControl && hello.inputBackend !== 'winrt-input-injector-elevated') throw new Error('The Windows server did not establish the administrator input helper');
          this.hello = true; socket.setTimeout(20000); this.emit('log', `${hello.capture || 'capture'} → ${hello.scaling || 'scaling'} → ${hello.encoder || 'h264'}; ${hello.width}x${hello.height}`);
          if (hello.inputBackend === 'winrt-input-injector') this.emit('log', 'Input: Windows WinRT InputInjector (use --elevated-control for administrator windows)');
          if (hello.inputBackend === 'winrt-input-injector-elevated') this.emit('log', 'Input: Windows WinRT InputInjector (administrator helper)');
          this.emit('hello', hello);
        } else if (message.type === TYPES.VIDEO && this.hello) this.emit('video', message.payload);
        else if (message.type === TYPES.STATS && this.hello) this.emit('server-stats', JSON.parse(message.payload));
        else if (message.type === TYPES.CURSOR && this.hello) this.emit('cursor', validateCursor(message.payload));
        else throw new Error('Unexpected agent message');
      } catch (e) { this.fail(e); }
    });
    socket.write(frame(TYPES.CONTROL, { type: 'auth', version: 1, token: this.token }));
    this.heartbeat = setInterval(() => { try { this.control({ type: 'ping' }); } catch (e) { this.fail(e); } }, 3000);
  }
  pauseMedia() { if (!this.closing) { this.mediaPaused = true; this.socket?.pause(); } }
  resumeMedia() { if (!this.closing && this.mediaPaused) { this.mediaPaused = false; this.socket?.resume(); } }
  writeControl(value) {
    if (!this.socket || this.socket.destroyed || this.closing) return;
    if (this.socket.writableLength > 65536) throw new Error('Control queue exceeded');
    this.socket.write(frame(TYPES.CONTROL, value));
  }
  discardPointer() {
    clearTimeout(this.pointerTimer); this.pointerTimer = undefined; this.pendingPointer = null;
  }
  flushPointer() {
    const value = this.pendingPointer; this.discardPointer();
    if (value) this.writeControl(value);
  }
  control(value) {
    validateControl(value);
    if (this.options.noControl && !['ping', 'release', 'stop'].includes(value.type)) throw new Error('Control disabled');
    if (!this.socket || this.socket.destroyed || this.closing) return;
    if (value.type === 'pointer') {
      // Input injection acknowledges submission, not completion by Windows. Keep the
      // newest position rather than building a queue of obsolete drag samples.
      this.pendingPointer = { ...value };
      if (!this.pointerTimer) {
        this.pointerTimer = setTimeout(() => {
          try { this.flushPointer(); } catch (error) { this.fail(error); }
        }, 16);
        this.pointerTimer.unref?.();
      }
      return;
    }
    if (['release', 'stop'].includes(value.type)) this.discardPointer();
    else if (value.type !== 'ping') this.flushPointer(); // Button/key/wheel ordering is a barrier.
    this.writeControl(value);
  }
  close() {
    if (this.closePromise) return this.closePromise;
    this.closing = true; this.abort.abort(); clearInterval(this.heartbeat); this.discardPointer();
    if (this.mediaPaused) { this.mediaPaused = false; this.socket?.resume(); }
    this.closePromise = (async () => {
      await this.preparing?.catch(() => {});
      let gracefulStop = false;
      if (this.socket && !this.socket.destroyed) {
        const socket = this.socket;
        let timer;
        const ended = new Promise(resolve => { socket.once('close', () => resolve(true)); timer = setTimeout(() => resolve(false), 5000); });
        // Keep the forward open until the agent has released its input and closed
        // the connection. A half-close may tear down a WDB forward immediately.
        if (!socket.writableEnded) socket.write(frame(TYPES.CONTROL, { type: 'stop' }));
        gracefulStop = await ended; clearTimeout(timer);
      }
      this.dialSocket?.destroy(); this.socket?.destroy();
      await this.forward?.close().catch(() => {});
      const cancel = taskId => this.wdb.run(['task', 'cancel', taskId, '--reconnect-timeout', '0', '--request-timeout', '6000'], { timeout: 8000 }).catch(e => this.emit('cleanup-warning', e.message));
      if (this.readyTaskId) await cancel(this.readyTaskId);
      if (this.taskId) {
        if (gracefulStop) {
          try { await this.wdb.run(['task', 'wait', this.taskId, '--wait-timeout', '8000', '--reconnect-timeout', '0', '--request-timeout', '6000'], { timeout: 12000 }); }
          catch { await cancel(this.taskId); }
        } else await cancel(this.taskId);
      }
      if (this.remoteDirectory) {
        const dir = psQuote(this.remoteDirectory);
        await this.wdb.run(['shell', '--script', `Remove-Item -LiteralPath ${dir} -Recurse -Force -ErrorAction Stop`, '--reconnect-timeout', '0', '--request-timeout', '6000'], { timeout: 8000 }).catch(e => this.emit('cleanup-warning', e.message));
      }
      if (this.localDirectory) await fs.rm(this.localDirectory, { recursive: true, force: true });
      this.emit('closed');
    })();
    return this.closePromise;
  }
}
module.exports = { Session, shellResult };
