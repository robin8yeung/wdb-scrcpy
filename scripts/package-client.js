'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const pins = require('../packaging/dependencies.json');
function run(file, args, options = {}) {
  const result = spawnSync(file, args, { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, ...options });
  if (result.status !== 0) throw new Error(`${path.basename(file)} failed: ${(result.stderr || result.error?.message || '').slice(-2000)}`);
  return result.stdout || '';
}
function hash(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function ps(value) { return "'" + String(value).replaceAll("'", "''") + "'"; }
function copy(from, to) { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.cpSync(from, to, { recursive: true, dereference: true }); }
function download(url, target, expected) {
  if (!fs.existsSync(target)) run('curl', ['--fail', '--location', '--proto', '=https', '--tlsv1.2', '--retry', '2', '--output', target, url]);
  if (hash(target) !== expected) throw new Error('Dependency checksum mismatch: ' + path.basename(target));
}
function bundleMac(executable, sdk, frameworks) {
  fs.mkdirSync(frameworks, { recursive: true });
  const processed = new Set();
  const resolve = name => {
    const base = path.basename(name);
    for (const candidate of [path.join(sdk, 'lib', base), name]) if (path.isAbsolute(candidate) && fs.existsSync(candidate)) return fs.realpathSync(candidate);
    throw new Error('Cannot resolve release dylib: ' + name);
  };
  function rewrite(file, primary) {
    if (processed.has(file)) return;
    processed.add(file);
    const deps = run('otool', ['-L', file]).split('\n').slice(1).map(line => line.trim().split(' (')[0]).filter(Boolean);
    for (const dep of deps) {
      if (dep.startsWith('/System/Library/') || dep.startsWith('/usr/lib/')) continue;
      if (!primary && dep === deps[0]) { run('install_name_tool', ['-id', '@rpath/' + path.basename(file), file]); continue; }
      const base = path.basename(dep), destination = path.join(frameworks, base);
      if (!fs.existsSync(destination)) copy(resolve(dep), destination);
      run('install_name_tool', ['-change', dep, (primary ? '@executable_path/../Frameworks/' : '@loader_path/') + base, file]);
      rewrite(destination, false);
    }
    const commands = run('otool', ['-l', file]);
    const rpaths = [...commands.matchAll(/cmd LC_RPATH[\s\S]*?path (.+?) \(offset/g)].map(match => match[1]);
    for (const rpath of rpaths) if (path.isAbsolute(rpath)) run('install_name_tool', ['-delete_rpath', rpath, file]);
    run('codesign', ['--force', '--sign', '-', '--timestamp=none', file]);
  }
  rewrite(executable, true);
  run('codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', path.dirname(path.dirname(path.dirname(executable)))]);
}
function bundleWindows(executable, sdk, output) {
  const search = [path.join(sdk, 'bin'), path.join(sdk, 'lib'), ...process.env.PATH.split(path.delimiter)];
  const seen = new Set();
  const system = /^(api-ms-|ext-ms-|kernel32|user32|gdi32|advapi32|shell32|ole32|oleaut32|ws2_32|msvcrt|ucrtbase|ntdll|winmm|imm32|version|setupapi|cfgmgr32|hid|dinput8|dxgi|dxva2|pathcch|d3d11|d3d9|d3dcompiler_47|dxguid|opengl32|secur32|bcrypt|crypt32|shlwapi|comctl32|comdlg32|rpcrt4|psapi|powrprof|dwmapi|uxtheme|winspool|mfplat|mfuuid|avrt|msimg32|netapi32|iphlpapi|winhttp|userenv|normaliz|dbghelp)(\.|-)/i;
  function scan(file) {
    if (seen.has(file)) return; seen.add(file);
    const dependencies = [...run('objdump', ['-p', file]).matchAll(/DLL Name:\s*([^\r\n]+)/g)].map(match => match[1].trim());
    for (const name of dependencies) {
      if (system.test(name) || /^(api-ms-|ext-ms-)/i.test(name)) continue;
      const destination = path.join(output, name);
      if (!fs.existsSync(destination)) {
        const from = search.map(dir => path.join(dir, name)).find(candidate => fs.existsSync(candidate));
        if (!from) throw new Error('Missing release DLL: ' + name);
        copy(from, destination);
      }
      if (/^libwinpthread-1\.dll$/i.test(name)) {
        const license = search.flatMap(dir => ['libwinpthread', 'winpthreads'].map(component => path.resolve(dir, '../share/licenses', component, 'COPYING'))).find(file => fs.existsSync(file));
        if (!license) throw new Error('MinGW winpthreads license is missing');
        copy(license, path.join(output, 'winpthreads-LICENSE.txt'));
      }
      scan(destination);
    }
  }
  scan(executable);
}
async function main() {
  const version = require('../package.json').version, arch = process.env.WDB_SCRCPY_ARCH || process.arch;
  const platform = process.platform, key = platform + '-' + arch;
  if (!pins.node[key]) throw new Error('Unsupported release target: ' + key);
  if (!fs.existsSync(path.join(root, 'LICENSE'))) throw new Error('Choose the project license before packaging a release.');
  const sdk = process.env.WDB_SCRCPY_SDK;
  if (!sdk) throw new Error('WDB_SCRCPY_SDK must select the pinned shared-library release SDK.');
  const dist = path.join(root, 'dist'), cache = path.join(root, '.runtime/release-cache');
  fs.mkdirSync(dist, { recursive: true }); fs.mkdirSync(cache, { recursive: true });
  const stageParent = fs.mkdtempSync(path.join(root, '.runtime/release-stage-'));
  const name = `wdb-scrcpy-${version}-${key}`, stage = path.join(stageParent, name);
  fs.mkdirSync(stage);
  try {
    for (const item of ['bin', 'src', 'install.sh', 'install.ps1', 'LICENSE', 'THIRD-PARTY-NOTICES.md', 'packaging/dependencies.json', 'resources/wdb']) copy(path.join(root, item), path.join(stage, item));
    fs.rmSync(path.join(stage, 'agent/CompileCheck.csproj'), { force: true });
    fs.rmSync(path.join(stage, 'agent/obj'), { force: true, recursive: true });
    fs.rmSync(path.join(stage, 'agent/bin'), { force: true, recursive: true });
    const server = await require('../src/server-package').loadServerBundle();
    copy(path.join(root, 'resources/server/server.json'), path.join(stage, 'resources/server/server.json'));
    copy(server.archive, path.join(stage, 'resources/server', server.manifest.archive));
    copy(path.join(root, 'tests/fixtures/h264-single-frame.nut'), path.join(stage, 'resources/h264-single-frame.nut'));
    copy(path.join(root, 'tests/fixtures/h264-fragmented.mp4'), path.join(stage, 'resources/h264-fragmented.mp4'));
    if (platform === 'win32') {
      const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
      run(compiler, ['/nologo', '/optimize+', '/target:exe', '/win32icon:' + path.join(root, 'assets/icons/app.ico'), '/out:' + path.join(stage, 'resources/windows-launcher.exe'), path.join(root, 'packaging/WindowsLauncher.cs')]);
    }
    const pkg = { ...require('../package.json'), scripts: {}, private: true };
    fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify(pkg, null, 2));
    copy(path.join(root, 'package-lock.json'), path.join(stage, 'package-lock.json'));
    run(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci', '--omit=dev', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: stage, shell: process.platform === 'win32' });
    // The fork repository also contains Windows installers/media binaries. Only
    // its portable CLI source, docs and licenses belong in a desktop client.
    const fork = path.join(stage, 'node_modules/windows-debug-bridge');
    const portable = new Set(['bin','src','docs','skills','package.json','LICENSE','README.md','BUILD-INFO.json','SKILL-MANIFEST.json']);
    for (const entry of fs.readdirSync(fork)) if (!portable.has(entry)) fs.rmSync(path.join(fork, entry), { recursive: true, force: true });
    fs.rmSync(path.join(stage, 'node_modules/.bin'), { recursive: true, force: true });
    const nodePin = pins.node[key], nodeArchive = path.join(cache, nodePin.file);
    download(`https://nodejs.org/dist/v${pins.node.version}/${nodePin.file}`, nodeArchive, nodePin.sha256);
    const nodeExtract = path.join(stageParent, 'node'); fs.mkdirSync(nodeExtract);
    if (platform === 'win32') run('powershell.exe', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath ${ps(nodeArchive)} -DestinationPath ${ps(nodeExtract)}`]);
    else run('tar', ['-xzf', nodeArchive, '-C', nodeExtract]);
    const nodeRoot = path.join(nodeExtract, `node-v${pins.node.version}-${key === 'win32-x64' ? 'win-x64' : key}`);
    const runtime = path.join(stage, 'runtime', platform === 'win32' ? 'node.exe' : 'node');
    copy(path.join(nodeRoot, platform === 'win32' ? 'node.exe' : 'bin/node'), runtime);
    copy(path.join(nodeRoot, 'LICENSE'), path.join(stage, 'licenses/Node.js-LICENSE'));
    const nativeOutput = path.join(stage, 'native', key); fs.mkdirSync(nativeOutput, { recursive: true });
    let native;
    if (platform === 'darwin') {
      copy(path.join(root, '.runtime/native/wdb-scrcpy-viewer.app'), path.join(nativeOutput, 'wdb-scrcpy-viewer.app'));
      native = path.join(nativeOutput, 'wdb-scrcpy-viewer.app/Contents/MacOS/wdb-scrcpy-viewer');
      const plist=path.join(nativeOutput,'wdb-scrcpy-viewer.app/Contents/Info.plist');
      for (const key of ['CFBundleShortVersionString','CFBundleVersion']) run('/usr/libexec/PlistBuddy',['-c',`Set :${key} ${version.split('-')[0]}`,plist]);
      bundleMac(native, sdk, path.join(nativeOutput, 'wdb-scrcpy-viewer.app/Contents/Frameworks'));
    } else {
      native = path.join(nativeOutput, 'wdb-scrcpy-viewer.exe'); copy(path.join(root, '.runtime/native/wdb-scrcpy-viewer.exe'), native);
      bundleWindows(native, sdk, nativeOutput);
    }
    const info = JSON.parse(run(native, ['--build-info']));
    if (info.arch !== arch || info.ffmpeg !== pins.ffmpeg.version || info.sdl !== pins.sdl2.version || !info.ffmpegLicense.startsWith('LGPL version 2.1')) throw new Error('Release dependency/license/architecture check failed: ' + JSON.stringify(info));
    copy(path.join(root, `.runtime/release-deps/${arch}/ffmpeg-${pins.ffmpeg.version}/COPYING.LGPLv2.1`), path.join(stage, 'licenses/FFmpeg-LGPL-2.1.txt'));
    copy(path.join(root, `.runtime/release-deps/${arch}/SDL2-${pins.sdl2.version}/LICENSE.txt`), path.join(stage, 'licenses/SDL2-LICENSE.txt'));
    const cleanEnv = { ...process.env, PATH: platform === 'win32' ? `${process.env.SystemRoot}\\System32;${process.env.SystemRoot}` : '/usr/bin:/bin:/usr/sbin:/sbin', DYLD_LIBRARY_PATH: '', DYLD_FALLBACK_LIBRARY_PATH: '', LD_LIBRARY_PATH: '' };
    const smoke = JSON.parse(run(runtime, [path.join(stage, 'bin/self-check.js')], { cwd: os.tmpdir(), env: cleanEnv }));
    if (smoke.status !== 'ok' || smoke.arch !== arch) throw new Error('Relocated package smoke test failed');
    fs.writeFileSync(path.join(stage, 'BUILD-INFO.json'), JSON.stringify({ version, platform, arch, commit: run('git', ['rev-parse', 'HEAD'], { cwd: root }).trim(), sourceDirty: !!run('git', ['status', '--porcelain'], { cwd: root }).trim(), node: pins.node.version, native: info, smoke }, null, 2));
    const extension = platform === 'win32' ? '.zip' : '.tar.gz', asset = path.join(dist, name + extension);
    if (fs.existsSync(asset)) throw new Error('Release asset already exists; use a new clean build/version: ' + asset);
    if (platform === 'win32') run('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -LiteralPath ${ps(stage)} -DestinationPath ${ps(asset)}`]);
    else run('tar', ['-czf', asset, '-C', stageParent, name]);
    const digest = hash(asset); fs.writeFileSync(asset + '.sha256', `${digest}  ${path.basename(asset)}\n`);
    for (const source of [pins.ffmpeg, pins.sdl2]) copy(path.join(cache, source.file), path.join(dist, source.file));
    copy(path.join(root, 'resources/server', pins.libvpl.file), path.join(dist, pins.libvpl.file));
    copy(path.join(root, 'resources/server', pins.serverFfmpeg.file), path.join(dist, pins.serverFfmpeg.file));
    copy(path.join(root, 'packaging/patches/ffmpeg-d3d11-render-target-pool.patch'), path.join(dist, 'ffmpeg-d3d11-render-target-pool.patch'));
    copy(path.join(root, 'packaging/patches/ffmpeg-ddagrab-single-copy.patch'), path.join(dist, 'ffmpeg-ddagrab-single-copy.patch'));
    copy(path.join(root, 'packaging/patches/libvpl-mingw-crt.patch'), path.join(dist, 'libvpl-mingw-crt.patch'));
    copy(path.join(root, 'packaging/patches/ffmpeg-d3d11-scale.patch'), path.join(dist, 'ffmpeg-d3d11-scale.patch'));
    copy(server.archive, path.join(dist, server.manifest.archive));
    console.log(JSON.stringify({ asset, sha256: digest, smoke }, null, 2));
  } finally { fs.rmSync(stageParent, { recursive: true, force: true }); }
}
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
module.exports = { bundleMac, bundleWindows, hash };
