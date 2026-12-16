# 开发与发行

## 日常开发

需要 Node >=22、C 编译器、CMake >=3.20、同架构的 SDL2 与 FFmpeg 开发库。

```sh
npm ci
npm test
npm run check
npm run build:native
npm run test:native
```

`CMAKE_BINARY` 选择 CMake，`SDL2_DIR` / `FFMPEG_ROOT` / `CMAKE_TOOLCHAIN_FILE` 可指定开发 SDK。开发查看器输出到 `.runtime/native`。不要将不同架构的 SDL/FFmpeg 混用。

## 发行 SDK

发行使用 `packaging/dependencies.json` 固定 Node、SDL2、FFmpeg 的版本与 SHA-256。SDL/FFmpeg 从未修改的官方源码构建为动态库；FFmpeg 最小启用 H.264、MOV 和 swscale，不启用 GPL/nonfree 组件。

macOS 使用 CMake >=3.24、make、pkg-config、Python；Windows CI 使用 MSYS2 UCRT64 的 GCC、CMake、Ninja、pkgconf、make、Perl、Python，SDK 本身不交给安装者编译。

```sh
bash scripts/build-release-deps.sh
export WDB_SCRCPY_SDK="$PWD/.runtime/release-deps/$(node -p process.arch)/dest/wdb-scrcpy-sdk"
npm run build:native
npm run test:native
npm run package:client
node scripts/write-checksums.js
node scripts/smoke-install.js
```

`WDB_SCRCPY_ARCH=x64` 可选择对应构建架构。Windows/MSYS2 将 WDB_SCRCPY_SDK 转为 Windows 绝对路径，见 `.github/workflows/release.yml`。

打包白名单仅包含客户端 JS、独立 Windows 桌面端、官方 npm 依赖、Node、原生查看器、许可证与离线解码夹具。不带配对凭据、内部设备清单、开发 SDK、日志或测试截图。Mac dylib 引用重写为包内相对路径，Windows DLL 依赖递归收集；随后在不依赖开发 PATH 的环境自检。

## GitHub Release

主分支 push/PR 构建三平台并上传 Actions artifacts。匹配 package.json 的 `v<version>` tag 在全部构建及安装自检通过后发布 Developer preview Release；不发布失败或缺平台的包。Release 同时包含第三方原始源码归档、精确构建脚本与 SHA256SUMS。

发布新版本时同步 package.json、install.sh、install.ps1 的默认版本及 Release notes，使用新 tag，不覆盖已发布的同版本二进制。二进制的 BUILD-INFO.json 绑定实际源提交；不把后续 README 提交当成旧包的源码提交。
