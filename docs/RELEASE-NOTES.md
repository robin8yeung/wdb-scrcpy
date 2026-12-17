# v0.1.1 · Windows 光标与拖窗修复

- 控制窗口获焦且鼠标进入画面时，本地显示 Windows 光标。移出或失焦后恢复本机样式。Windows Graphics Capture 排除视频中的系统指针，实体屏幕仍显示光标。
- 连续移动仅保留最新位置，点击和松开前先发送最终坐标。修复持续拖窗时输入越积越多的问题。偶发抖动仍可能出现。
- 内置 [wdb fork 客户端](https://github.com/robin8yeung/wdb/releases/tag/v0.1.2-network.1)，支持自动部署 Windows 桌面端。首次连接仍需 Windows 端同意。

支持 macOS 14+ 的 Apple Silicon 和 Intel 客户端，以及 Windows 10/11 x64 客户端。被控端需要 Windows 10 2004 或更高版本、已登录且解锁的桌面及 wdb 服务。

请按[安装说明](https://github.com/robin8yeung/wdb-scrcpy/blob/v0.1.1/docs/INSTALL.md)安装或升级。已有唯一连接时运行 `wdb-scrcpy` 即可。

本开发预览尚未提供音频、录制及双向剪贴板。详见[验证记录](https://github.com/robin8yeung/wdb-scrcpy/blob/v0.1.1/docs/ACCEPTANCE.md)。FFmpeg、SDL2 等依赖的源码和校验值随发行版提供。
