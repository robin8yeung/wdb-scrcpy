'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');
const fs = require('node:fs');

function cliPath() {
  // Resolve only the registry-installed public executable, never ../wdb/src.
  const manifest = require.resolve('@tsingwill/wdb/package.json');
  const pkg = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  if (pkg.version !== '0.1.2') throw new Error('Expected official @tsingwill/wdb 0.1.2; run npm ci');
  return path.resolve(path.dirname(manifest), typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.wdb);
}
function psQuote(value) { return "'" + String(value).replaceAll("'", "''") + "'"; }
class Wdb {
  constructor(options = {}, runner = spawn) { this.options = options; this.spawn = runner; }
  process(args, stream = false) {
    const global = [];
    if (this.options.device) global.push('--device', this.options.device);
    if (this.options.config) global.push('--config', this.options.config);
    const bounded = [...args];
    if (!stream && !bounded.includes('--reconnect-timeout')) bounded.push('--reconnect-timeout', '0');
    if (!stream && !bounded.includes('--request-timeout')) bounded.push('--request-timeout', '15000');
    const argv = [cliPath(), ...global, ...bounded, '--json'];
    argv.unshift(path.join(__dirname, 'wdb-forward-host.js'));
    return this.spawn(process.execPath, argv, { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  }
  async run(args, { timeout = 120000, signal } = {}) {
    if (signal?.aborted) throw new Error('Session was closed during startup');
    const child = this.process(args);
    return new Promise((resolve, reject) => {
      let stdout = '', stderr = '', overflow = false, bytes = 0, stopping = false, killTimer;
      child.stdin?.on('error', () => {});
      const stop = () => {
        if (stopping) return;
        stopping = true; child.stdin?.end(); child.kill('SIGINT');
        killTimer = setTimeout(() => child.kill('SIGKILL'), 5000); killTimer.unref();
      };
      const timer = setTimeout(() => { stop(); reject(new Error('wdb wait timed out; inspect task outcome before retrying')); }, timeout);
      const abort = () => { stop(); reject(new Error('Session was closed during startup')); };
      signal?.addEventListener('abort', abort, { once: true });
      const clear = () => { clearTimeout(timer); clearTimeout(killTimer); signal?.removeEventListener('abort', abort); };
      for (const [stream, name] of [[child.stdout, 'stdout'], [child.stderr, 'stderr']]) stream.on('data', b => {
        if (overflow) return;
        bytes += b.length;
        if (bytes > 4 * 1024 * 1024) { overflow = true; stop(); return; }
        if (name === 'stdout') stdout += b; else stderr += b;
      });
      child.once('error', e => { clear(); reject(e); });
      child.once('close', code => {
        clear();
        try {
          if (overflow) throw new Error('wdb output exceeded limit');
          let result;
          try { result = JSON.parse(stdout); } catch { throw new Error('Invalid official WDB response: ' + (stderr.trim() || stdout.slice(0, 500) || 'no output')); }
          const task = result.data?.task || result.data;
          const failure = result.error || task?.error;
          const allowed = args.includes('--detach') || (args[0] === 'task' && args[1] === 'get') ? ['succeeded', 'accepted', 'queued', 'running'] : ['succeeded'];
          if (code !== 0 || failure || !allowed.includes(result.status)) throw Object.assign(new Error(`${failure?.code || result.status}: ${failure?.message || stderr || 'wdb command failed'}${task?.id ? ` (task ${task.id})` : ''}`), { code: failure?.code, taskId: task?.id });
          resolve(result.data);
        } catch (e) { reject(e); }
      });
    });
  }
  async forward(remotePort, onFailure) {
    const child = this.process(['forward', 'tcp:0', `tcp:${remotePort}`], true);
    const lines = readline.createInterface({ input: child.stdout });
    let stopped = false, ready = false;
    let diagnostics = '';
    child.stdin?.on('error', () => {});
    child.stderr.on('data', bytes => { diagnostics = (diagnostics + bytes.toString()).slice(-8192); });
    const exited = new Promise(resolve => child.once('close', resolve));
    const close = async () => {
      if (stopped) return exited;
      stopped = true; child.stdin?.end(); child.kill('SIGINT');
      const killTimer = setTimeout(() => child.kill('SIGKILL'), 4000);
      await exited; clearTimeout(killTimer); lines.close();
    };
    return new Promise((resolve, reject) => {
      const fail = e => { if (stopped) return; if (ready) onFailure(e); else reject(e); void close(); };
      const timer = setTimeout(() => fail(new Error('wdb forward did not become ready')), 20000);
      child.once('error', fail);
      child.once('close', () => { clearTimeout(timer); if (!stopped) fail(new Error('Official wdb forward closed' + (diagnostics.trim() ? ': ' + diagnostics.trim() : ''))); });
      lines.on('line', line => {
        try {
          if (line.length > 65536) throw new Error('Oversized wdb event');
          const event = JSON.parse(line);
          if (event.error) throw new Error((event.error.code ? event.error.code + ': ' : '') + (event.error.message || 'Official WDB forward failed'));
          if (event.event === 'ready') {
            if (ready || !['127.0.0.1', '::1'].includes(event.listen?.host) || !Number.isInteger(event.listen.port) || event.listen.port < 1 || event.listen.port > 65535) throw new Error('Invalid forward endpoint');
            ready = true; clearTimeout(timer); resolve({ ...event.listen, close });
          } else if (['closed', 'connection_error', 'error'].includes(event.event)) fail(new Error(event.error?.message || event.message || 'wdb tunnel failed'));
        } catch (e) { fail(e); }
      });
    });
  }
}
module.exports = { Wdb, psQuote, cliPath };
