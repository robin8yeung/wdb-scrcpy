'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { finished } = require('node:stream/promises');
const { Decoder, frame, TYPES, MAX_FRAME, validateControl } = require('../src/protocol');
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
test('unsupported scrcpy features and invalid numeric arguments fail explicitly', () => {
  for (const args of [['--audio'], ['--fps', '121'], ['--fps', 'NaN'], ['--monitor', '-1'], ['--max-size'], ['--device', '--no-control'], ['--remote-ffmpeg', 'C:\\ffmpeg.exe', '--ffmpeg-binary', './ffmpeg.exe']]) assert.throws(() => parseOptions(args));
  assert.equal(parseOptions(['--device', 'windows:18766', '--no-control']).noControl, true);
  assert.equal(parseOptions(['--ffmpeg-binary', './ffmpeg.exe']).ffmpegBinary, './ffmpeg.exe');
});
