'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { resolveNative } = require('./native-viewer');
const { cliPath } = require('./wdb');
async function doctor() {
  cliPath();
  const server = await require('./server-package').loadServerBundle();
  const root = path.resolve(__dirname, '..');
  const fixture = [path.join(root, 'resources/h264-fragmented.mp4'), path.join(root, 'tests/fixtures/h264-fragmented.mp4')].find(file => fs.existsSync(file));
  if (!fixture) throw new Error('Native decoder fixture is missing; reinstall the release package.');
  const child = spawn(resolveNative(), ['--decode-only'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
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
        if (code !== 0 || JSON.parse(stdout.trim()).frames !== 15) throw new Error(`Native decoder self-check failed (${code}): ${stderr}`);
        resolve({ status: 'ok', version: require('../package.json').version, platform: process.platform, arch: process.arch, wdb: '0.1.2', nativeDecoder: 'h264', decodedFrames: 15, server: server.manifest.id });
      } catch (error) { reject(error); }
    });
    child.stdin.end(fs.readFileSync(fixture));
  });
}
module.exports = { doctor };
