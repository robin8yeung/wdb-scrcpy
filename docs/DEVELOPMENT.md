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

## Windows 桌面端包

远端使用预编译 .NET Framework 4.8 宿主，不在用户设备上编译源码。Windows CI 在 MSYS2 UCRT64 执行：

```sh
bash scripts/build-server-deps.sh
node scripts/package-server.js
```

或运行 `Windows desktop server` workflow，取得 `windows-server` artifact，解压到 `resources/server/`，再打包客户端。该目录不提交二进制。所有客户端使用同一份 server.json/ZIP；开发 CLI 也要求该完整目录。

桌面端使用固定 FFmpeg 9.0.3 LGPL 动态构建：Desktop Duplication、Direct3D11 缩放、Quick Sync / Media Foundation。Intel VPL 2.17.0 从固定 MIT 源码构建，携带其完整许可与第三方说明；MinGW 使用 `packaging/patches/libvpl-mingw-crt.patch` 避免旧 CRT 宏覆盖现代 UCRT 函数。`packaging/patches/ffmpeg-d3d11-scale.patch` 使用单纹理池、正确的 DXGI 输入格式并移除旧驱动不支持的 VIDEO_ENCODER 纹理绑定；Quick Sync 优先直接映射 GPU NV12，CPU 回读仅用于兼容回退。原始源码、补丁和构建脚本均随发行提供。客户端 FFmpeg 7.0.2 解码 SDK 独立固定，不与服务端动态库混用。

`WDB_CONFIG`、`WDB_SCRCPY_NATIVE_BINARY` 是内部开发覆盖项；安装器离线自检入口为 `node bin/self-check.js`。公开命令只介绍远程桌面参数，定义见 CLI.md。

性能验收须先校准动态源自身刷新率；4K 全帧 GDI+ 测试动画曾只有约 20fps，不能用来证明每秒 25 个新画面。当前使用独立 GPU 动画窗口，并同时记录源端刷新、编码、解码、渲染、接收码率和二进制/源码哈希。窗口/编码器全部按会话身份清理，不关闭共享浏览器进程。
