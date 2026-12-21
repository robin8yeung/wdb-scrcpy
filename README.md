<p align="center"><img src="assets/icons/app.png" width="88" height="88" alt="wdb-scrcpy 应用图标" /></p>
<h1 align="center">wdb-scrcpy</h1>
<p align="center"><strong>用 wdb 连接 Windows，用独立原生窗口控制桌面。</strong></p>
<p align="center">
  <a href="https://github.com/robin8yeung/wdb-scrcpy/releases"><img src="https://img.shields.io/github/v/release/robin8yeung/wdb-scrcpy?include_prereleases" alt="预览版" /></a>
  <a href="https://github.com/robin8yeung/wdb-scrcpy/actions/workflows/release.yml"><img src="https://github.com/robin8yeung/wdb-scrcpy/actions/workflows/release.yml/badge.svg" alt="构建与安装自检" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/code-MIT-green" alt="MIT" /></a>
</p>
<p align="center"><a href="#quick-start">快速开始</a> · <a href="#features">核心能力</a> · <a href="#how-it-works">工作原理</a> · <a href="#commands">常用操作</a> · <a href="#development">开发</a></p>

## 一、项目介绍

参考 scrcpy 的操作方式：**运行 CLI，打开 SDL/FFmpeg 原生窗口**。客户端面向 macOS 和 Windows，被控端是 Windows 10 2004+ / Windows 11；使用 [robin8yeung/wdb fork](https://github.com/robin8yeung/wdb) 的配对、TLS 和转发能力。

![CLI 启动独立原生窗口的流程示意](docs/assets/overview.svg)

> **Developer preview**：当前提供 H.264 画面、鼠标/键盘及文本粘贴。尚未对齐 scrcpy 全功能与性能；音频、录制、双向剪贴板、虚拟显示器等仍在开发。详见[功能对照](docs/PARITY.md)。

<a id="quick-start"></a>
## 二、快速开始

### 1. 一行安装客户端

> **[v0.1.6 开发预览](https://github.com/robin8yeung/wdb-scrcpy/releases/tag/v0.1.6)** 控制模式默认启用经 Windows UAC 授权的独立管理员输入辅助进程，可操作高权限应用和安装向导。被控端需要 Windows 10 2004 或更高版本，无需额外安装输入驱动。

发行包自带 **Node、原生窗口和动态库**，无需 npm、Homebrew、Visual Studio 或本地编译。安装到当前用户目录；发行包内置固定版本的 wdb fork 客户端，不依赖相邻源码目录；已有 `wdb` 命令保留，缺失时提供随包入口。普通用户无需单独安装 Node/npm。

**macOS 14+ · Apple Silicon / Intel**

```sh
curl -fsSL https://raw.githubusercontent.com/robin8yeung/wdb-scrcpy/main/install.sh | bash
```

**Windows 10/11 · x64 · PowerShell 5.1+**

```powershell
irm https://raw.githubusercontent.com/robin8yeung/wdb-scrcpy/main/install.ps1 | iex
```

已有 v0.1.1 或更早版本，首次升级请重新执行上方对应系统的一行安装命令。之后 CLI 启动时自动检查公开发行版并高亮提示新版本及升级命令：

```sh
wdb-scrcpy upgrade
```

安装后新开终端。脚本检查 SHA-256，并执行离线原生解码自检；也可从 [Releases](https://github.com/robin8yeung/wdb-scrcpy/releases) 手动下载。[安装路径、离线安装与更新](docs/INSTALL.md)

### 2. 准备 WDB 连接

被控电脑安装 [wdb fork 的 Windows 服务端](https://github.com/robin8yeung/wdb/releases/tag/v0.1.2-network.1)，保持桌面已登录且解锁。无需预装 wdb-scrcpy 或 FFmpeg。连接与设备管理使用 `wdb`。

本项目以 `robin8yeung/wdb` fork 为安装和验证基准。发行包内置客户端固定到该 fork 的 `5689e10` 快照，保留其 MIT 许可和来源记录。服务端网络修复已发布为 **v0.1.2-network.1 开发预览**：安装时自动配置私有网段跨子网规则，无需手动修改 Windows 防火墙；保留 TLS、配对与 Windows 端同意。已完成同设备升级、全新安装和 Mac 跨子网直连实测。

**独立安装 wdb 客户端（macOS / Windows，可选）**

仅在本地客户端环境缺失，或需要独立管理连接时使用；需 Node.js ≥22、npm：

```sh
npm install --global https://github.com/robin8yeung/wdb/releases/download/v0.1.2-network.1/windows-debug-bridge-0.1.2.tgz
```

**Windows 被控端安装**

从上述 fork Release 取得 `with-node-no-ffmpeg-Development` 安装器和 `SHA256SUMS.txt`，正常确认 UAC。可执行的 PowerShell 下载、校验与启动命令见[安装说明](docs/INSTALL.md#wdb-fork)。版本发布状态以仓库实际产物为准。

### 3. 连接并打开窗口

```sh
wdb connect <Windows-IP>:18766
wdb-scrcpy
```

首次 wdb 连接在 Windows 弹窗中同意。已有唯一连接时，直接运行 **`wdb-scrcpy`**。CLI 检查远端版本与文件校验值；缺失或不兼容时，打印推送、校验和部署日志，随后打开可控制的原生窗口。兼容版本自动复用。

控制模式默认使用 `--elevated-control`。在 Windows 本机确认 UAC 授权后打开原生窗口；需要普通权限控制时使用 `wdb-scrcpy --no-elevated-control`，仅观看时使用 `-n`。

![安装、连接与启动的三步示意](docs/assets/quick-start.svg)

<a id="features"></a>
## 三、核心能力

| 现在可用 | 当前边界 |
| --- | --- |
| CLI → 独立原生窗口 | 不使用浏览器、Electron 或 WebView |
| H.264 画面、尺寸/码率/帧率参数 | Windows Graphics Capture + GPU 缩放 + 系统编码；性能验收进行中 |
| 鼠标、键盘、Unicode 文本粘贴 | Mac→Windows 主链已验证；完整布局/IME/多屏矩阵待补 |
| 本地 Windows 光标、hover | 获焦且进入画面时切换，离开/失焦恢复本机光标；PC 现场光标正常移动 |
| 全屏、标题、尺寸、置顶、无边框、只读入口 | 组合选项仍需更广泛 GUI 验收 |
| 关闭/断线释放输入与进程 | 不自动重放输入，保留 Windows 权限保护 |

在 4K 源桌面输出 1080p 的 18 秒拖窗测试中，前、中、后三段从发送输入到 SDL 提交画面的延迟中位数分别为 **121、129、116ms**。测试使用 dev.3，仍有偶发抖动。[验证记录](docs/ACCEPTANCE.md)

<a id="how-it-works"></a>
### 光标交互

| 鼠标与窗口状态 | 本地显示 | Windows 输入 |
| --- | --- | --- |
| 窗口获焦，鼠标进入远程画面 | 本地绘制 Windows 箭头/手型/文本等光标 | 持续转发移动，保留 hover |
| 移到画面外、黑边或窗口失焦 | 恢复 Mac / 本机默认光标 | 不发送普通悬停移动；失焦释放已按输入 |
| `--no-control` 观看模式 | 本机默认光标；视频保留 PC 现场光标 | 不注入控制 |

光标位置由本机鼠标决定，不等待视频回传；Windows 仅反馈图像、可见性和热点。PC 实体屏幕仍显示正常移动的系统光标。拖拽在捕获期间继续转发，结束或失焦后释放。

## 四、工作原理

![本机原生窗口、wdb fork 与 Windows 普通用户桌面端](docs/assets/architecture.svg)

客户端随包携带版本固定的 Windows 桌面端与编码运行时，通过 wdb 公开命令按需部署。会话以普通登录用户运行，仅监听 loopback；结束后回收会话目录和进程，保留已校验的部署缓存。

<a id="commands"></a>
## 五、常用操作

![鼠标、文本粘贴、全屏与关闭快捷操作](docs/assets/shortcuts.svg)

```sh
wdb-scrcpy
wdb-scrcpy -m 1920 --max-fps=30 -b 8M
wdb-scrcpy -nf
wdb-scrcpy --always-on-top --window-title 'My Windows'
wdb-scrcpy -s <WDB-address-or-id>
wdb-scrcpy --help
```

已支持的参数名称、短选项和默认值以 scrcpy v5.1 为准，详见[命令对照](docs/CLI.md)。异常断线会结束窗口与会话，并在终端打印原因；不会自动重放输入。

Ctrl/Command+V 是**本机文本→Unicode 注入**，不是双向剪贴板同步；不支持图片/文件剪贴板。系统保留快捷键及不同输入法仍需验证。

<a id="development"></a>
## 六、开发与验证

```sh
npm ci
npm test
npm run check
npm run build:native
npm run test:native
```

开发构建需要 CMake、SDL2 和 FFmpeg 开发库；这些工具不需要安装到普通使用者的电脑。详见[开发与发行构建](docs/DEVELOPMENT.md)。

## 七、许可与致谢

项目代码：[MIT](LICENSE)。wdb fork、Node、SDL2、FFmpeg 保留各自许可，见[第三方说明](THIRD-PARTY-NOTICES.md)。本工具使用 FFmpeg 库（LGPLv2.1+），对应源码与构建方式随[发行版](https://github.com/robin8yeung/wdb-scrcpy/releases)提供。

应用图标以“一扇打开的窗，连接远方的 Windows”为主题重新生成。以上配图是流程示意，不冒充真实界面截图。
