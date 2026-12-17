# v0.1.0 — Developer preview

首次公开预览：通过官方 WDB，在 CLI 启动独立 SDL/FFmpeg 原生窗口控制 Windows。

- macOS Apple Silicon、macOS Intel、Windows x64 的便携客户端，包含 Node 和原生动态库。
- 一行安装脚本、SHA-256 校验和、内部离线运行时自检；缺失发行附件时明确报错并保留已有安装。
- 低延迟 NUT / H.264 画面、鼠标/键盘、文本粘贴、原生窗口与重新生成的开窗图标。
- 已有唯一官方 WDB 连接时运行 `wdb-scrcpy` 即可；连接管理继续使用 `wdb`。异常转发中断打印错误并退出。

被控 Windows 只需官方 WDB 服务与系统 .NET Framework 4.8。客户端自动检查、推送并校验完整桌面端和编码运行时，已校验的兼容缓存自动复用；首次 WDB 连接仍需 Windows 端同意。

这不是 scrcpy 全功能完成版。音频、录制、双向剪贴板、虚拟显示器等未实现；当前桌面复制/GPU 缩放/Quick Sync 路径在 4K 源 → 1080p、请求上限 30fps 的动态场景持续 31.44 秒：编码 **23.56fps**、解码 **23.41fps**、提交渲染 **22.36fps**。首次预览按约 22fps 交付，≥25fps 保留为后续优化目标。CI 构建和解码自检不等于全平台 GUI 端到端验收。详情见 README 与 docs/PARITY.md。

FFmpeg / SDL2 对应源码压缩包和校验值随本 Release 提供；完整第三方许可随每个客户端包分发。应用使用本项目重新生成的打开窗户图标。
