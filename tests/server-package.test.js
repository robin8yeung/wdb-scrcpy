'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { deployServer } = require('../src/server-package');
const { shellResult } = require('../src/session');
const bundle = { archive: '/fixture/server.zip', bytes: 4 * 1048576, manifest: { version: '0.1.0', id: '0.1.0-0123456789abcdef', sha256: '0'.repeat(64), files: [{ path: 'WdbScrcpyAgent.exe', sha256: '1'.repeat(64) }, { path: 'ffmpeg.exe', sha256: '2'.repeat(64) }, { path: 'wdb-scrcpy-encoder.exe', sha256: '3'.repeat(64) }] } };
const directory = 'C:\\Users\\Test\\AppData\\Local\\wdb-scrcpy\\0123456789abcdef0123456789abcdef';
for (const compatible of [false, true]) test(`server deployment ${compatible ? 'reuses compatible files without uploading' : 'uploads, verifies and installs a complete package'}`, async () => {
  const calls = [], logs = [];
  const wdb = { async run(args) {
    calls.push(args);
    return { data: { exitCode: 0, stdout: args[2]?.includes('ExtractToDirectory') ? 'WDB_SCRCPY_DEPLOYED' : JSON.stringify({ compatible }) } };
  } };
  const cache = await deployServer(wdb, bundle, directory, log => logs.push(log), () => {}, shellResult);
  assert.match(cache, /\\server\\0\.1\.0-/);
  assert.equal(calls.filter(args => args[0] === 'push').length, compatible ? 0 : 1);
  if (compatible) assert.match(logs.at(-1), /Reusing verified/);
  else {
    assert.match(logs[1], /pushing 4.0 MiB/); assert.match(logs.at(-1), /deployed and verified/);
    const script = calls.at(-1)[2];
    for (const guard of ['SERVER_ARCHIVE_CHECKSUM_MISMATCH', 'SERVER_ARCHIVE_UNEXPECTED_ENTRY', 'SERVER_FILE_CHECKSUM_MISMATCH', 'SERVER_CACHE_NOT_OWNED']) assert.ok(script.includes(guard));
    assert.ok(script.includes('previous-cache')); // Replacement is limited to a cache carrying our exact ownership marker.
  }
});
test('failed deployment never claims success or starts a desktop', async () => {
  const logs = [];
  const wdb = { async run(args) { if (args[0] === 'push') throw new Error('transfer failed'); return { data: { exitCode: 0, stdout: '{"compatible":false}' } }; } };
  await assert.rejects(deployServer(wdb, bundle, directory, text => logs.push(text), () => {}, shellResult), /transfer failed/);
  assert.equal(logs.some(text => text.includes('deployed and verified')), false);
});
