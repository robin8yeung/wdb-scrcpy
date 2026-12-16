#!/usr/bin/env node
'use strict';
const { parseOptions } = require('../src/options');
const { Session } = require('../src/session');
const { NativeViewer, resolveNative } = require('../src/native-viewer');
const HELP = `wdb-scrcpy — native Windows desktop over official WDB

Usage: wdb-scrcpy [options]

  -s, --serial <serial>     Select a WDB device by address or id
  -m, --max-size <value>    Limit video width and height (default: 0, unlimited)
      --max-fps <value>     Limit capture frame rate (default: unlimited)
  -b, --video-bit-rate <n>  Video bit rate in bits/s; K/M supported (default: 8M)
      --display-id <id>     Display to mirror (default: 0)
  -n, --no-control          View only
  -f, --fullscreen          Start in fullscreen
      --always-on-top       Keep the window on top
      --window-borderless   Disable window decorations
      --window-title <text> Set the window title
      --window-width <n>    Initial width (default: 0, automatic)
      --window-height <n>   Initial height (default: 0, automatic)
      --print-fps           Print actual decoded/rendered frames per second
  -V, --verbosity <level>   verbose, debug, info, warn or error (default: info)
  -v, --version             Print version
  -h, --help                Print this help

Connect with official wdb first. One connected device is selected automatically.
Missing server files are deployed through WDB before the window opens.
Close the independent native window or press Ctrl+C to stop.
Supported options follow scrcpy v5.1; pending features: docs/PARITY.md.`;
async function main(argv) {
  const options = parseOptions(argv);
  if (options.help) { console.log(HELP); return; }
  if (options.version) { console.log(require('../package.json').version); return; }
  const levels = { verbose: 0, debug: 1, info: 2, warn: 3, error: 4 };
  const log = (level, text) => { if (levels[level] >= levels[options.verbosity]) console.error(`${level.toUpperCase()}: ${text}`); };
  const binary = resolveNative(options);
  const session = new Session(options);
  const viewer = new NativeViewer(session, options, binary);
  session.on('failure', error => { log('error', error.message); viewer.endInput(); process.exitCode = session.hello ? 2 : 1; });
  session.on('log', message => log('info', message));
  session.on('cleanup-warning', message => log('warn', 'Cleanup incomplete: ' + message));
  viewer.on('failure', error => { if (session.closing) log('error', error.message); process.exitCode = session.hello ? 2 : 1; });
  viewer.on('first-frame', meta => log('info', `Connected: ${session.info.hostname}, ${meta.width}x${meta.height}, native SDL window`));
  let previous;
  viewer.on('stats', stats => {
    if (options.printFps && previous) {
      const seconds = (stats.elapsedMs - previous.elapsedMs) / 1000;
      if (seconds > 0) log('info', `FPS: decoded ${((stats.decodedFrames - previous.decodedFrames) / seconds).toFixed(1)}, rendered ${((stats.renderedFrames - previous.renderedFrames) / seconds).toFixed(1)}`);
    }
    previous = stats;
  });
  let previousServer;
  session.on('server-stats', stats => {
    if (options.printFps && previousServer) {
      const seconds = (stats.elapsedMs - previousServer.elapsedMs) / 1000;
      if (seconds > 0) log('info', `FPS: encoded ${((stats.encodedFrames - previousServer.encodedFrames) / seconds).toFixed(1)}`);
    }
    previousServer = stats;
  });
  let interrupted = false;
  const stop = () => { interrupted = true; viewer.endInput(); void session.close(); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  try {
    log('info', 'Preparing Windows desktop through official wdb…');
    await session.prepare();
    if (session.closing) return;
    await session.connect();
    await new Promise(resolve => { if (session.closing) resolve(); else session.once('closed', resolve); });
  } catch (error) {
    if (!interrupted) throw error;
  } finally {
    await viewer.close(); await session.close();
    process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
  }
}
if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { main, HELP };
