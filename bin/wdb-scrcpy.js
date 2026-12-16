#!/usr/bin/env node
'use strict';
const { parseOptions } = require('../src/options');
const { Session } = require('../src/session');
const { NativeViewer, resolveNative } = require('../src/native-viewer');
const { officialCli } = require('../src/official-cli');
const HELP = `wdb-scrcpy — native Windows desktop over official WDB

Usage: wdb-scrcpy --device <address|id> [options]
       wdb-scrcpy connect <address> | devices | info | disconnect
  --version                Print this tool's version
  --licenses               Show bundled dependency notices
  --doctor                 Verify the bundled runtime and native decoder (offline)
  --remote-ffmpeg <path>     Absolute Windows FFmpeg path (default: PATH)
  --ffmpeg-binary <exe>      Upload a local Windows FFmpeg into this session
  --config <directory>      WDB paired client configuration
  --max-size <pixels>       Maximum video dimension (default 1920)
  --max-fps, --fps <1..120>  Requested frame rate (default 30)
  --video-bit-rate <bps>    H.264 bitrate (default 8000000)
  --monitor <index>         Windows monitor index (default 0)
  --no-control             View only
  --fullscreen             Start the native window in fullscreen (Alt+F toggles)
  --always-on-top          Keep the native window on top
  --window-borderless      Hide native window decorations
  --window-title <title>   Native window title
  --window-width <pixels>  Initial native window width
  --window-height <pixels> Initial native window height
  --print-fps              Report native decode/render frame counts
  --native-binary <path>   Override the packaged SDL/FFmpeg viewer

The CLI opens an independent native window. Close it or press Ctrl+C to stop.
Development build: npm run build:native (requires SDL2/FFmpeg development libs).
Full scrcpy parity is tracked in docs/PARITY.md.`;
async function main(argv) {
  if (argv.length === 1 && ['--version', '-v'].includes(argv[0])) { console.log(require('../package.json').version); return; }
  if (argv.length === 1 && argv[0] === '--licenses') { console.log(require('node:fs').readFileSync(require('node:path').join(__dirname, '../THIRD-PARTY-NOTICES.md'), 'utf8')); return; }
  if (argv.length === 1 && argv[0] === '--doctor') { console.log(JSON.stringify(await require('../src/doctor').doctor())); return; }
  if (['connect', 'devices', 'info', 'disconnect'].includes(argv[0])) { process.exitCode = await officialCli(argv); return; }
  const options = parseOptions(argv);
  if (options.help) { console.log(HELP); return; }
  const binary = resolveNative(options);
  const session = new Session(options);
  const viewer = new NativeViewer(session, options, binary);
  session.on('failure', error => { console.error(error.message); process.exitCode = 1; });
  session.on('cleanup-warning', message => console.error('Cleanup incomplete: ' + message));
  viewer.on('failure', error => { if (session.closing) console.error(error.message); process.exitCode = 1; });
  viewer.on('ready', meta => console.error(`Connected: ${session.info.hostname}, ${meta.width}x${meta.height}, native SDL window`));
  let previous;
  viewer.on('stats', stats => {
    if (options.printFps && previous) console.error(`Video: decoded +${stats.decodedFrames - previous.decodedFrames}, rendered +${stats.renderedFrames - previous.renderedFrames} frames`);
    previous = stats;
  });
  const stop = () => { viewer.endInput(); void session.close(); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  try {
    console.error('Preparing standalone Windows agent through official wdb…');
    await session.prepare();
    if (session.closing) return;
    await session.connect();
    await new Promise(resolve => { if (session.closing) resolve(); else session.once('closed', resolve); });
  } finally {
    await viewer.close(); await session.close();
    process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
  }
}
if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { main, HELP };
