'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const output = path.join(root, '.runtime/native');
const targetArch = process.env.WDB_SCRCPY_ARCH || process.arch;
const buildDirectory = path.resolve(process.env.WDB_SCRCPY_BUILD_DIR || path.join(root, '.runtime', process.env.WDB_SCRCPY_SDK ? 'native-release-build-' + targetArch : 'native-build'));
if (!['arm64', 'x64'].includes(targetArch)) throw new Error('Supported native architectures: arm64, x64');
const cmakeCandidates = [process.env.CMAKE_BINARY || 'cmake'];
if (!process.env.CMAKE_BINARY && process.platform === 'darwin') {
  const sdk = path.join(os.homedir(), 'Library/Android/sdk/cmake');
  if (fs.existsSync(sdk)) for (const version of fs.readdirSync(sdk).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))) cmakeCandidates.push(path.join(sdk, version, 'bin/cmake'));
}
const cmake = cmakeCandidates.find(file => {
  const probe = spawnSync(file, ['--version'], { encoding: 'utf8' });
  const match = /cmake version (\d+)\.(\d+)/.exec(probe.stdout || '');
  return probe.status === 0 && match && (Number(match[1]) > 3 || Number(match[1]) === 3 && Number(match[2]) >= 20);
});
if (!cmake) throw new Error('CMake >=3.20 is required. Set CMAKE_BINARY to a supported installation.');
const environment = { ...process.env };
const pkgPaths = [...(process.env.WDB_SCRCPY_SDK ? [path.join(process.env.WDB_SCRCPY_SDK, 'lib/pkgconfig')] : []), path.join(root, '.runtime/native-deps/ffmpeg/lib/pkgconfig')];
if (process.platform === 'darwin') pkgPaths.push('/opt/homebrew/opt/sdl2/lib/pkgconfig', '/opt/homebrew/opt/ffmpeg/lib/pkgconfig');
if (environment.PKG_CONFIG_PATH) pkgPaths.push(environment.PKG_CONFIG_PATH);
environment.PKG_CONFIG_PATH = pkgPaths.join(path.delimiter);
const args = ['-S', path.join(root, 'native-client'), '-B', buildDirectory, '-DCMAKE_BUILD_TYPE=Release', `-DCMAKE_RUNTIME_OUTPUT_DIRECTORY=${output}`, `-DCMAKE_RUNTIME_OUTPUT_DIRECTORY_RELEASE=${output}`];
if (process.platform === 'darwin') {
  const sdkRoot = spawnSync('xcrun', ['--show-sdk-path'], { encoding: 'utf8' });
  if (sdkRoot.status !== 0) throw new Error('Xcode SDK is unavailable');
  args.push(`-DCMAKE_OSX_SYSROOT=${sdkRoot.stdout.trim()}`);
}
if (process.platform === 'darwin') args.push(`-DCMAKE_OSX_ARCHITECTURES=${targetArch === 'arm64' ? 'arm64' : 'x86_64'}`, '-DCMAKE_OSX_DEPLOYMENT_TARGET=14.0');
if (process.env.WDB_SCRCPY_SDK) args.push('-UAV_*', '-U__pkg_config_checked_AV', '-Upkgcfg_lib_AV_*', `-DCMAKE_PREFIX_PATH=${process.env.WDB_SCRCPY_SDK}`, `-DSDL2_DIR=${path.join(process.env.WDB_SCRCPY_SDK, 'lib/cmake/SDL2')}`);
if (process.env.CMAKE_GENERATOR) args.push('-G', process.env.CMAKE_GENERATOR);
if (environment.CMAKE_TOOLCHAIN_FILE) args.push(`-DCMAKE_TOOLCHAIN_FILE=${environment.CMAKE_TOOLCHAIN_FILE}`);
if (environment.FFMPEG_ROOT) args.push(`-DFFMPEG_ROOT=${environment.FFMPEG_ROOT}`);
if (environment.SDL2_DIR) args.push(`-DSDL2_DIR=${environment.SDL2_DIR}`);
for (const command of [args, ['--build', buildDirectory, '--config', 'Release', '--parallel', '6']]) {
  const result = spawnSync(cmake, command, { env: environment, stdio: 'inherit' });
  if (result.status !== 0) { console.error(result.error?.message || 'Native build failed. Install SDL2 and FFmpeg development libraries; see README.md.'); process.exit(result.status || 1); }
}
const binary = process.platform === 'darwin' ? path.join(output, 'wdb-scrcpy-viewer.app/Contents/MacOS/wdb-scrcpy-viewer') : path.join(output, 'wdb-scrcpy-viewer' + (process.platform === 'win32' ? '.exe' : ''));
if (!fs.existsSync(binary)) throw new Error('Native build produced no viewer executable');
if (process.platform === 'win32' && process.env.WDB_SCRCPY_SDK) {
  const dlls = path.join(process.env.WDB_SCRCPY_SDK, 'bin');
  for (const file of fs.readdirSync(dlls).filter(file => file.toLowerCase().endsWith('.dll'))) fs.copyFileSync(path.join(dlls, file), path.join(output, file));
}
console.log('Built native client: ' + binary);
