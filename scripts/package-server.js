'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { bundleWindows, hash } = require('./package-client');
const root = path.resolve(__dirname, '..'), version = require('../package.json').version;
if (process.platform !== 'win32') throw new Error('Build the Windows server on Windows');
const output = path.join(root, 'resources/server');
const stage = path.join(root, '.runtime/server-stage');
const sdk = path.join(root, '.runtime/server-deps/dest/wdb-scrcpy-server-sdk');
fs.rmSync(stage, { recursive: true, force: true }); fs.mkdirSync(stage, { recursive: true }); fs.mkdirSync(output, { recursive: true });
function run(exe, args) {
  const r = spawnSync(exe, args, { encoding: 'utf8' });
  if (r.status !== 0) {
    const diagnostic = r.stdout + r.stderr + (r.error?.message || '');
    const errors = diagnostic.split(/\r?\n/).filter(line => /(?:fatal error|error C\d+|error LNK\d+|CMake Error)/.test(line)).slice(0, 16);
    throw new Error(errors.join('\n') + '\n' + diagnostic.slice(-2000));
  }
  return r.stdout;
}
const compiler = path.join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
const winMetadata = path.join(process.env.SystemRoot, 'System32/WinMetadata');
let winrtReferences = ['Windows.UI.winmd', 'Windows.Foundation.winmd'].map(name => path.join(winMetadata, name));
if (!winrtReferences.every(file => fs.existsSync(file))) {
  // Windows build hosts also have the SDK's combined WinRT metadata, even
  // when an installed server OS omits the desktop-specific metadata files.
  const union = path.join(process.env['ProgramFiles(x86)'], 'Windows Kits/10/UnionMetadata');
  const metadata = fs.readdirSync(union).filter(name => /^10\.0\.\d+\.\d+$/.test(name))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    .map(name => path.join(union, name, 'Windows.winmd')).find(file => fs.existsSync(file));
  if (!metadata) throw new Error('Windows SDK WinRT metadata is missing');
  winrtReferences = [metadata];
}
run(compiler, ['/nologo', '/optimize+', '/platform:x64', '/target:exe', '/r:System.Windows.Forms.dll', '/r:System.Drawing.dll', '/r:System.Web.Extensions.dll', '/r:System.Runtime.dll', '/r:System.Runtime.WindowsRuntime.dll', ...winrtReferences.map(file => '/r:' + file), '/win32icon:' + path.join(root, 'assets/icons/app.ico'), '/out:' + path.join(stage, 'WdbScrcpyAgent.exe'), ...['DesktopAgent.cs', 'AgentHost.cs', 'CursorMonitor.cs', 'PointerProgress.cs', 'WinRtInput.cs', 'ElevatedInput.cs'].map(name => path.join(root, 'agent', name))]);
const pointerTest = path.join(root, '.runtime/pointer-progress-test.exe');
run(compiler, ['/nologo', '/target:exe', '/r:System.Drawing.dll', '/out:' + pointerTest, path.join(root, 'agent/PointerProgress.cs'), path.join(root, 'tests/PointerProgressTest.cs')]);
run(pointerTest, []);
fs.copyFileSync(path.join(sdk, 'bin/ffmpeg.exe'), path.join(stage, 'ffmpeg.exe'));
bundleWindows(path.join(stage, 'ffmpeg.exe'), sdk, stage);
// MSVC supplies C++/WinRT from the Windows SDK; no SDK or compiler is needed
// on the target. The FFmpeg DLLs below remain the pinned LGPL build.
const encoderBuild = path.join(root, '.runtime/encoder-build');
run('cmake', ['-S', path.join(root, 'native-server'), '-B', encoderBuild, '-G', 'Visual Studio 17 2022', '-A', 'x64', '-DFFMPEG_SDK=' + sdk]);
run('cmake', ['--build', encoderBuild, '--config', 'Release', '--parallel', '4']);
fs.copyFileSync(path.join(encoderBuild, 'Release/wdb-scrcpy-encoder.exe'), path.join(stage, 'wdb-scrcpy-encoder.exe'));
const pins = require('../packaging/dependencies.json');
const ff = run(path.join(stage, 'ffmpeg.exe'), ['-hide_banner', '-version']);
if (!ff.includes('ffmpeg version ' + pins.serverFfmpeg.version) || ff.includes('--enable-gpl') || ff.includes('--enable-nonfree')) throw new Error('Unexpected server FFmpeg build');
fs.copyFileSync(path.join(root, '.runtime/server-deps/ffmpeg-' + pins.serverFfmpeg.version + '/COPYING.LGPLv2.1'), path.join(stage, 'FFmpeg-LGPL-2.1.txt'));
fs.copyFileSync(path.join(root, '.runtime/server-deps/libvpl-' + pins.libvpl.version + '/LICENSE'), path.join(stage, 'Intel-VPL-LICENSE.txt'));
fs.copyFileSync(path.join(root, '.runtime/server-deps/libvpl-' + pins.libvpl.version + '/third-party-programs.txt'), path.join(stage, 'Intel-VPL-third-party-programs.txt'));
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(stage, 'LICENSE'));
const inputNames = ['agent/DesktopAgent.cs', 'agent/AgentHost.cs', 'agent/CursorMonitor.cs', 'agent/PointerProgress.cs', 'agent/WinRtInput.cs', 'agent/ElevatedInput.cs', 'native-server/main.cpp', 'native-server/CMakeLists.txt', 'scripts/build-server-deps.sh', 'scripts/package-server.js', 'packaging/dependencies.json', ...fs.readdirSync(path.join(root, 'packaging/patches')).sort().map(name => 'packaging/patches/' + name)];
const source = { commit: run('git', ['rev-parse', 'HEAD']).trim(), inputs: Object.fromEntries(inputNames.map(name => [name, hash(path.join(root, name))])) };
fs.writeFileSync(path.join(stage, 'BUILD-INFO.json'), JSON.stringify({ version, source, ffmpeg: pins.serverFfmpeg.version, vpl: pins.libvpl.version }, null, 2));
const files = fs.readdirSync(stage).sort().map(name => ({ path: name, sha256: hash(path.join(stage, name)) }));
const archive = 'wdb-scrcpy-server-' + version + '-win32-x64.zip';
const destination = path.join(output, archive); fs.rmSync(destination, { force: true });
const quote = value => "'" + value.replaceAll("'", "''") + "'";
run('powershell.exe', ['-NoProfile', '-Command', `Compress-Archive -Path ${quote(stage + '/*')} -DestinationPath ${quote(destination)}`]);
const sha256 = hash(destination);
fs.writeFileSync(path.join(output, 'server.json'), JSON.stringify({ schema: 1, version, archive, sha256, id: version + '-' + sha256.slice(0, 16), source, files }, null, 2));
fs.copyFileSync(path.join(root, '.runtime/release-cache', pins.serverFfmpeg.file), path.join(output, pins.serverFfmpeg.file));
fs.copyFileSync(path.join(root, '.runtime/release-cache', pins.libvpl.file), path.join(output, pins.libvpl.file));
fs.copyFileSync(path.join(root, 'packaging/patches/ffmpeg-d3d11-scale.patch'), path.join(output, 'ffmpeg-d3d11-scale.patch'));
console.log(JSON.stringify({ archive, sha256, files: files.length }));

fs.copyFileSync(path.join(root, 'packaging/patches/libvpl-mingw-crt.patch'), path.join(output, 'libvpl-mingw-crt.patch'));

fs.copyFileSync(path.join(root, 'packaging/patches/ffmpeg-ddagrab-single-copy.patch'), path.join(output, 'ffmpeg-ddagrab-single-copy.patch'));

fs.copyFileSync(path.join(root, 'packaging/patches/ffmpeg-d3d11-render-target-pool.patch'), path.join(output, 'ffmpeg-d3d11-render-target-pool.patch'));
