'use strict';
// Public names/defaults follow scrcpy v5.1 app/src/cli.c. Transport selection
// maps scrcpy's serial to wdb's device selector; connection stays in wdb.
function parseOptions(argv) {
  const options = { fps: 0, bitrate: 8000000, maxSize: 0, monitor: 0, verbosity: 'info' };
  const values = { '-s': 'device', '--serial': 'device', '-b': 'bitrate', '--video-bit-rate': 'bitrate', '-m': 'maxSize', '--max-size': 'maxSize', '--max-fps': 'fps', '--display-id': 'monitor', '-V': 'verbosity', '--verbosity': 'verbosity', '--window-title': 'windowTitle', '--window-width': 'windowWidth', '--window-height': 'windowHeight' };
  const booleans = { '-h': 'help', '--help': 'help', '-v': 'version', '--version': 'version', '-n': 'noControl', '--no-control': 'noControl', '--elevated-control': 'elevatedControl', '--no-elevated-control': 'elevatedControl', '-f': 'fullscreen', '--fullscreen': 'fullscreen', '--always-on-top': 'alwaysOnTop', '--window-borderless': 'borderless', '--print-fps': 'printFps' };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i], attached;
    if (arg.startsWith('--') && arg.includes('=')) { const at = arg.indexOf('='); attached = arg.slice(at + 1); arg = arg.slice(0, at); }
    else if (/^-[^-].+/.test(arg)) {
      if (values[arg.slice(0, 2)]) { attached = arg.slice(2); arg = arg.slice(0, 2); }
      else if ([...arg.slice(1)].every(letter => booleans['-' + letter])) { for (const letter of arg.slice(1)) options[booleans['-' + letter]] = true; continue; }
    }
    if (booleans[arg]) { if (attached !== undefined) throw new Error(`Option ${arg} does not take a value`); options[booleans[arg]] = arg !== '--no-elevated-control'; continue; }
    const key = values[arg];
    if (!key) throw new Error(`Unsupported option: ${arg}. See docs/PARITY.md for implementation status. Connect and manage devices with wdb.`);
    const value = attached === undefined ? argv[++i] : attached;
    if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
    options[key] = value;
  }
  if (typeof options.bitrate === 'string') {
    const match = /^(\d+)([KM]?)$/.exec(options.bitrate);
    if (!match) throw new Error('Invalid video bit rate: use bits/s, K or M');
    options.bitrate = Number(match[1]) * ({ '': 1, K: 1000, M: 1000000 }[match[2]]);
  }
  for (const [key, max] of [['bitrate', 0x7fffffff], ['maxSize', 0xffff], ['monitor', 0x7fffffff], ['windowWidth', 0xffff], ['windowHeight', 0xffff]]) {
    if (options[key] === undefined) continue;
    if (!/^\d+$/.test(String(options[key]))) throw new Error(`Invalid ${key}: expected 0..${max}`);
    options[key] = Number(options[key]);
    if (!Number.isSafeInteger(options[key]) || options[key] > max) throw new Error(`Invalid ${key}: expected 0..${max}`);
  }
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(String(options.fps))) throw new Error('Invalid max fps');
  options.fps = Number(options.fps);
  if (!Number.isFinite(options.fps) || options.fps < 0) throw new Error('Invalid max fps');
  if (!['verbose', 'debug', 'info', 'warn', 'error'].includes(options.verbosity)) throw new Error('Invalid verbosity: use verbose, debug, info, warn or error');
  if (options.noControl && options.elevatedControl) throw new Error('--elevated-control cannot be combined with --no-control');
  if (options.elevatedControl === undefined) options.elevatedControl = !options.noControl;
  if (process.env.WDB_CONFIG) options.config = process.env.WDB_CONFIG;
  return options;
}
module.exports = { parseOptions };
