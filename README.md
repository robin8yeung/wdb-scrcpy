<p align="center"><img src="assets/icons/app.png" width="88" height="88" alt="wdb-scrcpy 应用图标" /></p>
<h1 align="center">wdb-scrcpy</h1>
<p align="center"><strong>用官方 WDB 连接 Windows，用独立原生窗口控制桌面。</strong></p>
<p align="center">
  <a href="https://github.com/robin8yeung/wdb-scrcpy/releases"><img src="https://img.shields.io/github/v/release/robin8yeung/wdb-scrcpy?include_prereleases" alt="预览版" /></a>
  <a href="https://github.com/robin8yeung/wdb-scrcpy/actions/workflows/release.yml"><img src="https://github.com/robin8yeung/wdb-scrcpy/actions/workflows/release.yml/badge.svg" alt="构建与安装自检" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/code-MIT-green" alt="MIT" /></a>
</p>
<p align="center"><a href="#quick-start">快速开始</a> · <a href="#features">核心能力</a> · <a href="#how-it-works">工作原理</a> · <a href="#commands">常用操作</a> · <a href="#development">开发</a></p>

## 一、项目介绍

参考 scrcpy 的操作方式：**运行 CLI，打开 SDL/FFmpeg 原生窗口**。客户端面向 macOS 和 Windows，被控端是 Windows；使用官方 WDB 的配对、TLS 和转发能力。

![CLI 启动独立原生窗口的流程示意](docs/assets/overview.svg)

> **Developer preview**：当前提供 H.264 画面、鼠标/键盘及文本粘贴。尚未对齐 scrcpy 全功能与性能；音频、录制、双向剪贴板、虚拟显示器等仍在开发。详见[功能对照](docs/PARITY.md)。

<a id="quick-start"></a>
## 二、快速开始

### 1. 一行安装客户端

发行包自带 **Node、原生窗口和动态库**，无需 npm、Homebrew、Visual Studio 或本地编译。安装到当前用户目录，不使用 sudo，不替换现有 Node/WDB。

**macOS 14+ · Apple Silicon / Intel**

```sh
curl -fsSL https://raw.githubusercontent.com/robin8yeung/wdb-scrcpy/main/install.sh | bash
```

**Windows 10/11 · x64 · PowerShell 5.1+**

```powershell
irm https://raw.githubusercontent.com/robin8yeung/wdb-scrcpy/main/install.ps1 | iex
```

安装后新开终端。脚本检查 SHA-256，并执行离线原生解码自检；也可从 [Releases](https://github.com/robin8yeung/wdb-scrcpy/releases) 手动下载。[安装路径、离线安装与更新](docs/INSTALL.md)

### 2. 准备被控 Windows

在被控电脑安装[官方 WDB 服务端](https://github.com/guoxiucai/wdb/releases/latest)的 **with-node-with-ffmpeg** 版本，保持桌面已登录且解锁。

### 3. 连接并打开窗口

```sh
wdb-scrcpy connect <Windows-IP>:18766
wdb-scrcpy --device <Windows-IP>:18766 --remote-ffmpeg 'C:\Program Files\wdb\runtime\ffmpeg.exe'
```

首次连接在 Windows 弹窗中同意。`connect` 直接委托给随包固定版本的官方 WDB CLI。

![安装、连接与启动的三步示意](docs/assets/quick-start.svg)

<a id="features"></a>
## 三、核心能力

| 现在可用 | 当前边界 |
| --- | --- |
| CLI → 独立原生窗口 | 不使用浏览器、Electron 或 WebView |
| H.264 画面、尺寸/码率/帧率参数 | GDI + 软件编码；请求帧率不等于实测帧率 |
| 鼠标、键盘、Unicode 文本粘贴 | Mac→Windows 主链已验证；完整布局/IME/多屏矩阵待补 |
| 全屏、标题、尺寸、置顶、无边框、只读入口 | 组合选项仍需更广泛 GUI 验收 |
| 关闭/断线释放输入与进程 | 不自动重放输入，保留 Windows 权限保护 |

首轮测试在一台 4K 源电脑上以 1080p 输出请求 30fps，实际仅约 **8–9fps**。CI 构建/离线解码不等于全平台 GUI 验收。[验证记录](docs/ACCEPTANCE.md)

<a id="how-it-works"></a>
## 四、工作原理

![本机原生窗口、官方 WDB 与 Windows 普通用户桌面端](docs/assets/architecture.svg)

本项目仅调用官方 WDB 公开命令；临时桌面端以普通用户运行，仅监听 loopback。不会依赖修改版 WDB 的 `screen` 协议。

<a id="commands"></a>
## 五、常用操作

![鼠标、文本粘贴、全屏与关闭快捷操作](docs/assets/shortcuts.svg)

```sh
wdb-scrcpy devices
wdb-scrcpy --device <IP> --max-size 1280 --max-fps 30
wdb-scrcpy --device <IP> --no-control --fullscreen
wdb-scrcpy --device <IP> --always-on-top --window-title 'My Windows'
wdb-scrcpy --doctor
wdb-scrcpy --help
```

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

项目代码：[MIT](LICENSE)。官方 WDB、Node、SDL2、FFmpeg 和图标分别保留自己的许可，见[第三方说明](THIRD-PARTY-NOTICES.md)。本工具使用 FFmpeg 库（LGPLv2.1+），对应源码与构建方式随[发行版](https://github.com/robin8yeung/wdb-scrcpy/releases)提供。

应用图标由 [Icons8](https://icons8.com) 提供，使用项目所有者指定的原始 PNG；图标不属于项目 MIT 代码许可。以上配图是流程示意，不冒充真实界面截图。
