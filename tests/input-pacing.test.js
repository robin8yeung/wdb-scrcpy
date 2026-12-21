'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { Session } = require('../src/session');
function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const session = new Session({ noControl: false });
  const messages = [];
  const socket = session.socket = new EventEmitter();
  socket.write = bytes => { const message=JSON.parse(bytes.subarray(5)); messages.push(message); if(message.type==='stop') socket.emit('close'); return true; };
  socket.end = bytes => { socket.write(bytes); socket.emit('close'); };
  socket.resume = () => {};
  socket.destroy = () => { socket.destroyed = true; };
  socket.writableLength = 0;
  return { session, messages };
}
const pointer = x => ({ type: 'pointer', x, y: 0.5 });
test('a burst of mouse positions keeps only the newest sample at the injection cadence', t => {
  const { session, messages } = fixture(t);
  for (let i = 0; i < 1000; i++) session.control(pointer(i / 1000));
  assert.equal(messages.length, 0);
  t.mock.timers.tick(16);
  assert.deepEqual(messages, [pointer(0.999)]);
  t.mock.timers.tick(100); assert.equal(messages.length, 1);
});
test('click and drag barriers preserve the last position, and focus release discards pending movement', t => {
  const { session, messages } = fixture(t);
  session.control(pointer(0.1)); session.control({ type: 'button', button: 0, down: true });
  session.control(pointer(0.2)); session.control(pointer(0.3)); session.control({ type: 'button', button: 0, down: false });
  session.control(pointer(0.4)); session.control({ type: 'release' });
  t.mock.timers.tick(100);
  assert.deepEqual(messages, [pointer(0.1), { type: 'button', button: 0, down: true }, pointer(0.3), { type: 'button', button: 0, down: false }, { type: 'release' }]);
});
test('disconnect cancels delayed movement and never replays input after shutdown', async t => {
  const { session, messages } = fixture(t);
  session.control(pointer(0.5)); await session.close();
  t.mock.timers.tick(100);
  assert.deepEqual(messages, [{ type: 'stop' }]);
});
