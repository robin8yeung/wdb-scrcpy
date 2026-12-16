'use strict';
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const net = require('node:net');
const { Wdb, psQuote } = require('./wdb');
const { Decoder, TYPES, frame, validateControl } = require('./protocol');

function taskResult(value) { const task = value?.task ?? value; return task?.data ?? task?.result ?? task; }
function shellResult(value) {
  const result = taskResult(value);
  if (result?.exitCode !== 0) throw new Error(`Remote script failed: ${result?.stderr || result?.stdout || 'missing shell result'}`);
  return result.stdout;
}
class Session extends EventEmitter {
  constructor(options, wdb = new Wdb(options)) {
    super(); this.options = options; this.wdb = wdb;
    this.token = crypto.randomBytes(32).toString('hex');
    this.remotePort = crypto.randomInt(20000, 60000);
    this.on('failure', () => {});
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
      const info = await this.wdb.run(['info']);
      this.checkOpen();
      if (info.streaming?.version !== 1 || info.streaming.tcpForward !== true) throw new Error('Official WDB server does not advertise TCP forwarding v1');
      if (info.desktop?.available !== true) throw new Error('Windows desktop is unavailable; sign in and unlock the desktop');
      this.info = info;
      // Every call is a published CLI command. No custom WDB screen capability.
      const created = await this.wdb.run(['shell', '--script', "$p=Join-Path $env:LOCALAPPDATA ('wdb-scrcpy\\'+[guid]::NewGuid().ToString('N')); New-Item -ItemType Directory -Path $p -ErrorAction Stop | Out-Null; @{directory=$p}|ConvertTo-Json -Compress"]);
      const directory = JSON.parse(shellResult(created).trim()).directory;
      if (typeof directory !== 'string' || !/^[A-Za-z]:\\[^\0\r\n]*\\wdb-scrcpy\\[a-f0-9]{32}$/i.test(directory) || directory.split('\\').some(part => part === '..' || part === '.')) throw new Error('Invalid deployment directory');
      this.remoteDirectory = directory;
      this.checkOpen();
      if (this.options.ffmpegBinary) {
        const local = path.resolve(this.options.ffmpegBinary);
        const stat = await fs.stat(local);
        if (!stat.isFile() || stat.size < 1024 || stat.size > 512 * 1024 * 1024) throw new Error('Invalid local Windows FFmpeg executable');
        const handle = await fs.open(local, 'r');
        try {
          const magic = Buffer.alloc(2); await handle.read(magic, 0, 2, 0);
          if (magic.toString('ascii') !== 'MZ') throw new Error('--ffmpeg-binary must be a Windows PE executable');
        } finally { await handle.close(); }
        await this.wdb.run(['push', local, this.remoteDirectory + '\\ffmpeg.exe']);
        this.checkOpen();
      }
      this.localDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'wdb-scrcpy-'));
      this.checkOpen();
      const config = path.join(this.localDirectory, 'session.json');
      const { ffmpeg, monitor, fps, bitrate, maxSize, noControl } = this.options;
      await fs.writeFile(config, JSON.stringify({ ffmpeg: this.options.ffmpegBinary ? this.remoteDirectory + '\\ffmpeg.exe' : ffmpeg, monitor, fps, bitrate, maxSize, noControl, port: this.remotePort, token: this.token }), { mode: 0o600 });
      for (const [local, name] of [[path.resolve(__dirname, '../agent/DesktopAgent.cs'), 'DesktopAgent.cs'], [path.resolve(__dirname, '../agent/start.ps1'), 'start.ps1'], [config, 'session.json']]) {
        await this.wdb.run(['push', local, this.remoteDirectory + '\\' + name]);
        this.checkOpen();
      }
      const start = `& ${psQuote(this.remoteDirectory + '\\start.ps1')} -ConfigPath ${psQuote(this.remoteDirectory + '\\session.json')}`;
      const task = await this.wdb.run(['shell', '--script', start, '--detach', '--timeout', '3660000']);
      this.taskId = task.task?.id || task.id || task.taskId;
      if (!this.taskId) throw new Error('wdb did not return the remote task identity');
      this.checkOpen();
      // Ordinary-user shell output need not be streamed through the WDB helper.
      // Observe a per-session readiness file in one bounded remote task instead.
      const readyFile = psQuote(this.remoteDirectory + '\\session.json.ready');
      const waiting = await this.wdb.run(['shell', '--script', `$deadline=[DateTime]::UtcNow.AddSeconds(35); while(-not (Test-Path -LiteralPath ${readyFile})) { if([DateTime]::UtcNow -gt $deadline) { throw 'Desktop agent startup timed out; inspect its task output' }; Start-Sleep -Milliseconds 200 }; Write-Output 'WDB_SCRCPY_READY'`, '--timeout', '40000']);
      if (!shellResult(waiting).includes('WDB_SCRCPY_READY')) throw new Error('Desktop agent did not become ready');
      this.checkOpen();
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
    socket.setTimeout(20000, () => this.fail(new Error('Agent media timed out')));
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
          if (this.hello || hello.version !== 1 || hello.codec !== 'h264' || !Number.isInteger(hello.width) || !Number.isInteger(hello.height) || hello.width < 2 || hello.height < 2 || hello.width > 8192 || hello.height > 8192) throw new Error('Invalid agent handshake');
          this.hello = true; this.emit('hello', hello);
        } else if (message.type === TYPES.VIDEO && this.hello) this.emit('video', message.payload);
        else throw new Error('Unexpected agent message');
      } catch (e) { this.fail(e); }
    });
    socket.write(frame(TYPES.CONTROL, { type: 'auth', version: 1, token: this.token }));
    this.heartbeat = setInterval(() => { try { this.control({ type: 'ping' }); } catch (e) { this.fail(e); } }, 3000);
  }
  control(value) {
    validateControl(value);
    if (this.options.noControl && !['ping', 'release', 'stop'].includes(value.type)) throw new Error('Control disabled');
    if (!this.socket || this.socket.destroyed || this.closing) return;
    if (this.socket.writableLength > 65536) throw new Error('Control queue exceeded');
    this.socket.write(frame(TYPES.CONTROL, value));
  }
  close() {
    if (this.closePromise) return this.closePromise;
    this.closing = true; clearInterval(this.heartbeat);
    this.closePromise = (async () => {
      await this.preparing?.catch(() => {});
      if (this.socket && !this.socket.destroyed) {
        const socket = this.socket;
        let timer;
        const ended = new Promise(resolve => { socket.once('close', resolve); timer = setTimeout(resolve, 2000); });
        socket.end(frame(TYPES.CONTROL, { type: 'stop' }));
        await ended; clearTimeout(timer);
      }
      this.dialSocket?.destroy(); this.socket?.destroy();
      await this.forward?.close().catch(() => {});
      if (this.taskId) await this.wdb.run(['task', 'cancel', this.taskId]).catch(e => this.emit('cleanup-warning', e.message));
      if (this.remoteDirectory) {
        const dir = psQuote(this.remoteDirectory);
        await this.wdb.run(['shell', '--script', `Remove-Item -LiteralPath ${dir} -Recurse -Force -ErrorAction Stop`]).catch(e => this.emit('cleanup-warning', e.message));
      }
      if (this.localDirectory) await fs.rm(this.localDirectory, { recursive: true, force: true });
      this.emit('closed');
    })();
    return this.closePromise;
  }
}
module.exports = { Session, shellResult };
