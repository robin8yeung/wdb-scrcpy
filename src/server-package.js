'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { psQuote } = require('./wdb');
async function loadServerBundle() {
  const root = path.resolve(__dirname, '../resources/server');
  let manifest;
  try { manifest = JSON.parse(await fs.readFile(path.join(root, 'server.json'), 'utf8')); }
  catch { throw new Error('Bundled Windows server is missing. Install a complete release, or build the server package as described in docs/DEVELOPMENT.md.'); }
  if (manifest.schema !== 1 || manifest.version !== require('../package.json').version || !/^wdb-scrcpy-server-[\w.-]+-win32-x64\.zip$/.test(manifest.archive) || !/^[a-f0-9]{64}$/.test(manifest.sha256) || manifest.id !== manifest.version + '-' + manifest.sha256.slice(0, 16) || !Array.isArray(manifest.files) || manifest.files.length < 3 || manifest.files.length > 64) throw new Error('Invalid bundled server manifest');
  const names = new Set();
  for (const entry of manifest.files) {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(entry.path) || !/^[a-f0-9]{64}$/.test(entry.sha256) || names.has(entry.path.toLowerCase())) throw new Error('Invalid bundled server file');
    names.add(entry.path.toLowerCase());
  }
  if (!names.has('wdbscrcpyagent.exe') || !names.has('ffmpeg.exe') || !names.has('wdb-scrcpy-encoder.exe')) throw new Error('Incomplete bundled server');
  const archive = path.join(root, manifest.archive), stat = await fs.stat(archive);
  if (stat.size < 1024 || stat.size > 128 * 1024 * 1024 || crypto.createHash('sha256').update(await fs.readFile(archive)).digest('hex') !== manifest.sha256) throw new Error('Bundled server archive checksum mismatch');
  return { manifest, archive, bytes: stat.size };
}
function verificationScript(bundle, directory) {
  return `$cache=${psQuote(directory)}; $expected=${psQuote(JSON.stringify(bundle.manifest.files))}|ConvertFrom-Json;
function Get-Sha([string]$path) { $stream=[IO.File]::OpenRead($path); $sha=[Security.Cryptography.SHA256]::Create(); try { return ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant() } finally { $stream.Dispose(); $sha.Dispose() } }
function Test-Server([string]$directory) { if(-not [IO.File]::Exists((Join-Path $directory '.wdb-scrcpy-server'))) { return $false }; if([IO.File]::ReadAllText((Join-Path $directory '.wdb-scrcpy-server')) -ne ${psQuote(bundle.manifest.id)}) { return $false }; foreach($entry in $expected) { $p=Join-Path $directory $entry.path; if(-not [IO.File]::Exists($p) -or (Get-Sha $p) -ne $entry.sha256) { return $false } }; return $true };`;
}
async function deployServer(wdb, bundle, workDirectory, log, checkOpen, shellResult) {
  const cache = workDirectory.slice(0, workDirectory.lastIndexOf('\\')) + '\\server\\' + bundle.manifest.id;
  const verify = verificationScript(bundle, cache);
  log('Checking Windows server ' + bundle.manifest.version + '…');
  const result = await wdb.run(['shell', '--script', verify + "@{compatible=(Test-Server $cache)}|ConvertTo-Json -Compress"]);
  checkOpen();
  if (JSON.parse(shellResult(result)).compatible === true) { log('Reusing verified Windows server ' + bundle.manifest.id); return cache; }
  log(`Windows server missing or incompatible; pushing ${(bundle.bytes / 1048576).toFixed(1)} MiB through wdb…`);
  const remoteArchive = workDirectory + '\\server.zip';
  await wdb.run(['push', bundle.archive, remoteArchive]); checkOpen();
  log('Verifying and deploying Windows server…');
  const stage = workDirectory + '\\unpack';
  const script = verify + `
$ErrorActionPreference='Stop';
if((Get-Sha ${psQuote(remoteArchive)}) -ne ${psQuote(bundle.manifest.sha256)}) { throw 'SERVER_ARCHIVE_CHECKSUM_MISMATCH' };
Add-Type -AssemblyName System.IO.Compression.FileSystem;
$zip=[IO.Compression.ZipFile]::OpenRead(${psQuote(remoteArchive)});
try { foreach($entry in $zip.Entries) { if($expected.path -cnotcontains $entry.FullName) { throw 'SERVER_ARCHIVE_UNEXPECTED_ENTRY' } } } finally { $zip.Dispose() };
[IO.Compression.ZipFile]::ExtractToDirectory(${psQuote(remoteArchive)},${psQuote(stage)});
[IO.File]::WriteAllText(${psQuote(stage + '\\.wdb-scrcpy-server')},${psQuote(bundle.manifest.id)});
if(-not (Test-Server ${psQuote(stage)})) { throw 'SERVER_FILE_CHECKSUM_MISMATCH' };
New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($cache)) -Force | Out-Null;
if(-not (Test-Server $cache)) {
  if(Test-Path -LiteralPath $cache) {
    if(-not [IO.File]::Exists((Join-Path $cache '.wdb-scrcpy-server')) -or [IO.File]::ReadAllText((Join-Path $cache '.wdb-scrcpy-server')) -ne ${psQuote(bundle.manifest.id)}) { throw 'SERVER_CACHE_NOT_OWNED' };
    Move-Item -LiteralPath $cache -Destination ${psQuote(workDirectory + '\\previous-cache')} -ErrorAction Stop;
  };
  Move-Item -LiteralPath ${psQuote(stage)} -Destination $cache -ErrorAction Stop;
};
if(-not (Test-Server $cache)) { throw 'SERVER_DEPLOYMENT_FAILED' }; Write-Output 'WDB_SCRCPY_DEPLOYED';`;
  const deployed = await wdb.run(['shell', '--script', script, '--timeout', '60000']); checkOpen();
  if (!shellResult(deployed).includes('WDB_SCRCPY_DEPLOYED')) throw new Error('Windows server deployment was not confirmed');
  log('Windows server deployed and verified: ' + bundle.manifest.id);
  return cache;
}
module.exports = { loadServerBundle, deployServer };
