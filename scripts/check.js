'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
let failed = false;
for (const directory of ['src', 'bin', 'scripts', 'tests']) {
  for (const name of fs.readdirSync(directory).filter(name => name.endsWith('.js'))) {
    const file = path.join(directory, name);
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    if (result.status !== 0) { failed = true; console.error(result.stderr); }
    if (directory === 'src' && /require\(['"](?:\.\.\/wdb|.*wdb\/src\/)/.test(fs.readFileSync(file, 'utf8'))) { failed = true; console.error('Forbidden WDB internal dependency: ' + file); }
    if (['src', 'bin'].includes(directory) && /viewer-server|createBrowserTab|electron|createServer\(/i.test(fs.readFileSync(file, 'utf8'))) { failed = true; console.error('Desktop client must start a native window: ' + file); }
  }
}
if (failed) process.exitCode = 1; else console.log('JavaScript syntax and dependency boundary checks passed.');
