'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'wdb-release-install-'));
const installRoot = path.join(temporary, 'Install Space 中文'), bin = path.join(temporary, 'Command Space 中文');
const env = { ...process.env, WDB_SCRCPY_HOME: installRoot, WDB_SCRCPY_BIN_DIR: bin, WDB_SCRCPY_ASSET_DIR: path.join(root, 'dist'), WDB_SCRCPY_MODIFY_PATH: '0', DYLD_LIBRARY_PATH: '', LD_LIBRARY_PATH: '' };
const executable = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe') : 'bash';
const args = process.platform === 'win32' ? ['-NoProfile', '-Command', fs.readFileSync(path.join(root, 'install.ps1'), 'utf8')] : [path.join(root, 'install.sh')];
function run(file, argv) {
  const result = spawnSync(file, argv, { env, encoding: 'utf8', maxBuffer: 1024 * 1024, windowsHide: true });
  if (result.status !== 0) throw new Error((result.stderr || result.error?.message || result.stdout).slice(-4000));
  return result.stdout.trim();
}
try {
  run(executable, args); run(executable, args);
  const launcher = path.join(bin, process.platform === 'win32' ? 'wdb-scrcpy.exe' : 'wdb-scrcpy');
  if (run(launcher, ['--version']) !== require('../package.json').version) throw new Error('Installed command returned wrong version');
  const doctor = JSON.parse(run(launcher, ['--doctor']));
  if (doctor.status !== 'ok' || doctor.decodedFrames !== 15) throw new Error('Installed native decoder failed');
  console.log(JSON.stringify({ installed: true, repeatedInstall: true, spaces: true, doctor }));
} finally { fs.rmSync(temporary, { recursive: true, force: true }); }
