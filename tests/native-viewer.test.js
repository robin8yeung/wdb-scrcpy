'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { PassThrough } = require('node:stream');
const { NativeViewer, resolveNative } = require('../src/native-viewer');
const { frame, TYPES } = require('../src/protocol');
function fixture() {
  const session = new EventEmitter(); session.info = { hostname: 'Windows fixture' }; session.controls = []; session.failures = [];
  session.control = value => session.controls.push(value);
  session.fail = error => { session.failures.push(error); session.closing = true; };
  session.close = async () => { session.closing = true; };
  const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.kill = () => child.emit('close', null);
  let invocation;
  const viewer = new NativeViewer(session, { fullscreen: true, noControl: false }, '/native/viewer', (file, args, options) => { invocation = { file, args, options }; return child; });
  session.emit('hello', { width: 1280, height: 720 });
  return { session, child, viewer, invocation };
}
test('native process receives media bytes and routes native controls without opening a web server', async () => {
  const { session, child, viewer, invocation } = fixture();
  assert.equal(invocation.file, '/native/viewer'); assert.ok(invocation.args.includes('--fullscreen'));
  assert.equal(invocation.options.shell, undefined);
  const media = once(child.stdin, 'data'); session.emit('video', Buffer.from([0, 0, 0, 1]));
  assert.deepEqual((await media)[0], frame(TYPES.VIDEO, Buffer.from([0, 0, 0, 1])));
  const cursor = once(child.stdin, 'data'); session.emit('cursor', Buffer.alloc(9));
  assert.deepEqual((await cursor)[0], frame(TYPES.CURSOR, Buffer.alloc(9)));
  assert.ok(invocation.args.includes('--framed-input'));
  const ready = once(viewer, 'ready'); child.stdout.write('{"event":"ready","width":1280,"height":720}\n');
  assert.equal((await ready)[0].width, 1280);
  const first = once(viewer, 'first-frame'); child.stdout.write('{\"event\":\"first-frame\",\"width\":1280,\"height\":720}\n');
  assert.equal((await first)[0].height, 720);
  child.stdout.write('{"type":"key","code":"KeyA","down":true}\n'); assert.equal(session.controls[0].code, 'KeyA');
  child.stdout.write('{"type":"stop"}\n'); assert.equal(child.stdin.writableEnded, true); assert.equal(session.closing, true);
  child.emit('close', 0); await Promise.all([viewer.close(), viewer.close()]);
  assert.equal(session.listenerCount('video'), 0); assert.equal(session.listenerCount('cursor'), 0);
});
test('a decoder failure cannot be hidden by its preceding stop message', async () => {
  const { session, child, viewer } = fixture();
  const failure = once(viewer, 'failure'); child.stderr.write('invalid H.264'); child.stdout.write('{"type":"stop"}\n'); child.emit('close', 1);
  assert.match((await failure)[0].message, /invalid H.264/); assert.equal(session.failures.length, 1); await viewer.close();
});
test('malformed native input fails instead of reaching Windows', async () => {
  const { session, child, viewer } = fixture();
  child.stdout.write('{"type":"exec","command":"whoami"}\n'); assert.equal(session.controls.length, 0); assert.equal(session.failures.length, 1);
  child.emit('close', 0); await viewer.close();
});
test('missing native executable fails explicitly, without browser fallback', () => {
  const previous = process.env.WDB_SCRCPY_NATIVE_BINARY;
  try { process.env.WDB_SCRCPY_NATIVE_BINARY = '/does-not-exist/wdb-scrcpy-viewer'; assert.throws(() => resolveNative(), /Native SDL\/FFmpeg client is not built/); }
  finally { if (previous === undefined) delete process.env.WDB_SCRCPY_NATIVE_BINARY; else process.env.WDB_SCRCPY_NATIVE_BINARY = previous; }
});
test('a stalled native media pipe pauses upstream reception until it drains', async () => {
  const { session, child, viewer } = fixture();
  let pauses = 0, resumes = 0;
  session.pauseMedia = () => pauses++;
  session.resumeMedia = () => resumes++;
  session.emit('video', Buffer.alloc(100000));
  assert.equal(pauses, 1); assert.equal(resumes, 0);
  const drained = once(child.stdin, 'drain'); child.stdin.resume(); await drained;
  assert.equal(resumes, 1);
  child.emit('close', 0); await viewer.close();
  assert.equal(child.stdin.listenerCount('drain'), 0);
});
