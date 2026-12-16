'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const { officialCli } = require('../src/official-cli');
test('portable CLI version/help work without a device or native window', () => {
  const script = path.resolve(__dirname, '../bin/wdb-scrcpy.js');
  const version = spawnSync(process.execPath, [script, '--version'], { encoding: 'utf8' });
  assert.equal(version.status, 0); assert.equal(version.stdout.trim(), require('../package.json').version);
  const help = spawnSync(process.execPath, [script, '--help'], { encoding: 'utf8' }); assert.equal(help.status, 0); assert.match(help.stdout, /independent native window/);
});
test('connect delegates the complete argv to the pinned official CLI and preserves its exit code', async () => {
  let invocation;
  const code = await officialCli(['connect', 'example.test:18766', '--config', 'a path'], (exe, args, options) => {
    invocation = { exe, args, options }; const child = new EventEmitter(); queueMicrotask(() => child.emit('close', 1)); return child;
  });
  assert.equal(code, 1); assert.equal(invocation.exe, process.execPath); assert.deepEqual(invocation.args.slice(1), ['connect', 'example.test:18766', '--config', 'a path']); assert.equal(invocation.options.stdio, 'inherit');
});
