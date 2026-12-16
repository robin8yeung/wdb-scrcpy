# v0.1.0 — Developer preview

首次公开预览：通过官方 WDB，在 CLI 启动独立 SDL/FFmpeg 原生窗口控制 Windows。

- macOS Apple Silicon、macOS Intel、Windows x64 的便携客户端，包含 Node 和原生动态库。
- 一行安装脚本、SHA-256 校验和、离线 `--doctor` 自检。
- H.264 画面、鼠标/键盘、文本粘贴、原生窗口与应用图标。

被控 Windows 需先安装官方 WDB 服务与 FFmpeg；首次连接仍需 Windows 端同意。

这不是 scrcpy 全功能完成版。音频、录制、双向剪贴板、虚拟显示器等未实现；实测 GDI/软件编码路径在一台 4K 源测试机上仅约 8–9fps。CI 构建和解码自检不等于全平台 GUI 端到端验收。详情见 README 与 docs/PARITY.md。

FFmpeg / SDL2 对应源码压缩包和校验值随本 Release 提供；完整第三方许可随每个客户端包分发。图标署名：[Icons8](https://icons8.com)。
