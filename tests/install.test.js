'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
// These fixtures exercise the POSIX installer; PowerShell is verified by smoke-install.js on Windows.
const unixTest = process.platform === 'win32' ? test.skip : test;
const windowsTest = process.platform === 'win32' ? test : test.skip;
const installer = path.resolve(__dirname, '../install.sh');
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wdb-install-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const assets = path.join(root, 'assets'), mock = path.join(root, 'mock-bin');
  const name = 'wdb-scrcpy-0.1.0-darwin-arm64', payload = path.join(root, 'stage', name);
  for (const dir of [assets, mock, path.join(root, 'tmp'), path.join(payload, 'runtime'), path.join(payload, 'bin')]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(mock, 'uname'), '#!/bin/sh\ncase "$1" in -s) echo Darwin;; -m) echo arm64;; esac\n', { mode: 0o755 });
  fs.writeFileSync(path.join(mock, 'sysctl'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  fs.writeFileSync(path.join(payload, 'runtime/node'), '#!/bin/sh\nexec ' + ("'" + process.execPath.replaceAll("'", "'\\''") + "'") + ' "$@"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(payload, 'bin/self-check.js'), "console.log(JSON.stringify({status:'ok'}));");
  fs.writeFileSync(path.join(payload, 'bin/wdb-scrcpy.js'), "if(process.argv[2]==='--version')console.log('0.1.0');else console.log(JSON.stringify(process.argv.slice(2)));");
  const archive = path.join(assets, name + '.tar.gz');
  function packageArchive() {
    assert.equal(spawnSync('tar', ['-czf', archive, '-C', path.join(root, 'stage'), name]).status, 0);
    fs.writeFileSync(path.join(assets, 'SHA256SUMS.txt'), crypto.createHash('sha256').update(fs.readFileSync(archive)).digest('hex') + '  ' + path.basename(archive) + '\n');
  }
  packageArchive();
  const env = { ...process.env, PATH: mock + path.delimiter + process.env.PATH, TMPDIR: path.join(root, 'tmp'), WDB_SCRCPY_VERSION: '0.1.0', WDB_SCRCPY_ASSET_DIR: assets, WDB_SCRCPY_HOME: path.join(root, 'Install Root'), WDB_SCRCPY_BIN_DIR: path.join(root, 'Tool Bin'), WDB_SCRCPY_PROFILE: path.join(root, 'profile'), WDB_SCRCPY_MODIFY_PATH: '1' };
  return { root, assets, payload, archive, env, packageArchive, run: () => spawnSync('bash', [installer], { env, encoding: 'utf8' }) };
}
unixTest('one-command installer handles spaces, forwards argv and repeats without duplicate PATH entries', t => {
  const f = fixture(t), first = f.run(); assert.equal(first.status, 0, first.stderr);
  const launcher = path.join(f.env.WDB_SCRCPY_BIN_DIR, 'wdb-scrcpy');
  const output = spawnSync(launcher, ['--window-title', 'hello "quoted" \\ path', '中文'], { encoding: 'utf8' });
  assert.deepEqual(JSON.parse(output.stdout), ['--window-title', 'hello "quoted" \\ path', '中文']);
  const again = f.run(); assert.equal(again.status, 0, again.stderr);
  assert.equal(fs.readFileSync(f.env.WDB_SCRCPY_PROFILE, 'utf8').match(/# wdb-scrcpy command/g).length, 1);
});
unixTest('checksum failure preserves the working installation', t => {
  const f = fixture(t); assert.equal(f.run().status, 0);
  const current = path.join(f.env.WDB_SCRCPY_HOME, 'current'), before = fs.readFileSync(current, 'utf8');
  fs.appendFileSync(f.archive, 'tampered'); const failed = f.run();
  assert.notEqual(failed.status, 0); assert.match(failed.stderr, /checksum mismatch/); assert.equal(fs.readFileSync(current, 'utf8'), before);
});
unixTest('an unpublished release reports the missing asset and preserves the working installation', t => {
  const f = fixture(t); assert.equal(f.run().status, 0);
  const current = path.join(f.env.WDB_SCRCPY_HOME, 'current'), before = fs.readFileSync(current, 'utf8');
  delete f.env.WDB_SCRCPY_ASSET_DIR;
  fs.writeFileSync(path.join(f.root, 'mock-bin/curl'), '#!/bin/sh\nprintf 404\n', { mode: 0o755 });
  const failed = f.run();
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Cannot install v0\.1\.0: release asset SHA256SUMS\.txt was not found \(HTTP 404\)/);
  assert.match(failed.stderr, /release may not be published yet/);
  assert.match(failed.stderr, /Existing installation was preserved/);
  assert.equal(fs.readFileSync(current, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(path.join(f.root, 'tmp')), []);
});
windowsTest('PowerShell reports a missing release without retrying or changing the installed version', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wdb-install-missing-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'install'), temporary = path.join(root, 'temporary'), attempts = path.join(root, 'attempts');
  fs.mkdirSync(home); fs.mkdirSync(temporary);
  const current = path.join(home, 'current'); fs.writeFileSync(current, 'previous-version');
  const env = { ...process.env, TEMP: temporary, TMP: temporary, WDB_SCRCPY_VERSION: '0.1.0', WDB_SCRCPY_HOME: home, WDB_SCRCPY_BIN_DIR: path.join(home, 'bin'), WDB_SCRCPY_MODIFY_PATH: '0' };
  delete env.WDB_SCRCPY_ASSET_DIR;
  const quote = value => "'" + value.replaceAll("'", "''") + "'";
  const script = `class MissingReleaseException : System.Exception {
    [object]$Response
    MissingReleaseException() : base('Not Found') { $this.Response = [pscustomobject]@{StatusCode=404} }
  }
  function Invoke-WebRequest {
    param([switch]$UseBasicParsing,[string]$Uri,[string]$OutFile,[int]$TimeoutSec)
    Add-Content -LiteralPath ${quote(attempts)} -Value $Uri
    throw [MissingReleaseException]::new()
  }
  try { & ([scriptblock]::Create([IO.File]::ReadAllText(${quote(path.resolve(__dirname, '../install.ps1'))}))) }
  catch { [Console]::Error.WriteLine($_.Exception.Message); exit 1 }`;
  const result = spawnSync(path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'), ['-NoProfile', '-Command', script], { env, encoding: 'utf8' });
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /release asset SHA256SUMS\.txt was not found \(HTTP 404\)/);
  assert.equal(fs.readFileSync(attempts, 'utf8').trim().split(/\r?\n/).length, 1);
  assert.equal(fs.readFileSync(current, 'utf8'), 'previous-version');
  assert.deepEqual(fs.readdirSync(temporary), []);
});
unixTest('archive symlinks and an unrelated existing command are refused', t => {
  const f = fixture(t); fs.symlinkSync('/tmp', path.join(f.payload, 'escape')); f.packageArchive();
  assert.match(f.run().stderr, /links are not allowed/);
  fs.unlinkSync(path.join(f.payload, 'escape')); f.packageArchive();
  fs.mkdirSync(f.env.WDB_SCRCPY_BIN_DIR, { recursive: true });
  const command = path.join(f.env.WDB_SCRCPY_BIN_DIR, 'wdb-scrcpy'); fs.writeFileSync(command, 'user-owned command');
  assert.match(f.run().stderr, /not managed/); assert.equal(fs.readFileSync(command, 'utf8'), 'user-owned command');
});
unixTest('bad versions are rejected before any archive lookup', t => {
  const f = fixture(t); f.env.WDB_SCRCPY_VERSION = '../../escape'; assert.match(f.run().stderr, /Invalid release version/);
});
unixTest('a clean PATH gets an official WDB launcher with exact argument forwarding', t => {
  const f = fixture(t); f.env.PATH = path.join(f.root, 'mock-bin') + ':/usr/bin:/bin:/usr/sbin:/sbin';
  const official = path.join(f.payload, 'node_modules/windows-debug-bridge/bin'); fs.mkdirSync(official, { recursive: true });
  fs.writeFileSync(path.join(official, 'wdb.js'), 'console.log(JSON.stringify(process.argv.slice(2)));'); f.packageArchive();
  const installed = f.run(); assert.equal(installed.status, 0, installed.stderr);
  const argv = ['connect', 'example.test:18766', '--name', 'a "quoted" 中文 name'];
  const result = spawnSync(path.join(f.env.WDB_SCRCPY_BIN_DIR, 'wdb'), argv, { env: f.env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr); assert.deepEqual(JSON.parse(result.stdout), argv);
});
unixTest('an existing official WDB command is preserved', t => {
  const f = fixture(t); const original = '#!/bin/sh\necho existing-wdb\n';
  const official = path.join(f.root, 'mock-bin/wdb'); fs.writeFileSync(official, original, { mode: 0o755 });
  const installed = f.run(); assert.equal(installed.status, 0, installed.stderr);
  assert.equal(fs.readFileSync(official, 'utf8'), original); assert.equal(fs.existsSync(path.join(f.env.WDB_SCRCPY_BIN_DIR, 'wdb')), false);
});

unixTest('the immutable 0.1.0 payload retains its legacy wdb launcher when installed by the newer script', t=>{
 const f=fixture(t);f.env.PATH=path.join(f.root,'mock-bin')+':/usr/bin:/bin:/usr/sbin:/sbin';
 const legacy=path.join(f.payload,'node_modules/@tsingwill/wdb/bin');fs.mkdirSync(legacy,{recursive:true});fs.writeFileSync(path.join(legacy,'wdb.js'),'console.log(JSON.stringify(process.argv.slice(2)));');f.packageArchive();
 const installed=f.run();assert.equal(installed.status,0,installed.stderr);
 const output=spawnSync(path.join(f.env.WDB_SCRCPY_BIN_DIR,'wdb'),['devices'],{encoding:'utf8',env:f.env});assert.equal(output.status,0,output.stderr);assert.deepEqual(JSON.parse(output.stdout),['devices']);
});
