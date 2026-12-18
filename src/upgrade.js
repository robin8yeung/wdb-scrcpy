'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { version } = require('../package.json');

const releasesUrl = 'https://api.github.com/repos/robin8yeung/wdb-scrcpy/releases?per_page=30';
const channelUrl = 'https://raw.githubusercontent.com/robin8yeung/wdb-scrcpy/main/package.json';
const downloadUrl = 'https://github.com/robin8yeung/wdb-scrcpy/releases/download/v';
const root = path.resolve(__dirname, '..');
const releaseVersion = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function compareVersions(a, b) {
  const [aCore, aSuffix] = a.split('-', 2);
  const [bCore, bSuffix] = b.split('-', 2);
  const left = aCore.split('.').map(Number), right = bCore.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if (left[i] !== right[i]) return left[i] > right[i] ? 1 : -1;
  }
  return Number(!aSuffix) - Number(!bSuffix);
}

function platformAsset(platform = process.platform, arch = process.arch) {
  const target = platform === 'darwin' && ['arm64', 'x64'].includes(arch) ? 'darwin-' + arch + '.tar.gz'
    : platform === 'win32' && arch === 'x64' ? 'win32-x64.zip' : null;
  if (!target) throw new Error('Upgrade is unavailable on this platform.');
  return target;
}

function selectRelease(releases, platform = process.platform, arch = process.arch) {
  const target = platformAsset(platform, arch);
  let latest = null;
  for (const release of releases) {
    if (release.draft !== false || !releaseVersion.test(release.tag_name)) continue;
    const candidate = release.tag_name.slice(1);
    if (!candidate.split('.').every(part => Number.isSafeInteger(Number(part)))) continue;
    const assets = new Set((release.assets || []).filter(asset => asset.state === 'uploaded' && asset.size > 0).map(asset => asset.name));
    if (!assets.has('SHA256SUMS.txt') || !assets.has('wdb-scrcpy-' + candidate + '-' + target)) continue;
    if (!latest || compareVersions(candidate, latest) > 0) latest = candidate;
  }
  if (!latest) throw new Error('No complete published release for this platform.');
  return latest;
}

async function latestVersion({ timeout = 5000, signal, request = fetch } = {}) {
  const deadline = AbortSignal.timeout(timeout);
  const options = {
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    headers: { 'User-Agent': 'wdb-scrcpy/' + version }
  };
  // The main branch is switched only after the release files are published.
  // Static content and release downloads avoid GitHub's shared-IP REST quota.
  try {
    const manifest = await request(channelUrl, { ...options, redirect: 'error' });
    if (!manifest.ok) throw new Error('Version manifest unavailable.');
    const candidate = (await manifest.json()).version;
    if (typeof candidate !== 'string' || !releaseVersion.test('v' + candidate) || !candidate.split('.').every(part => Number.isSafeInteger(Number(part))))
      throw new Error('No published version in the release channel.');
    const sums = await request(downloadUrl + candidate + '/SHA256SUMS.txt', options);
    if (!sums.ok) throw new Error('Release checksum unavailable.');
    const asset = 'wdb-scrcpy-' + candidate + '-' + platformAsset();
    const matches = (await sums.text()).split(/\r?\n/).filter(line => {
      const fields = line.trim().split(/\s+/);
      return fields.length === 2 && /^[a-fA-F0-9]{64}$/.test(fields[0]) && fields[1] === asset;
    });
    if (matches.length !== 1) throw new Error('No complete published release for this platform.');
    return candidate;
  } catch (error) {
    if (options.signal.aborted) throw error;
  }
  // A draft or development commit on main must not advertise an incomplete
  // release. Only consider published attachments when the channel is invalid.
  const response = await request(releasesUrl, { ...options,
    headers: { ...options.headers, Accept: 'application/vnd.github+json' },
    redirect: 'error'
  });
  if (!response.ok) throw new Error('GitHub release check failed (HTTP ' + response.status + ').');
  return selectRelease(await response.json());
}

function upgradeNotice(current, latest, color = Boolean(process.stderr.isTTY && !process.env.NO_COLOR && process.env.TERM !== 'dumb')) {
  const command = color ? '\x1b[1;33mwdb-scrcpy upgrade\x1b[0m' : 'wdb-scrcpy upgrade';
  const next = color ? '\x1b[1;32mv' + latest + '\x1b[0m' : 'v' + latest;
  return 'Update available: v' + current + ' → ' + next + '. Run ' + command;
}

// Use the installer's managed root and original command directory, including
// custom locations. A source checkout is never treated as an installation.
function managedInstallation(payload = root) {
  const versions = path.dirname(payload);
  const home = path.dirname(versions);
  if (path.basename(versions) !== 'versions' || !fs.existsSync(path.join(payload, '.archive-sha256')) || !fs.existsSync(path.join(home, 'current'))) {
    throw new Error('Upgrade requires an installed release. For a source checkout, use the project build instructions.');
  }
  const marker = path.join(home, '.command-dir');
  if (!fs.existsSync(marker)) throw new Error('Managed command directory is missing. Re-run the one-line installer.');
  const bin = fs.readFileSync(marker, 'utf8').replace(/\r?\n$/, '');
  if (!path.isAbsolute(bin)) throw new Error('Invalid managed command directory. Re-run the one-line installer.');
  return { home, bin, current: fs.readFileSync(path.join(home, 'current'), 'utf8').trim() };
}

function installVersion(target, installation, { payload = root, assetDirectory } = {}) {
  if (!releaseVersion.test('v' + target)) throw new Error('Invalid upgrade version.');
  const env = { ...process.env, WDB_SCRCPY_VERSION: target, WDB_SCRCPY_HOME: installation.home,
    WDB_SCRCPY_BIN_DIR: installation.bin, WDB_SCRCPY_MODIFY_PATH: '0', WDB_SCRCPY_UPGRADE: '1' };
  delete env.WDB_SCRCPY_ASSET_DIR;
  delete env.WDB_SCRCPY_RELEASE_BASE_URL;
  if (assetDirectory) env.WDB_SCRCPY_ASSET_DIR = assetDirectory;
  const windows = process.platform === 'win32';
  const command = windows ? path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe') : '/bin/bash';
  // Keep the PowerShell 5.1 host independent of a parent pwsh module path.
  if (windows) for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
  const args = windows ? ['-NoProfile', '-NonInteractive', '-Command', fs.readFileSync(path.join(payload, 'install.ps1'), 'utf8')]
    : [path.join(payload, 'install.sh')];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env, stdio: 'inherit', windowsHide: true });
    child.once('error', reject);
    child.once('close', (code, signal) => code === 0 ? resolve() : reject(new Error('Upgrade installer failed (' + (signal || code) + ').')));
  });
}

async function upgrade({ check = latestVersion, install = installVersion, installation = managedInstallation() } = {}) {
  const latest = await check({ timeout: 15000 });
  const lock = path.join(installation.home, '.upgrade-lock');
  try { fs.mkdirSync(lock); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Another upgrade is in progress. If interrupted, verify that it has stopped before removing ' + lock);
    throw error;
  }
  try {
    const current = fs.readFileSync(path.join(installation.home, 'current'), 'utf8').trim();
    if (compareVersions(latest, current) <= 0) {
      console.log('wdb-scrcpy v' + current + ' is already up to date.');
      return;
    }
    console.log('Upgrading wdb-scrcpy v' + current + ' → v' + latest + '…');
    await install(latest, installation);
    if (fs.readFileSync(path.join(installation.home, 'current'), 'utf8').trim() !== latest) {
      throw new Error('Upgrade did not activate the requested version.');
    }
  } finally {
    fs.rmdirSync(lock);
  }
}

module.exports = { compareVersions, selectRelease, latestVersion, upgradeNotice, managedInstallation, installVersion, upgrade };
