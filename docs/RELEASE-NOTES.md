# v0.1.5 · Windows WinRT 键鼠输入

- Windows 桌面代理使用 WinRT InputInjector，提供鼠标移动、点击、拖拽、滚轮、键盘及 Unicode 文本输入，无需额外安装虚拟输入驱动。
- 正常关闭会话时先释放按住的鼠标和键盘输入，等待 Windows 代理退出，再清理转发和临时目录。保留登录用户桌面的权限保护。
- 同一 Windows 10 设备实测 UU 保持连接期间的 wdb-scrcpy 键鼠、窗口拖动、滚轮和断开释放。切回 UU 的双向输入仍需人工确认，详见验收记录。
- 已安装 v0.1.4 的用户可直接运行 `wdb-scrcpy upgrade`。固定的 wdb fork 依赖继续使用既有发行版本。

支持 macOS 14+（Apple Silicon / Intel）、Windows 10/11 x64 客户端和 Windows 10 2004+ 被控端。详见[安装说明](https://github.com/robin8yeung/wdb-scrcpy/blob/v0.1.5/docs/INSTALL.md)和[验收记录](https://github.com/robin8yeung/wdb-scrcpy/blob/v0.1.5/docs/ACCEPTANCE.md)。音频、录制及双向剪贴板仍待实现。
