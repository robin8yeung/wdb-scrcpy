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
  process(args, supervise = false) {
    const global = [];
    if (this.options.device) global.push('--device', this.options.device);
    if (this.options.config) global.push('--config', this.options.config);
    const bounded = [...args];
    if (!supervise && !bounded.includes('--reconnect-timeout')) bounded.push('--reconnect-timeout', '0');
    if (!supervise && !bounded.includes('--request-timeout')) bounded.push('--request-timeout', '15000');
    const argv = [cliPath(), ...global, ...bounded, '--json'];
    if (supervise) argv.unshift(path.join(__dirname, 'wdb-forward-host.js'));
    return this.spawn(process.execPath, argv, { stdio: [supervise ? 'pipe' : 'ignore', 'pipe', 'pipe'], windowsHide: true });
  }
  async run(args, { timeout = 120000, signal } = {}) {
    if (signal?.aborted) throw new Error('Session was closed during startup');
    const child = this.process(args);
    return new Promise((resolve, reject) => {
      let stdout = '', stderr = '', overflow = false;
      const timer = setTimeout(() => { child.kill(); reject(new Error('wdb wait timed out; inspect task outcome before retrying')); }, timeout);
      const abort = () => { child.kill(); reject(new Error('Session was closed during startup')); };
      signal?.addEventListener('abort', abort, { once: true });
      const clear = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); };
      for (const [stream, name] of [[child.stdout, 'stdout'], [child.stderr, 'stderr']]) stream.on('data', b => {
        if (name === 'stdout') stdout += b; else stderr += b;
        if (stdout.length + stderr.length > 4 * 1024 * 1024) { overflow = true; child.kill(); }
      });
      child.once('error', e => { clear(); reject(e); });
      child.once('close', code => {
        clear();
        try {
          if (overflow) throw new Error('wdb output exceeded limit');
          const result = JSON.parse(stdout);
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
    child.stderr.resume();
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
      child.once('close', () => { clearTimeout(timer); if (!stopped) fail(new Error('Official wdb forward closed')); });
      lines.on('line', line => {
        try {
          if (line.length > 65536) throw new Error('Oversized wdb event');
          const event = JSON.parse(line);
          if (event.event === 'ready') {
            if (ready || !['127.0.0.1', '::1'].includes(event.listen?.host) || !Number.isInteger(event.listen.port) || event.listen.port < 1 || event.listen.port > 65535) throw new Error('Invalid forward endpoint');
            ready = true; clearTimeout(timer); resolve({ ...event.listen, close });
          } else if (event.event === 'closed' || event.event === 'connection_error') fail(new Error(event.error?.message || event.message || 'wdb tunnel failed'));
        } catch (e) { fail(e); }
      });
    });
  }
}
module.exports = { Wdb, psQuote, cliPath };
