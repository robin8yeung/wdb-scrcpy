'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { once } = require('node:events');
const { Session } = require('../src/session');
const { TYPES, Decoder, frame } = require('../src/protocol');
test('actual TCP agent framing delivers hello/video and authenticated control; cleanup is idempotent', async t => {
  let agentSocket;
  let released = false, prematureHalfClose = false;
  const gotAuth = Promise.withResolvers(), gotKey = Promise.withResolvers();
  const server = net.createServer(socket => {
    agentSocket = socket; const parser = new Decoder(); socket.pipe(parser);
    socket.on('end', () => { if (!released) prematureHalfClose = true; });
    parser.on('data', ({ payload }) => {
      const control = JSON.parse(payload);
      if (control.type === 'auth') {
        gotAuth.resolve(control);
        socket.write(frame(TYPES.HELLO, { version: 1, codec: 'h264', width: 640, height: 480 }));
        socket.write(frame(TYPES.VIDEO, Buffer.from([1, 2, 3, 4])));
      } else if (control.type === 'key') gotKey.resolve(control);
      else if (control.type === 'stop') {
        // The transport must stay open while the Windows agent releases input.
        setTimeout(() => { released = true; socket.end(); }, 50);
      }
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { agentSocket?.destroy(); await new Promise(resolve => server.close(resolve)); });
  let forwardsClosed = 0;
  const taskCalls = [];
  const session = new Session({}, { run: async args => { taskCalls.push(args); return {}; } });
  session.taskId = 'fixture-agent';
  session.forward = { host: '127.0.0.1', port: server.address().port, close: async () => { forwardsClosed++; } };
  t.after(() => session.close());
  const hello = once(session, 'hello'), video = once(session, 'video');
  await session.connect();
  assert.equal((await gotAuth.promise).token, session.token);
  assert.equal((await hello)[0].width, 640); assert.deepEqual((await video)[0], Buffer.from([1, 2, 3, 4]));
  session.control({ type: 'key', code: 'KeyA', down: true }); assert.equal((await gotKey.promise).down, true);
  await Promise.all([session.close(), session.close()]); assert.equal(forwardsClosed, 1);
  assert.equal(released, true); assert.equal(prematureHalfClose, false);
  assert.deepEqual(taskCalls.map(args => args.slice(0, 3)), [['task', 'wait', 'fixture-agent']]);
});
test('shutdown during asynchronous deployment waits and removes only its own directory', async () => {
  const pending = Promise.withResolvers(); let unblock;
  const created = new Promise(resolve => { unblock = resolve; });
  const calls = [];
  const wdb = { async run(args) {
    calls.push(args);
    if (args[0] === 'info') return { streaming: { version: 1, tcpForward: true }, desktop: { available: true } };
    if (args.includes('--script') && args[2].startsWith('$p=')) { unblock(); return pending.promise; }
    return {};
  } };
  const session = new Session({ device: 'fixture' }, wdb);
  const prepare = session.prepare(); await created;
  const failure = assert.rejects(prepare, /closed during startup/);
  const closing = session.close();
  pending.resolve({ data: { exitCode: 0, stdout: JSON.stringify({ directory: 'C:\\Users\\Test\\AppData\\Local\\wdb-scrcpy\\0123456789abcdef0123456789abcdef' }) } });
  await closing; await failure;
  assert.equal(calls.filter(args => args[0] === 'push').length, 0);
  assert.equal(calls.filter(args => args[0] === 'shell' && args[2].startsWith('Remove-Item')).length, 1);
});
test('invalid remote deployment paths are never used for recursive cleanup', async () => {
  const calls = [];
  const session = new Session({ device: 'fixture' }, { async run(args) {
    calls.push(args);
    if (args[0] === 'info') return { streaming: { version: 1, tcpForward: true }, desktop: { available: true } };
    return { data: { exitCode: 0, stdout: JSON.stringify({ directory: 'C:\\Users\\Test\\wdb-scrcpy\\..' }) } };
  } });
  await assert.rejects(session.prepare(), /Invalid deployment directory/);
  assert.equal(calls.length, 2);
});
for(const elevatedControl of [false,true]) test(`deployment waits on a separate readiness-file task${elevatedControl ? ' with UAC authorization' : ''}`, async () => {
  const calls = [], directory = 'C:\\Users\\Test\\AppData\\Local\\wdb-scrcpy\\0123456789abcdef0123456789abcdef';
  let closed = 0;
  const session = new Session({ device: 'fixture', fps: 30, bitrate: 8000000, maxSize: 1920, monitor: 0, elevatedControl }, {
    async run(args) {
      calls.push(args);
      if (args[0] === 'info') return { streaming: { version: 1, tcpForward: true }, desktop: { available: true } };
      if (args[0] === 'task' && args[1] === 'wait') return { data: { exitCode: 0, stdout: '{"port":43210}' } };
      if (args[0] === 'push' || args[0] === 'task') return {};
      if (args.includes('--detach')) return { id: 'fixture-task' };
      if (args[2].startsWith('$p=')) return { data: { exitCode: 0, stdout: JSON.stringify({ directory }) } };
      if (args[2].includes('@{compatible=')) return { data: { exitCode: 0, stdout: '{\"compatible\":false}' } };
      if (args[2].includes('ExtractToDirectory')) return { data: { exitCode: 0, stdout: 'WDB_SCRCPY_DEPLOYED' } };
      if (args[2].startsWith('$deadline=')) return { data: { exitCode: 0, stdout: '{"port":43210}\r\n' } };
      return {};
    },
    async forward(port) { assert.equal(port, session.remotePort); return { host: '127.0.0.1', port: 10000, close: async () => { closed++; } }; }
  }, { archive: '/fixture/server.zip', bytes: 1024, manifest: { version: '0.1.0', id: '0.1.0-0123456789abcdef', sha256: '0'.repeat(64), files: [] } });
  await session.prepare();
  assert.equal(calls.filter(args => args[0] === 'push').length, 2);
  assert.ok(calls.some(args => args[0] === 'shell' && args[2].includes('Test-Path -LiteralPath') && args[2].includes('session.json.ready')));
  assert.ok(calls.some(args => args[0] === 'task' && args[1] === 'wait' && args.includes(elevatedControl ? '170000' : '40000')));
  assert.equal(calls.some(args => args[0] === 'task' && args[1] === 'output'), false);
  await session.close(); assert.equal(closed, 1);
});
test('bare startup selects the only connected WDB device, ignoring saved offline devices', async () => {
  const wdb = { options: {}, async run(args) {
    if (args[0] === 'devices') return [{ deviceId: 'offline', connected: false }, { deviceId: 'unique', connected: true }];
    assert.equal(this.options.device, 'unique');
    throw new Error('selection observed before deployment');
  } };
  await assert.rejects(new Session({}, wdb).prepare(), /selection observed/);
});
test('bare startup rejects zero or multiple connections before deploying anything', async () => {
  for (const devices of [[], [{ deviceId: 'a', connected: true }, { deviceId: 'b', connected: true }]]) {
    let calls = 0;
    await assert.rejects(new Session({}, { async run(args) { calls++; assert.deepEqual(args, ['devices']); return devices; } }).prepare(), /No connected|More than one/);
    assert.equal(calls, 1);
  }
});

test('expired approval is diagnosed before deployment without recommending reinstallation', async()=>{
 const session=new Session({}, {async run(){return[{enabled:true,connected:false,connectionState:'approval_required'}]}});
 await assert.rejects(session.prepare(),error=>/authorization needs renewal/.test(error.message)&&!error.message.includes('installer'));
});
