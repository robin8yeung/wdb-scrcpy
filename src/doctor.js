'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { resolveNative } = require('./native-viewer');
const { cliPath, Wdb } = require('./wdb');
function decodeFixture(executable, fixture, container, expectedFrames) {
  const child = spawn(executable, ['--decode-only', '--format', container], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let stdout = '', stderr = '';
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error('Native decoder self-check timed out')); }, 15000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.stdout.on('data', bytes => { stdout = (stdout + bytes.toString()).slice(-8192); });
    child.stderr.on('data', bytes => { stderr = (stderr + bytes.toString()).slice(-8192); });
    child.stdin.on('error', () => {});
    child.once('close', code => {
      clearTimeout(timer);
      try {
        const summary = stdout.trim().split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)).findLast(value => value.event === 'decoded');
        if (code !== 0 || summary?.frames !== expectedFrames) throw new Error(`Native ${container} decoder self-check failed (${code}): ${stderr}`);
        resolve();
      } catch (error) { reject(error); }
    });
    child.stdin.end(fs.readFileSync(fixture));
  });
}
async function doctor() {
  cliPath();
  const wdb = await new Wdb().run(['--version']);
  const server = await require('./server-package').loadServerBundle();
  const root = path.resolve(__dirname, '..');
  const fixture = name => {
    const file = [path.join(root, 'resources', name), path.join(root, 'tests/fixtures', name)].find(file => fs.existsSync(file));
    if (!file) throw new Error('Native decoder fixture is missing; reinstall the release package.');
    return file;
  };
  const executable = resolveNative();
  await decodeFixture(executable, fixture('h264-fragmented.mp4'), 'mov', 15);
  await decodeFixture(executable, fixture('h264-single-frame.nut'), 'nut', 1);
  return { status: 'ok', version: require('../package.json').version, platform: process.platform, arch: process.arch, wdb: wdb.version, nativeDecoder: 'h264', decodedFrames: 15, nutFrames: 1, server: server.manifest.id };
}
module.exports = { doctor };
