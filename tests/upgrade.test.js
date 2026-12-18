'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { compareVersions, selectRelease, latestVersion, upgradeNotice, managedInstallation, upgrade } = require('../src/upgrade');

function release(version, platform = 'darwin-arm64.tar.gz') {
  return { tag_name: 'v' + version, draft: false, prerelease: true, assets: [
    { name: 'SHA256SUMS.txt', state: 'uploaded', size: 100 },
    { name: 'wdb-scrcpy-' + version + '-' + platform, state: 'uploaded', size: 1000 }
  ] };
}
test('selects the numerically newest complete release for this platform, including public previews', () => {
  const releases = [
    { ...release('9.0.0'), draft: true }, release('8.0.0-dev.2'),
    release('0.1.9'), release('0.1.10'), release('0.2.0', 'win32-x64.zip'),
    { ...release('1.0.0'), assets: [] },
    { ...release('2.0.0'), assets: [{ name: 'SHA256SUMS.txt', state: 'uploaded', size: 100 }] }
  ];
  assert.equal(selectRelease(releases, 'darwin', 'arm64'), '0.1.10');
  assert.equal(selectRelease(releases, 'win32', 'x64'), '0.2.0');
  assert.throws(() => selectRelease(releases, 'darwin', 'x64'), /No complete/);
  assert.equal(compareVersions('0.1.2', '0.1.2-dev.3'), 1);
  assert.equal(compareVersions('0.1.10', '0.1.9'), 1);
  assert.equal(compareVersions('0.1.2', '0.1.2'), 0);
});
test('upgrade notice highlights the action in a terminal and stays plain in redirected logs', () => {
  assert.match(upgradeNotice('0.1.1', '0.1.2', true), /\x1b\[1;33mwdb-scrcpy upgrade\x1b\[0m/);
  assert.equal(upgradeNotice('0.1.1', '0.1.2', false), 'Update available: v0.1.1 → v0.1.2. Run wdb-scrcpy upgrade');
});
test('published static version and checksum are sufficient when the REST API is rate limited', async () => {
  const candidate = '0.1.4';
  const target = process.platform === 'win32' ? 'win32-x64.zip' : 'darwin-' + process.arch + '.tar.gz';
  const calls = [];
  const request = async url => {
    calls.push(url);
    if (url.includes('raw.githubusercontent.com')) return { ok: true, json: async () => ({ version: candidate }) };
    if (url.endsWith('/SHA256SUMS.txt')) return { ok: true, text: async () => 'a'.repeat(64) + '  wdb-scrcpy-' + candidate + '-' + target + '\n' };
    return { ok: false, status: 403 };
  };
  if (!['darwin','win32'].includes(process.platform)) return;
  assert.equal(await latestVersion({ request }), candidate);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(url => !url.includes('api.github.com')));
});
test('upgrade respects custom install paths and refuses to downgrade or treat a checkout as an install', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wdb-upgrade-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const payload = path.join(home, 'versions', '0.1.2'), bin = path.join(home, '命令 with spaces');
  fs.mkdirSync(payload, { recursive: true });
  fs.writeFileSync(path.join(payload, '.archive-sha256'), 'hash');
  fs.writeFileSync(path.join(home, 'current'), '0.1.2');
  fs.writeFileSync(path.join(home, '.command-dir'), bin);
  const installation = managedInstallation(payload);
  assert.deepEqual(installation, { home, bin, current: '0.1.2' });
  assert.throws(() => managedInstallation(path.join(home, 'checkout')), /installed release/);
  let calls = 0;
  const install = async (target, config) => {
    calls++; assert.equal(config.bin, bin); assert.equal(target, '0.1.3');
    fs.writeFileSync(path.join(home, 'current'), target);
  };
  await upgrade({ installation, check: async () => '0.1.1', install });
  await upgrade({ installation, check: async () => '0.1.2', install });
  assert.equal(calls, 0);
  await upgrade({ installation, check: async () => '0.1.3', install });
  assert.equal(calls, 1);
});
