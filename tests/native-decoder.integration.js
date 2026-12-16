'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { spawnSync } = require('node:child_process');
const { resolveNative } = require('../src/native-viewer');
function decode(bytes) {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveNative(), ['--decode-only'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let stdout = '', stderr = '';
    child.stdout.on('data', b => { stdout += b; }); child.stderr.on('data', b => { stderr += b; });
    child.once('error', reject); child.once('close', code => resolve({ code, stdout, stderr }));
    child.stdin.on('error', () => {});
    // Fragment both MP4 box headers and H.264 data across arbitrary writes.
    for (let i = 0; i < bytes.length; i += 37) child.stdin.write(bytes.subarray(i, i + 37));
    child.stdin.end();
  });
}
test('actual native FFmpeg decoder consumes a fragmented H.264 MP4 stream', async () => {
  const bytes = fs.readFileSync(path.join(__dirname, 'fixtures/h264-fragmented.mp4'));
  const result = await decode(bytes);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line)).findLast(value => value.event === 'decoded'), { event: 'decoded', frames: 15 });
});
test('native decoder reports malformed media as failure', async () => {
  const result = await decode(Buffer.from('invalid media'));
  assert.equal(result.code, 1); assert.match(result.stderr, /Native video decoder/);
  assert.equal(result.stdout.trim().split(/\r?\n/).map(line => JSON.parse(line)).findLast(value => value.event === 'decoded').frames, 0);
});
test('native Command paste and focus transitions never emit a spurious Windows key', () => {
  const binary = path.resolve(__dirname, '../.runtime/native/native-input-test' + (process.platform === 'win32' ? '.exe' : ''));
  const result = spawnSync(binary, [], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.match(result.stdout, /input regressions passed/);
});
test('a complete NUT video packet is decoded before another frame or EOF', { timeout: 10000 }, async t => {
  const child = spawn(resolveNative(), ['--decode-only', '--format', 'nut'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  t.after(() => { child.stdin.destroy(); child.kill(); });
  const exited = once(child, 'close');
  const lines = readline.createInterface({ input: child.stdout });
  const ready = Promise.withResolvers(), first = Promise.withResolvers();
  lines.on('line', line => { const event = JSON.parse(line); if (event.event === 'decoder-ready') ready.resolve(); if (event.event === 'first-frame') first.resolve(event); });
  child.stderr.resume(); child.stdin.on('error', () => {});
  let timer;
  const deadline = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('Single video packet waited for a second frame or EOF')), 7000); });
  try {
    await Promise.race([ready.promise, deadline]);
    const bytes = fs.readFileSync(path.join(__dirname, 'fixtures/h264-single-frame.nut'));
    const { packetEnd } = require('./fixtures/h264-single-frame.json');
    child.stdin.write(bytes.subarray(0, packetEnd)); // No index/trailer and keep stdin open.
    const event = await Promise.race([first.promise, deadline]);
    assert.ok(event.width > 0 && event.height > 0); assert.equal(child.exitCode, null);
    child.stdin.end(); const [code] = await exited; assert.equal(code, 0);
  } finally { clearTimeout(timer); lines.close(); }
});
