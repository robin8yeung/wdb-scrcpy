'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'wdb-release-install-'));
const installRoot = path.join(temporary, 'Install Space 中文'), bin = path.join(temporary, 'Command Space 中文');
const env = { ...process.env, PATH: process.platform === 'win32' ? `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}` : '/usr/bin:/bin:/usr/sbin:/sbin', WDB_SCRCPY_HOME: installRoot, WDB_SCRCPY_BIN_DIR: bin, WDB_SCRCPY_ASSET_DIR: path.join(root, 'dist'), WDB_SCRCPY_MODIFY_PATH: '0', DYLD_LIBRARY_PATH: '', DYLD_FALLBACK_LIBRARY_PATH: '', LD_LIBRARY_PATH: '' };
env.WDB_SCRCPY_VERSION = require('../package.json').version;
const executable = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe') : 'bash';
// The workflow may start in PowerShell 7, whose module paths must not leak into
// the Windows PowerShell 5.1 process used to verify our minimum supported shell.
if (process.platform === 'win32') {
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
}
const online = process.env.WDB_SCRCPY_ONLINE === '1';
if (online) delete env.WDB_SCRCPY_ASSET_DIR;
const args = online ? (process.platform === 'win32' ? ['-NoProfile', '-Command', "irm https://raw.githubusercontent.com/robin8yeung/wdb-scrcpy/main/install.ps1 | iex"] : ['-c', 'set -o pipefail; curl -fsSL https://raw.githubusercontent.com/robin8yeung/wdb-scrcpy/main/install.sh | bash']) : process.platform === 'win32' ? ['-NoProfile', '-Command', fs.readFileSync(path.join(root, 'install.ps1'), 'utf8')] : [path.join(root, 'install.sh')];
function run(file, argv) {
  const result = spawnSync(file, argv, { env, encoding: 'utf8', maxBuffer: 1024 * 1024, windowsHide: true });
  if (result.status !== 0) throw new Error((result.stderr || result.error?.message || result.stdout).slice(-4000));
  return result.stdout.trim();
}
try {
  run(executable, args); run(executable, args);
  const launcher = path.join(bin, process.platform === 'win32' ? 'wdb-scrcpy.exe' : 'wdb-scrcpy');
  if (run(launcher, ['--version']) !== require('../package.json').version) throw new Error('Installed command returned wrong version');
  const versionRoot = path.join(installRoot, 'versions', require('../package.json').version);
  const doctor = JSON.parse(run(path.join(versionRoot, 'runtime', process.platform === 'win32' ? 'node.exe' : 'node'), [path.join(versionRoot, 'bin/self-check.js')]));
  if (doctor.status !== 'ok' || doctor.decodedFrames !== 15) throw new Error('Installed native decoder failed');
  const installedCli = path.join(installRoot, 'versions', require('../package.json').version, 'bin/wdb-scrcpy.js');
  const wdb = path.join(bin, process.platform === 'win32' ? 'wdb.exe' : 'wdb');
  if (!run(wdb, ['--version']).includes('0.1.2')) throw new Error('Portable wdb entry is missing');
  const original = fs.readFileSync(installedCli);
  try {
    fs.writeFileSync(installedCli, 'console.log(JSON.stringify(process.argv.slice(2)));');
    const argumentsToCheck = ['hello "quoted" \\ path 中文', 'ends-with-backslash\\'];
    if (JSON.stringify(JSON.parse(run(launcher, argumentsToCheck))) !== JSON.stringify(argumentsToCheck)) throw new Error('Installed command changed argument quoting');
  } finally { fs.writeFileSync(installedCli, original); }
  // Exercise the actual managed launcher during upgrade, including Windows
  // keeping its own executable open. Emulate the available version response;
  // the installer still validates and relocates the real release archive.
  if (!online) {
    const oldVersion = '0.0.0';
    const oldRoot = path.join(installRoot, 'versions', oldVersion);
    fs.renameSync(versionRoot, oldRoot);
    fs.writeFileSync(path.join(installRoot, 'current'), oldVersion);
    fs.writeFileSync(path.join(oldRoot, 'bin/wdb-scrcpy.js'), `
      const api = require('../src/upgrade');
      api.upgrade({
        check: async () => ${JSON.stringify(require('../package.json').version)},
        install: (version, installation) => api.installVersion(version, installation, { assetDirectory: ${JSON.stringify(path.join(root, 'dist'))} })
      }).catch(error => { console.error(error.message); process.exitCode = 1; });
    `);
    run(launcher, ['upgrade']);
    if (run(launcher, ['--version']) !== require('../package.json').version) throw new Error('Upgrade did not activate the new package');
    if (!fs.existsSync(oldRoot)) throw new Error('Upgrade removed the previous package');
  }
  console.log(JSON.stringify({ installed: true, repeatedInstall: true, spacesAndUnicodePaths: true, argumentQuoting: true, developerPathRemoved: true, doctor }));
} finally { fs.rmSync(temporary, { recursive: true, force: true }); }
