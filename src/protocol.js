'use strict';
const { Transform } = require('node:stream');
const TYPES = Object.freeze({ HELLO: 1, VIDEO: 2, CONTROL: 3, ERROR: 4, STATS: 5, CURSOR: 6 });
const MAX_FRAME = 1024 * 1024;
function frame(type, payload) {
  if (!Object.values(TYPES).includes(type)) throw new Error('Unknown frame type');
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(JSON.stringify(payload));
  if (body.length > MAX_FRAME) throw new Error('Frame exceeds 1 MiB');
  const header = Buffer.alloc(5);
  header.writeUInt32BE(body.length + 1); header[4] = type;
  return Buffer.concat([header, body]);
}
class Decoder extends Transform {
  constructor() { super({ readableObjectMode: true }); this.pending = Buffer.alloc(0); }
  _transform(chunk, encoding, done) {
    try {
      this.pending = Buffer.concat([this.pending, chunk]);
      while (this.pending.length >= 5) {
        const length = this.pending.readUInt32BE();
        if (length < 1 || length > MAX_FRAME + 1) throw new Error('Invalid frame length');
        const type = this.pending[4];
        if (!Object.values(TYPES).includes(type)) throw new Error('Unknown frame type');
        if (this.pending.length < length + 4) break;
        this.push({ type, payload: Buffer.from(this.pending.subarray(5, length + 4)) });
        this.pending = this.pending.subarray(length + 4);
      }
      done();
    } catch (error) { done(error); }
  }
  _flush(done) { done(this.pending.length ? new Error('Truncated frame') : null); }
}
function validateControl(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid control');
  const schemas = {
    pointer: ['type', 'x', 'y'], button: ['type', 'button', 'down'],
    key: ['type', 'code', 'down'], wheel: ['type', 'delta'], text: ['type', 'text'],
    release: ['type'], ping: ['type'], stop: ['type']
  };
  const fields = schemas[value.type];
  if (!fields || fields.some(k => !Object.hasOwn(value, k)) || Object.keys(value).some(k => !fields.includes(k))) throw new Error('Invalid control fields');
  if (value.type === 'pointer' && !['x', 'y'].every(k => Number.isFinite(value[k]) && value[k] >= 0 && value[k] <= 1)) throw new Error('Invalid pointer');
  if (value.type === 'button' && ![0, 1, 2, 3, 4].includes(value.button)) throw new Error('Invalid button');
  if (['button', 'key'].includes(value.type) && typeof value.down !== 'boolean') throw new Error('Invalid input state');
  if (value.type === 'key' && (typeof value.code !== 'string' || !/^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-9]|2[0-4])|Arrow(Up|Down|Left|Right)|Shift(Left|Right)|Control(Left|Right)|Alt(Left|Right)|Meta(Left|Right)|Enter|Escape|Tab|Space|Backspace|Delete|Insert|Home|End|PageUp|PageDown|CapsLock|Minus|Equal|BracketLeft|BracketRight|Backslash|Semicolon|Quote|Backquote|Comma|Period|Slash)$/.test(value.code))) throw new Error('Unsupported key');
  if (value.type === 'wheel' && (!Number.isInteger(value.delta) || Math.abs(value.delta) > 1200)) throw new Error('Invalid wheel');
  if (value.type === 'text' && (typeof value.text !== 'string' || value.text.length > 16384 || value.text.includes('\0'))) throw new Error('Invalid text');
  return value;
}
function validateCursor(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 9 || bytes[0] > 1) throw new Error('Invalid cursor packet');
  const width = bytes.readUInt16BE(1), height = bytes.readUInt16BE(3);
  const x = bytes.readUInt16BE(5), y = bytes.readUInt16BE(7);
  if (!bytes[0]) {
    if (bytes.length !== 9 || width || height || x || y) throw new Error('Invalid hidden cursor');
  } else if (!width || !height || width > 256 || height > 256 || x >= width || y >= height || bytes.length !== 9 + width * height * 4) throw new Error('Invalid cursor dimensions');
  return bytes;
}
module.exports = { TYPES, MAX_FRAME, frame, Decoder, validateControl, validateCursor };
