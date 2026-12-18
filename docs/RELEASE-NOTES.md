# v0.1.4 · 版本升级与输入故障检测

- 启动远控时后台检查公开发行版，通过公开版本和校验清单避免共享网络出口的 GitHub API 配额限制；有新版时高亮版本号与 `wdb-scrcpy upgrade`。
- `wdb-scrcpy upgrade` 下载平台对应的发行包，复用 SHA-256 校验和原生解码自检，保留旧版本目录。旧版用户需先重新执行一行安装命令。
- Windows 输入持续无响应时检测实际物理坐标，报告 `INPUT_STALLED` 并关闭会话。输入可能受到其他远控软件、光标限制或桌面权限影响；正常结束占用输入的会话后重连。此版本不改变第三方软件的输入策略。
- 保留 v0.1.1 的 Windows 本地光标和持续拖窗优化，以及固定的 wdb fork 依赖。

支持 macOS 14+（Apple Silicon / Intel）、Windows 10/11 x64 客户端和 Windows 10 2004+ 被控端。详见[安装说明](https://github.com/robin8yeung/wdb-scrcpy/blob/v0.1.4/docs/INSTALL.md)和[验收记录](https://github.com/robin8yeung/wdb-scrcpy/blob/v0.1.4/docs/ACCEPTANCE.md)。音频、录制及双向剪贴板仍待实现。
