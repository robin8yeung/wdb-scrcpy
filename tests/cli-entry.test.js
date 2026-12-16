'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
test('portable CLI version/help work without a device or native window', () => {
  const script = path.resolve(__dirname, '../bin/wdb-scrcpy.js');
  const version = spawnSync(process.execPath, [script, '--version'], { encoding: 'utf8' });
  assert.equal(version.status, 0); assert.equal(version.stdout.trim(), require('../package.json').version);
  const help = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' }); assert.equal(help.status, 0); assert.match(help.stdout, /independent native window/);
});
test('connection management is rejected by the desktop CLI before any device access', () => {
  const script = path.resolve(__dirname, '../bin/wdb-scrcpy.js');
  for (const command of ['connect', 'devices', 'info', 'disconnect']) {
    const result = spawnSync(process.execPath, [script, command], { encoding: 'utf8' });
    assert.equal(result.status, 1); assert.match(result.stderr, /Connect and manage devices with official wdb/);
  }
});
