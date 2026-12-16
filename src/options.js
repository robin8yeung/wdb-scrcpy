'use strict';
function parseOptions(argv) {
  const options = { fps: 30, bitrate: 8000000, maxSize: 1920, monitor: 0 };
  const flags = { '--device': 'device', '--config': 'config', '--fps': 'fps', '--max-fps': 'fps', '--video-bit-rate': 'bitrate', '--max-size': 'maxSize', '--monitor': 'monitor', '--remote-ffmpeg': 'ffmpeg', '--ffmpeg-binary': 'ffmpegBinary', '--native-binary': 'nativeBinary', '--window-title': 'windowTitle', '--window-width': 'windowWidth', '--window-height': 'windowHeight' };
  const booleans = { '--fullscreen': 'fullscreen', '--always-on-top': 'alwaysOnTop', '--window-borderless': 'borderless', '--print-fps': 'printFps' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') { options.help = true; continue; }
    if (arg === '--no-control') { options.noControl = true; continue; }
    if (booleans[arg]) { options[booleans[arg]] = true; continue; }
    const key = flags[arg];
    if (!key) throw new Error(`Unsupported option: ${arg}. See docs/PARITY.md for implementation status.`);
    if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`Missing value for ${arg}`);
    options[key] = argv[++i];
  }
  for (const [key, min, max] of [['fps', 1, 120], ['bitrate', 100000, 100000000], ['maxSize', 64, 8192], ['monitor', 0, 63], ['windowWidth', 64, 16384], ['windowHeight', 64, 16384]]) {
    if (options[key] === undefined) continue;
    options[key] = Number(options[key]);
    if (!Number.isInteger(options[key]) || options[key] < min || options[key] > max) throw new Error(`Invalid ${key}: expected ${min}..${max}`);
  }
  if (options.ffmpeg && options.ffmpegBinary) throw new Error('Choose --remote-ffmpeg or --ffmpeg-binary');
  return options;
}
module.exports = { parseOptions };
