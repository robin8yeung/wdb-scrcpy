'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { Wdb, cliPath, psQuote } = require('../src/wdb');
function fakeChild() {
  const child = new EventEmitter(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.kill = () => { queueMicrotask(() => { child.stdout.end(); child.stderr.end(); child.emit('close', 0); }); return true; };
  return child;
}
test('runtime uses the pinned fork public CLI, device selectors stay separate argv, PowerShell literals escape quotes', async () => {
  let invocation;
  const wdb = new Wdb({ device: 'host:18766', config: '/a path/config' }, (exe, args, options) => {
    invocation = { exe, args, options }; const child = fakeChild();
    queueMicrotask(() => { child.stdout.end(JSON.stringify({ status: 'succeeded', data: { version: 'test' } })); child.emit('close', 0); });
    return child;
  });
  assert.deepEqual(await wdb.run(['info']), { version: 'test' });
  assert.equal(invocation.exe, process.execPath);
  assert.match(invocation.args[0], /wdb-forward-host\.js$/); assert.equal(invocation.args[1], cliPath()); assert.match(cliPath().replaceAll('\\', '/'), /node_modules\/windows-debug-bridge\/bin\/wdb.js$/);
  assert.deepEqual(invocation.args.slice(2), ['--device', 'host:18766', '--config', '/a path/config', 'info', '--reconnect-timeout', '0', '--request-timeout', '15000', '--json']);
  assert.equal(invocation.options.shell, undefined);
  assert.equal(psQuote("C:\\O'Brien\\agent.ps1"), "'C:\\O''Brien\\agent.ps1'");
});
test('forward waits for fragmented NDJSON ready and closes its owned process once', async () => {
  let child, killed = 0, invocation;
  const wdb = new Wdb({}, (exe, args) => {
    invocation = args;
    child = fakeChild(); const kill = child.kill; child.kill = () => { killed++; return kill(); };
    queueMicrotask(() => { child.stdout.write('{"event":"rea'); child.stdout.write('dy","listen":{"host":"127.0.0.1","port":12345}}\n'); });
    return child;
  });
  const rule = await wdb.forward(23456, () => assert.fail('unexpected failure'));
  assert.equal(invocation.includes('--reconnect-timeout'), false);
  assert.equal(invocation.includes('--request-timeout'), false);
  assert.match(invocation[0], /wdb-forward-host\.js$/);
  assert.equal(rule.port, 12345); await Promise.all([rule.close(), rule.close()]); assert.equal(killed, 1);
});
test('forward rejects non-loopback ready without exposing a tunnel', async () => {
  const wdb = new Wdb({}, () => { const child = fakeChild(); queueMicrotask(() => child.stdout.write('{"event":"ready","listen":{"host":"0.0.0.0","port":12345}}\n')); return child; });
  await assert.rejects(wdb.forward(23456, () => {}), /Invalid forward endpoint/);
});
test('failed task inside a successful WDB response retains the actual error and task identity', async () => {
  const wdb = new Wdb({}, () => { const child = fakeChild(); queueMicrotask(() => { child.stdout.end(JSON.stringify({ status: 'succeeded', data: { id: 'fixture-task', error: { code: 'PROCESS_FAILED', message: 'Process exited with code 1' } } })); child.emit('close', 1); }); return child; });
  await assert.rejects(wdb.run(['shell', '--script', 'throw']), error => error.code === 'PROCESS_FAILED' && error.taskId === 'fixture-task' && error.message.includes('Process exited with code 1'));
});
test('wdb forward errors retain their actual reason before readiness', async () => {
  const wdb = new Wdb({}, () => { const child = fakeChild(); queueMicrotask(() => child.stdout.write('{"event":"error","error":{"code":"PAIRING_REQUIRED","message":"Approval expired"}}\n')); return child; });
  await assert.rejects(wdb.forward(23456, () => {}), /PAIRING_REQUIRED: Approval expired/);
});
