'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { finished } = require('node:stream/promises');
const { Decoder, frame, TYPES, MAX_FRAME, validateControl, validateCursor } = require('../src/protocol');
const { parseOptions } = require('../src/options');
test('wire framing survives arbitrary splits and coalesced messages without changing video bytes', async () => {
  const video = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 256));
  const bytes = Buffer.concat([frame(TYPES.HELLO, { version: 1 }), frame(TYPES.VIDEO, video), frame(TYPES.VIDEO, Buffer.from([0, 0, 0, 1]))]);
  const decoder = new Decoder(), messages = [];
  decoder.on('data', m => messages.push(m));
  for (let offset = 0; offset < bytes.length; offset += 7) decoder.write(bytes.subarray(offset, offset + 7));
  decoder.end(); await finished(decoder);
  assert.equal(messages.length, 3); assert.deepEqual(JSON.parse(messages[0].payload), { version: 1 });
  assert.deepEqual(messages[1].payload, video); assert.deepEqual(messages[2].payload, Buffer.from([0, 0, 0, 1]));
});
test('parser fails on oversized, unknown, and truncated frames', async () => {
  for (const bytes of [Buffer.from([0, 0, 0, 0, 1]), Buffer.from([255, 255, 255, 255, 1]), Buffer.from([0, 0, 0, 1, 255]), frame(TYPES.VIDEO, Buffer.alloc(40)).subarray(0, 20)]) {
    const decoder = new Decoder(); decoder.resume(); const completion = finished(decoder); decoder.end(bytes);
    await assert.rejects(completion);
  }
  assert.throws(() => frame(TYPES.VIDEO, Buffer.alloc(MAX_FRAME + 1)));
});
test('control validation rejects malformed input and arbitrary command fields', () => {
  for (const value of [null, [], { type: 'exec', command: 'whoami' }, { type: 'pointer', x: NaN, y: 0 }, { type: 'pointer', x: 1.01, y: 0 }, { type: 'key', code: 'KeyA', down: 1 }, { type: 'key', code: 'Get-Process', down: true }, { type: 'button', button: 5, down: true }, { type: 'wheel', delta: 1201 }, { type: 'text', text: '\0' }, { type: 'ping', command: 'exec' }]) assert.throws(() => validateControl(value));
  for (const code of ['KeyA', 'Digit0', 'F24', 'ControlRight', 'ArrowDown', 'Space']) assert.equal(validateControl({ type: 'key', code, down: false }).code, code);
  assert.deepEqual(validateControl({ type: 'pointer', x: 0, y: 1 }), { type: 'pointer', x: 0, y: 1 });
});
test('scrcpy option names, aliases, defaults and unit suffixes are preserved', () => {
  assert.deepEqual(parseOptions([]), { fps: 0, bitrate: 8000000, maxSize: 0, monitor: 0, verbosity: 'info', elevatedControl: true });
  const options = parseOptions(['-s', 'windows:18766', '-m1920', '--max-fps=29.97', '-b8M', '-nf', '--display-id=2', '--window-width=0']);
  assert.equal(options.device, 'windows:18766'); assert.equal(options.bitrate, 8000000); assert.equal(options.maxSize, 1920);
  assert.equal(options.fps, 29.97); assert.equal(options.monitor, 2); assert.equal(options.noControl, true); assert.equal(options.fullscreen, true); assert.equal(options.windowWidth, 0);
  assert.equal(options.elevatedControl, false);
  assert.equal(parseOptions(['-b', '8000K']).bitrate, 8000000);
});
test('unsupported features and invented public options fail explicitly', () => {
  for (const args of [['devices'], ['connect', 'host'], ['--device', 'host'], ['--config', 'a'], ['--fps', '30'], ['--monitor', '0'], ['--remote-ffmpeg', 'x'], ['--ffmpeg-binary', 'x'], ['--native-binary', 'x'], ['--doctor'], ['--licenses'], ['--audio'], ['--max-fps', 'NaN'], ['--display-id', '-1'], ['--max-size'], ['--serial', '--no-control'], ['--video-bit-rate', '8MB'], ['--verbosity', 'silent'], ['--fullscreen=yes']]) assert.throws(() => parseOptions(args));
});
test('administrator input defaults on for control, with explicit ordinary and view-only modes', () => {
  assert.equal(parseOptions(['--elevated-control']).elevatedControl, true);
  assert.equal(parseOptions([]).elevatedControl, true);
  assert.equal(parseOptions(['--no-elevated-control']).elevatedControl, false);
  assert.equal(parseOptions(['--no-elevated-control', '--elevated-control']).elevatedControl, true);
  assert.equal(parseOptions(['--elevated-control', '--no-elevated-control']).elevatedControl, false);
  assert.equal(parseOptions(['--no-control']).elevatedControl, false);
  assert.equal(parseOptions(['--no-control','--no-elevated-control']).elevatedControl, false);
  assert.throws(() => parseOptions(['--elevated-control', '-n']), /cannot be combined/);
});

test('cursor packets preserve pixels/hotspots and reject unbounded or inconsistent bitmaps', () => {
  const cursor = Buffer.alloc(9 + 2 * 3 * 4); cursor[0] = 1; cursor.writeUInt16BE(2, 1); cursor.writeUInt16BE(3, 3); cursor.writeUInt16BE(1, 5); cursor.writeUInt16BE(2, 7); cursor.fill(127, 9);
  assert.equal(validateCursor(cursor), cursor); assert.equal(validateCursor(Buffer.alloc(9)).length, 9);
  for (const bad of [cursor.subarray(0, -1), Buffer.alloc(8), Buffer.from([2,0,0,0,0,0,0,0,0])]) assert.throws(() => validateCursor(bad));
  const hotspot = Buffer.from(cursor); hotspot.writeUInt16BE(2, 5); assert.throws(() => validateCursor(hotspot));
  const large = Buffer.from(cursor); large.writeUInt16BE(257, 1); assert.throws(() => validateCursor(large));
  const hidden = Buffer.from(cursor); hidden[0] = 0; assert.throws(() => validateCursor(hidden));
});
