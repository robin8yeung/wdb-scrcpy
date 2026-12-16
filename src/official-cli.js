'use strict';
const { spawn } = require('node:child_process');
const { cliPath } = require('./wdb');
function officialCli(args, runner = spawn) {
  return new Promise((resolve, reject) => {
    const child = runner(process.execPath, [cliPath(), ...args], { stdio: 'inherit', windowsHide: false });
    child.once('error', reject);
    child.once('close', (code, signal) => resolve(code ?? (signal === 'SIGINT' ? 130 : 1)));
  });
}
module.exports = { officialCli };
