# scrcpy 全功能对齐清单

参考：[scrcpy 官方首页](https://github.com/Genymobile/scrcpy)、[视频](https://github.com/Genymobile/scrcpy/blob/master/doc/video.md)、[音频](https://github.com/Genymobile/scrcpy/blob/master/doc/audio.md)、[控制](https://github.com/Genymobile/scrcpy/blob/master/doc/control.md)、[窗口](https://github.com/Genymobile/scrcpy/blob/master/doc/window.md)，2026-12-16 查询的首页标记 v5.1。上游会变化，后续以冻结的 tag/commit 和完整 `scrcpy --help` 补充选项级审计。当前清单是功能族级盘点，不能视为完整选项级审计。

状态：**原型** = 已有实现但 Windows 未验收；**待实现** = 没有可用实现；**映射待定** = 平台特有行为尚需明确 Windows 等价能力。任何一项未验收均不宣称全功能对齐。

| 功能族 | Windows 对应能力 | 状态 / 缺口 |
|---|---|---|
| 连接、设备选择、TCP/IP、隧道 | wdb fork 配对、选择设备、loopback forward | wdb fork 0.1.2 与真实 Windows 单设备配对/转发已验证；多设备矩阵待补 |
| 多设备、多实例 | 独立目录、令牌和动态本机端口 | 原型；多实例真机待验证 |
| 画面、尺寸、码率、帧率 | H.264 / 低延迟 NUT、`--max-size` / `--video-bit-rate` / `--max-fps` | 原生窗口已验证 1080p H.264；旧 GDI 约 8–9fps；v0.1.0 桌面复制/硬编链路约 22fps，首次预览按约 22fps 交付，≥25fps 待优化 |
| H.265 / AV1 / VP8 / VP9 | 多编码格式与原生解码兼容 | 待实现 |
| 编码器列举、选择、选项与尺寸对齐 | 编码器能力探测、硬编、错误降级 | 自动探测 Quick Sync / Media Foundation 与 GPU 缩放已实现并真机验证；用户列举/选择/自定义编码选项待实现；探测失败明确报错 |
| 硬件解码、渲染驱动、过滤 | d3d11va / VideoToolbox / 原生渲染 | 原生 SDL 渲染已实现；硬件解码与渲染驱动选择待实现 |
| 多显示器 | `--display-id` 按 Windows 物理显示器选择 | 原型；列举、动态切换、布局变化验收待完成 |
| 裁切、旋转、翻转、角度 | 变换、输入坐标反变换 | 待实现 |
| 视频缓存、FPS 统计、无视频/无播放 | 独立控制/录制、延迟和帧统计 | 待实现；当前只有限队列和追赶播放 |
| 音频转发、播放、音频单独模式 | WASAPI loopback / 麦克风 | 待实现 |
| 音频源、重复播放、编解码选择 | Opus/AAC/FLAC/PCM、声道/码率/缓冲 | 待实现；不模拟 Android 通话源 |
| 视音频录制、无窗口录制、时限 | 本机 MP4/MKV/音频封装、时间戳同步 | 待实现 |
| 键盘、快捷键、文本、只读 | 默认管理员 WinRT InputInjector、Unicode、`--no-control` | Mac→Windows 实际编辑、导航、Ctrl+A 已在高完整性窗口的 `--elevated-control` 开发候选验证；普通控制的键盘断开释放已在 UU 活跃时验证。IME、布局、只读完整矩阵待验收 |
| 鼠标移动、点击、拖拽、滚轮、侧键 | 默认管理员 WinRT InputInjector、物理像素坐标 | Mac→Windows 左、中、右键、拖拽区域及窗口、正负滚轮、断开释放已在高完整性窗口的 `--elevated-control` 开发候选验证；侧键、混合 DPI、负坐标矩阵待验收 |
| 相对鼠标、鼠标捕获、按键绑定 | 原始输入/Pointer Lock | 待实现 |
| SDK/UHID/AOA 键鼠模式 | WinRT 输入注入、虚拟 HID 驱动、USB HID | 映射待定；WinRT 输入注入尚未提供独立虚拟 HID 设备 |
| 手柄 | 本机手柄 → 远端虚拟手柄 | 待实现；需要独立驱动交付与授权 |
| 多点触摸、缩放/旋转/倾斜手势 | Windows InjectTouchInput | 待实现；不冒充鼠标点击 |
| 双向剪贴板、自动同步开关、粘贴 | 桌面剪贴板事件、STA、系统权限 | 本机文本粘贴→Unicode 注入已验证；双向同步/自动同步开关/图片文件仍待实现 |
| 文件拖放、上传目标、安装应用 | WDB push + 明确安装入口 | 待实现；不把 Android APK 直接执行在 Windows |
| 虚拟显示器、flex display、应用启动 | Windows IDD 驱动、分辨率/DPI、app launch | 待实现；驱动签名和部署单独验收 |
| 摄像头镜像、摄像头选项 | Media Foundation 摄像头源 | 待实现 |
| V4L2 虚拟摄像头 | Linux V4L2 / Windows 虚拟摄像头等价输出 | 映射待定；不默默删除 Linux 专有能力 |
| 屏幕关闭、保持唤醒、电源、触摸显示 | Windows 显示电源/执行状态/覆盖层 | 待实现；不关闭控制权限保护 |
| 全屏、适应/原始尺寸 | SDL 原生全屏与等比例渲染 | 已实现；全屏/只读/缩放组合矩阵待验收 |
| 原生窗口标题、位置、尺寸、无边框、置顶 | 独立原生客户端窗口 | CLI 启动独立原生窗口已真机验证；重新生成的图标已构建，GUI 复验待完成；标题/初始尺寸/无边框/置顶已接入，位置及完整组合矩阵待验收 |
| 背景色、拉伸/宽高比、屏保 | 渲染配置和本机执行状态 | 待实现 |
| OTG / 无调试 USB 控制 | 不经过 WDB 的 USB HID 独立模式 | 映射待定；与本项目 WDB 前提不同，不能宣称已支持 |
| Android 返回/主页/通知/状态栏等快捷键 | Windows 对应快捷键和 Shell 操作 | 映射待定；逐项说明而非虚构一一等价 |
| 无账号、无互联网、低侵入 | 本机和局域网工作、按需上传进程 | wdb fork 连接后，完整远端包的按需部署、校验与缓存复用已真机验证；无互联网完整环境矩阵待补 |
| 启动、低延迟、30–120fps、1080p+ | 真实设备上测首帧、输入到上屏、帧率和资源 | 性能目标待优化，首次预览按约 22fps 交付；单包首帧回归通过；完整输入到上屏延迟/资源计量待补，新版 WGC 帧率待单独测量 |
| Windows/macOS/Linux 分发与 CLI 完整选项 | 原生安装包、校验、签名、离线依赖 | 待实现；用户确认客户端目标为 macOS / Windows，Linux 的范围另行映射 |

全功能完成门槛：冻结参考版本，逐选项盘点并确定平台映射；每一项都有实现和验收证据；平台确无直接对应的能力，须明确说明并经用户接受其映射，不能由开发者自行视为不需要。

## CLI 收敛

已按 scrcpy v5.1 收敛公开参数、短选项、单位和默认值，见 [CLI.md](CLI.md)。连接管理由官方 `wdb` 完成；wdb-scrcpy 无 connect/devices/info/disconnect 子命令，也不暴露远端 FFmpeg 路径等内部部署参数。

开发版光标增量：控制模式视频不叠加 PC 系统光标；图像/热点由独立通道同步，本机即时定位；获焦+进入画面启用、移出/失焦恢复本机样式。实际预览已记录移入/移出及箭头/手型/文本光标变化，服务端 hover/点击/拖拽释放通过。Windows 客户端 GUI、动画/自定义光标和混合 DPI 完整矩阵仍未验收。

v0.1.1 所用的 WGC 会话级光标排除、最新帧编码、位置合并已在指定 Windows 同机验证；完整设备/驱动矩阵和 UU 同口径延迟对照尚未覆盖。每轮拖拽验收控制在 20 秒内，真实窗口拖动与色块拖动分开记录。

维护命令 `wdb-scrcpy upgrade` 是本项目的独立发行能力。v0.1.4 新增 Windows 指针停滞检测及明确错误退出。2026-12-21 真机复查发现普通用户 SendInput 在高完整性前台应用中停滞，开发版改用 WinRT InputInjector 完成真实键鼠和断开释放验收，详见 [ACCEPTANCE.md](ACCEPTANCE.md)。独立虚拟 HID 输入模式未实现。
