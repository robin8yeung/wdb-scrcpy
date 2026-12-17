# 原生客户端架构

## 已落实的边界

```text
wdb-scrcpy CLI（Node）
    ├─ 官方 @tsingwill/wdb@0.1.2 公开 CLI
    │    配对 / TLS / 普通用户 shell / push / task / forward
    │      ↓ 官方 Windows WDB（不修改）
    │    独立普通用户桌面端（C# / .NET Framework）
    │      ├─ FFmpeg Desktop Duplication → GPU 缩放 → Quick Sync / Media Foundation → H.264 NUT
    │      └─ Windows SendInput / Unicode / 物理坐标
    │
    └─ 标准管道 ↔ SDL / FFmpeg 原生窗口
         视频：libavformat → libavcodec → SDL YUV texture
         输入：SDL 事件 → 有界 JSON → 桌面端
```

CLI 启动独立原生窗口，不启动浏览器或本机 Web 服务。窗口渲染、缩放、全屏、键鼠事件均在 SDL 内处理，没有 HTML、Electron 或 WebView。

之前的浏览器路径只证明了wdb fork 与独立桌面端的传输可行，偏离了 scrcpy 的交互要求；用户指出后已停止并删除该路径。项目 AGENTS.md、启动入口和自动检查共同约束“CLI → 原生窗口”，避免再次将传输原型当作客户端完成。

## 进程与资源

CLI 通过父管道租约监督wdb fork forward 子进程；父进程异常死亡时，EOF 触发回收。CLI 持有wdb fork 进程、forward、桌面 TCP、原生子进程和媒体管道。原生窗口关闭时发送 release/stop，CLI 停止输入并关闭本次桌面端、编码器、转发及临时目录；Ctrl+C 同样回收。没有输入自动重放。原生端解码线程只保留最新待显示帧；压缩媒体写入队列上限 4 MiB，控制队列上限 64 KiB，超限明确断开，不丢任意压缩字节后继续解码。

桌面端通过普通用户 shell 启动，不使用 SYSTEM。wdb fork 负责外部认证/TLS，独立桌面端仅监听 loopback，另验证每会话随机令牌。编码进程归属 kill-on-close Job。源显示器采用 Per-monitor V2 线程上下文读取原生物理矩形，以 SetPhysicalCursorPos 映射输入，防止高 DPI 虚拟化导致画面与点击错位。混合 DPI 多屏、布局变化和安全桌面仍需专门验收。

## 桌面协议 v1

4 字节大端长度（含类型字节）+ 1 字节类型 + payload。1=hello JSON，2=低延迟 NUT 视频字节，3=控制 JSON，4=错误 JSON，5=服务端帧统计 JSON；payload 最大 1 MiB。视频块保持封装字节顺序（当前 NUT，兼容旧 MP4），不假设 TCP 分块是视频帧。客户端首帧控制验证单次令牌和版本；服务端报告图像尺寸、物理源矩形、codec 和能力。

控制包括 0..1 归一化 pointer、button、SDL scancode 映射到稳定命名的 key、UTF-16 Unicode text、release、ping 和 stop。无任意命令执行消息。Mac Command 组合键映射为 Ctrl，单独 Command 对应 Windows 键；粘贴先释放远端修饰键再注入本机剪贴板文本，延迟 Command 处理以避免误开 Windows 开始菜单。该状态机有独立原生回归；真实中文落点通过 Windows 侧对 PID 已验证的测试记事本控件执行只读 WM_GETTEXT 精确确认。

## 图标

应用使用重新生成的蓝色开窗图形。PNG 母版保留透明度，导出 ICO / ICNS / 128px RGBA；Windows 安装器与窗口、macOS App bundle、SDL 窗口、README 均使用同一母版。

## 后续依赖顺序

1. 原生主链加固：输入布局/IME、多屏/高 DPI/失焦释放、断网及窗口清理完整矩阵，Windows 客户端构建和实机验证。
2. 性能：DXGI/D3D11 采集、硬编、时间戳与输入到上屏计量；当前已经使用桌面复制及硬编，完整链路仍未达到 ≥25fps 门槛。
3. 音频、录制、双向剪贴板与文件拖放。
4. 编解码/变换、原生窗口完整选项、控制/音频/录制独立模式。
5. 虚拟显示器、HID/手柄、触摸、摄像头/虚拟摄像头和平台特有行为映射，涉及驱动的能力独立授权与验收。
6. 完整选项级审计、预编译包、离线依赖、许可、哈希及签名。

相邻 WDB 的未提交 screen 实现仍保留，只作参考；本产品没有引入其修改的流协议或未验证 COM 编码实现。

## 远端部署

每个平台发行包包含同一份预编译 Windows 桌面端（EXE、编码器和 LGPL 动态库）。使用本地版本清单验证归档 SHA-256，并通过 WDB shell 校验远端关键文件。缺失时以 push 上传、解压到会话私有目录，验证后原子移动到带内容哈希的缓存目录；兼容缓存可复用。每个会话的 token、配置和就绪文件置于独立 GUID 目录，结束后删除。

## 静态画面与首帧

视频使用 NUT 的完整逐帧包边界，关闭封装层等待后续帧的行为。原生端报告首个真实解码帧，CLI 才打印 Connected。回归把单个视频包截至有效负载末尾，既不发送第二帧也不关闭 stdin，确认首帧已解码；MP4 夹具继续验证兼容路径。

wdb fork 短任务和转发都由父管道租约监督。CLI 被强制终止时 EOF 回收对应命令；不会自动重连或重放输入。实际转发子进程故障注入已验证 CLI 错误退出和进程回收，见 ACCEPTANCE.md。

## 开发版光标通道

私有桌面协议类型 6 传输光标可见性、RGBA 图像和热点，不传回位置。头为 1 字节可见标志及四个大端 uint16（宽、高、热点 X/Y），后接 RGBA；图像最多 256×256，隐藏包仅 9 字节。Node 和原生端分别检查长度/尺寸/热点。原生输入以同样帧格式交错视频与光标，AVIO 回调过滤光标包，保持视频字节不变。

Windows 使用当前普通用户桌面的 WinEvent 光标变化通知，无全局光标替换，也不做网络定时轮询。客户端仅在窗口获焦且指针位于视频区域时使用缓存的本地 Windows 光标；离开/失焦恢复本机默认值。断开后移除事件钩子、关闭线程、释放 GDI/SDL 资源。标准反色单色光标使用对比描边近似；动画、自定义大光标及混合 DPI 的完整矩阵仍待补。
