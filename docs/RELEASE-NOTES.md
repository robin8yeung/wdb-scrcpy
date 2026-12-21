# v0.1.6 · 默认管理员输入模式

- 控制模式默认启用 `--elevated-control`，通过 Windows UAC 正常授权后使用独立管理员输入进程。可操作管理员应用及高权限安装向导，视频采集、编码和网络会话仍由普通登录用户代理负责。
- `--no-elevated-control` 可选择普通权限控制，`--no-control` 仅观看且无需提升权限。管理员辅助进程在会话断开后释放键鼠并退出，保留 UAC、锁屏及安全桌面保护。
- 在 Windows 10 实测高权限测试窗的键盘、鼠标、拖拽、滚轮与断开释放。此前无法点击的希沃课堂助手安装向导已通过管理员输入推进至选择安装位置页面。
- 已安装 v0.1.5 的用户可直接运行 `wdb-scrcpy upgrade`。固定的 wdb fork 依赖继续使用既有发行版本。

支持 macOS 14+（Apple Silicon / Intel）、Windows 10/11 x64 客户端和 Windows 10 2004+ 被控端。详见[安装说明](https://github.com/robin8yeung/wdb-scrcpy/blob/v0.1.6/docs/INSTALL.md)和[验收记录](https://github.com/robin8yeung/wdb-scrcpy/blob/v0.1.6/docs/ACCEPTANCE.md)。音频、录制及双向剪贴板仍待实现。
