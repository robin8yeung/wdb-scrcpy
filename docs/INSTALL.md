# 安装、更新和离线使用

## 支持范围

- 客户端：macOS 14+（arm64/x64）、Windows 10/11 x64（PowerShell 5.1、系统 .NET Framework 4.8）。
- 被控端：Windows 10 2004+ / Windows 11、wdb fork Windows 服务端、解锁的普通用户桌面及系统 .NET Framework 4.8。无需另外安装桌面端或 FFmpeg。
- 客户端运行时与原生动态库包含在发行包内。Windows ARM64、Linux 暂未打包。

## 一行安装

> **v0.1.6 开发预览**。客户端支持范围与当前功能边界见 [README](../README.md) 和[验收记录](ACCEPTANCE.md)。

```sh
curl -fsSL https://raw.githubusercontent.com/robin8yeung/wdb-scrcpy/main/install.sh | bash
```

```powershell
irm https://raw.githubusercontent.com/robin8yeung/wdb-scrcpy/main/install.ps1 | iex
```

默认安装当前脚本对应的固定版本，不追随不明确的 nightly。安装先校验 Release 的 SHA256SUMS，再解压到临时目录，运行自带 Node 和原生 H.264 解码器离线自检，成功后才切换命令入口。

若提示 `release asset SHA256SUMS.txt was not found (HTTP 404)`，表示发行包尚未发布或附件不完整，已有安装会保留。这发生在脚本内部的发行包下载阶段，不是 `install.sh` 地址错误。

| 平台 | 默认位置 |
| --- | --- |
| macOS 文件 | `~/.local/share/wdb-scrcpy/versions/<version>` |
| macOS 命令 | `~/.local/bin/wdb-scrcpy` |
| Windows 文件 | `%LOCALAPPDATA%\Programs\wdb-scrcpy\versions\<version>` |
| Windows 命令 | `%LOCALAPPDATA%\Programs\wdb-scrcpy\bin\wdb-scrcpy.exe` |

会添加当前用户 PATH；新开终端生效。已有 `wdb` 命令不覆盖；缺失时用随包 Node 提供固定版本的 fork CLI 入口，无需另装 Node/npm。不会修改执行策略或安全软件。重复安装相同哈希版本可重复执行，哈希不同的同名版本不会覆盖。

## 检查更新和升级

从 v0.1.4 起，启动远控会后台检查 GitHub 公开发行版，发现平台适用的新版时打印版本号及高亮升级命令。网络超时或 GitHub 不可用时正常启动远控窗口。

```sh
wdb-scrcpy upgrade
```

升级命令使用当前安装位置，下载最新可用的公开版本，校验 SHA-256、版本和原生运行时，再切换入口。可直接重复执行。旧版 v0.1.0/v0.1.1 尚无该命令，请先用上面的一行安装命令升级一次。

## 固定版本、路径与离线安装

可设置 `WDB_SCRCPY_VERSION`、`WDB_SCRCPY_HOME`、`WDB_SCRCPY_BIN_DIR`。`WDB_SCRCPY_MODIFY_PATH=0` 禁止修改 PATH。macOS 可用 `WDB_SCRCPY_PROFILE` 指定 shell 配置文件。

离线时，把平台压缩包和同一 Release 的 `SHA256SUMS.txt` 放到一个目录，再执行已取得的安装脚本：

```sh
WDB_SCRCPY_ASSET_DIR=/path/to/release bash install.sh
```

```powershell
$env:WDB_SCRCPY_ASSET_DIR='D:\release'
Get-Content .\install.ps1 -Raw | Invoke-Expression
```

离线模式同样验证校验和与原生解码器。重新运行一行安装即为更新；安装器只切换自己的命令入口，保留旧版本目录。安装失败时当前版本保留。

<a id="wdb-fork"></a>
## wdb fork 环境

v0.1.6 发行包自带 `robin8yeung/wdb` 客户端。环境缺失时的独立客户端安装（macOS Terminal / Windows PowerShell，需 Node.js ≥22、npm）：

```sh
npm install --global https://github.com/robin8yeung/wdb/releases/download/v0.1.2-network.1/windows-debug-bridge-0.1.2.tgz
```

Windows 被控端当前公开安装器可用下列 PowerShell 命令下载、校验并正常启动 UAC；这是 fork 已公开的 v0.1.2-network.1 开发预览，包含已实测的私有网段跨子网默认策略：

```powershell
$wdbSetup = Join-Path $env:TEMP ('wdb-' + [guid]::NewGuid().ToString('N') + '.exe')
Invoke-WebRequest -UseBasicParsing 'https://github.com/robin8yeung/wdb/releases/download/v0.1.2-network.1/wdb-server-0.1.2-windows-x64-with-node-no-ffmpeg-Development-setup.exe' -OutFile $wdbSetup
if ((Get-FileHash -LiteralPath $wdbSetup -Algorithm SHA256).Hash -ine 'b5945a72933f734b145f6a6ab0f17a4f70aebfc49e0dce77b22975103b1ada7d') { throw 'wdb installer checksum mismatch' }
Start-Process -FilePath $wdbSetup -Wait
```

该网络修复包已公开发布；安装器内部版本仍为 0.1.2，以 Release 名称 `v0.1.2-network.1` 和 SHA-256 区分旧安装包。默认允许 LocalSubnet 与 RFC1918 IPv4 私有网段，规则限定实际 Node 程序和服务端口，保留管理员显式来源策略。

## 首次连接

```sh
wdb connect <Windows-IP>:18766
wdb-scrcpy
```

本地用wdb fork CLI 建立连接后，wdb-scrcpy 自动检查、推送并部署随包的 Windows 桌面端。日志显示每一阶段；缓存目录为 `%LOCALAPPDATA%\wdb-scrcpy\server\<version>-<digest>`，每次复用均校验关键文件。

控制模式使用 Windows WinRT InputInjector，无需安装额外驱动；`--no-control` 仅观看。若系统无法创建输入对象，客户端会报告 `INPUT_UNAVAILABLE`。若鼠标移动后 Windows 实际光标持续静止，客户端会报告 `INPUT_STALLED` 并结束会话。检查当前交互桌面、光标限制与其他远控会话后重新连接。

v0.1.6 控制模式默认启用 `--elevated-control`，启动时在 Windows 上确认 UAC。使用 `--no-elevated-control` 选择普通权限控制，`--no-control` 启动只读模式时无需 UAC。视频采集及 WDB 会话以登录用户的普通权限运行，管理员辅助进程只在该会话内处理输入。UAC、锁屏及安全桌面遵循已有保护和访问限制。

连接授权、临时许可、证书变化均按wdb fork 处理。出现审批弹窗需要 Windows 操作者同意；证书变化不自动接受。目标锁屏/UAC/UIPI限制不通过 SYSTEM 回退绕过。

安装器的内部自检不联网、不接入桌面，只验证随包运行时、wdb fork 模块和 H.264 原生解码。它通过不能证明目标网络或所有 GUI 功能可用。

当前包为未公证/未使用发行证书签名的开发预览，企业安全策略可能限制执行；安装脚本不会自动移除系统保护或跳过系统授权。

本工具使用 FFmpeg 库（LGPLv2.1+），对应源码、许可及构建方式与[发行版](https://github.com/robin8yeung/wdb-scrcpy/releases)一同提供。
