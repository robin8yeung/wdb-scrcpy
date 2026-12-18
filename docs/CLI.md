# 命令与 scrcpy 对照

参考固定为 [scrcpy v5.1 的 CLI 定义](https://github.com/Genymobile/scrcpy/blob/v5.1/app/src/cli.c)。参数名称、短选项、K/M 单位和默认值按该版本定义；未实现选项直接报错。Windows 能力的映射和验收状态见 [PARITY.md](PARITY.md)。

```sh
wdb-scrcpy
wdb-scrcpy -s <WDB-address-or-id>
wdb-scrcpy -m 1920 --max-fps=30 -b 8M
wdb-scrcpy -nf
wdb-scrcpy upgrade
```

已有一个 WDB 连接时无需参数。多个设备必须以 `-s/--serial` 选择；地址或设备 ID 传给wdb fork。连接、授权、设备管理使用 `wdb`。`upgrade` 仅负责升级本工具，不连接被控端。

| scrcpy 选项 | 默认 | 本工具的 Windows 映射 |
| --- | --- | --- |
| `-s, --serial` | 自动选择唯一设备 | WDB 地址/设备 ID |
| `-m, --max-size` | `0` 不限制 | 保持纵横比，不放大源画面，编码尺寸取偶数 |
| `--max-fps` | 不限 | 不指定时按桌面刷新率采集；支持小数上限 |
| `-b, --video-bit-rate` | `8M` | H.264 bits/s；`K` ×1000，`M` ×1000000 |
| `--display-id` | `0` | Windows 物理显示器索引，多屏映射仍待验收 |
| `-n, --no-control` | 可控制 | 只读，不传键鼠/文本 |
| `-f, --fullscreen` | 窗口 | SDL 全屏 |
| `--always-on-top` | 关闭 | SDL 置顶 |
| `--window-borderless` | 关闭 | 无边框 |
| `--window-title` | 设备标题 | 原生窗口标题 |
| `--window-width/height` | `0` 自动 | 原生窗口初始大小 |
| `--print-fps` | 关闭 | 单调时钟测量的编码/解码/渲染 fps |
| `-V, --verbosity` | `info` | verbose/debug/info/warn/error |
| `-v, --version` / `-h, --help` | — | 版本/帮助 |

支持 `--option=value`、`-m1920`、`-b8M` 和 `-nf`。`--max-size=0` 与 `--max-fps=0` 不施加用户上限；后端实际受显示器、系统编码器与已实现解码能力限制。无法满足时明确报错。当前最多接收 8192×8192 画面、240fps 请求；这些是实现边界，不改变默认值，也不保证机器达到该性能。

退出码沿用 scrcpy：`0` 正常结束；`1` 启动失败；`2` 会话建立后连接或进程异常。操作系统强制杀死 CLI（例如 SIGKILL）时，已经死亡的进程无法打印异常；存活的监督进程通过父管道 EOF 回收转发，远端由断线/心跳/Job 回收。

开发环境变量：`WDB_CONFIG` 选择wdb fork 配置目录，`WDB_SCRCPY_NATIVE_BINARY` 选择原生开发构建。它们不是用户启动远程桌面所需参数。安装器通过内部 `bin/self-check.js` 离线检查运行时，不暴露自定义维护命令。
