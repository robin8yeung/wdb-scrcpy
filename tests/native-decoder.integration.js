'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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
  assert.deepEqual(JSON.parse(result.stdout.trim()), { event: 'decoded', frames: 15 });
});
test('native decoder reports malformed media as failure', async () => {
  const result = await decode(Buffer.from('invalid media'));
  assert.equal(result.code, 1); assert.match(result.stderr, /Native video decoder/);
  assert.equal(JSON.parse(result.stdout.trim()).frames, 0);
});
test('native Command paste and focus transitions never emit a spurious Windows key', () => {
  const binary = path.resolve(__dirname, '../.runtime/native/native-input-test' + (process.platform === 'win32' ? '.exe' : ''));
  const result = spawnSync(binary, [], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.match(result.stdout, /input regressions passed/);
});
