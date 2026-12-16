"""Generate self-contained README diagrams, not simulated product screenshots."""
from pathlib import Path
from html import escape
import base64

root=Path(__file__).resolve().parent.parent
out=root/'docs/assets'; out.mkdir(parents=True,exist_ok=True)
icon=base64.b64encode((root/'assets/icons/app.png').read_bytes()).decode()
def text(x,y,value,size=24,color='#172b46',weight=400,mono=False):
    family='SFMono-Regular,Consolas,monospace' if mono else 'PingFang SC,Microsoft YaHei,Arial,sans-serif'
    return f'<text x="{x}" y="{y}" fill="{color}" font-family="{family}" font-size="{size}" font-weight="{weight}">{escape(value)}</text>'
def box(x,y,w,h,fill='white',stroke='#dce5f0',radius=18):
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{radius}" fill="{fill}" stroke="{stroke}"/>'
def image(x,y,size):return f'<image x="{x}" y="{y}" width="{size}" height="{size}" href="data:image/png;base64,{icon}"/>'
def arrow(x1,y1,x2,y2):return f'<path d="M{x1} {y1} L{x2} {y2}" stroke="#598ae0" stroke-width="3" fill="none" marker-end="url(#arrow)"/>'
def save(name,height,items):
    svg=f'''<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="{height}" viewBox="0 0 1400 {height}"><defs><marker id="arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto"><path d="M0 0 L0 6 L9 3 Z" fill="#598ae0"/></marker><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#f4f8ff"/><stop offset="1" stop-color="#eaf1fb"/></linearGradient></defs><rect width="1400" height="{height}" rx="24" fill="url(#bg)"/>{''.join(items)}{text(1110,height-20,'流程示意 · 非界面截图',14,'#74839a')}</svg>'''
    (out/(name+'.svg')).write_text(svg)

save('overview',650,[image(55,45,80),text(158,102,'wdb-scrcpy',56,weight=700),text(60,160,'一行安装。一个命令。独立原生窗口。',28,'#526984'),
    box(60,215,570,300,'#18283f','#18283f'),text(88,256,'TERMINAL',15,'#91a8c7',600),text(88,320,'$ wdb-scrcpy connect <IP>',23,'#d9e8ff',mono=True),text(88,372,'$ wdb-scrcpy --device <IP>',23,'#d9e8ff',mono=True),text(88,459,'官方 WDB 配对与加密连接',22,'#9fc0f2'),arrow(652,365,730,365),
    box(758,215,582,300),box(758,215,582,42,'#edf2f9','#dce5f0',18),text(785,243,'wdb-scrcpy · Windows',19,'#48607e',600),box(787,280,525,205,'#d8e6fb','#d8e6fb',10),image(1000,312,70),text(930,426,'SDL 原生桌面窗口',24,'#3a6092',600),
    text(65,581,'原生显示与输入',22,weight=600),text(480,581,'使用官方 WDB',22,weight=600),text(930,581,'运行环境随包提供',22,weight=600)])
items=[text(50,58,'从安装到远程桌面，只走三步',31,weight=700)]
cards=[(50,'01','一行安装','下载 · 校验 · 离线自检','不用配置 Node 或编译器'),(510,'02','首次连接','wdb-scrcpy connect <IP>','在 Windows 端同意连接'),(970,'03','打开窗口','wdb-scrcpy --device <IP>','原生窗口显示并控制桌面')]
for x,num,title,line,note in cards:
    items += [box(x,95,380,210),text(x+24,139,num,30,'#598ae0',700),text(x+24,180,title,28,weight=600),text(x+24,228,line,17,'#3b5577'),text(x+24,274,note,18,'#72829a')]
items += [arrow(445,195,490,195),arrow(905,195,950,195)]
save('quick-start',355,items)
items=[text(50,58,'官方通道，独立桌面端',31,weight=700)]
for x,title,lines in [(50,'你的电脑',['CLI + SDL / FFmpeg','原生窗口 · 键鼠 · 文本粘贴']), (515,'官方 WDB',['配对与授权 · TLS','上传 · 普通用户 shell · 转发']), (980,'Windows 桌面端',['本项目临时进程','FFmpeg 采集 · Windows 输入'])]:
    items += [box(x,110,370,220),text(x+22,161,title,28,weight=600),text(x+22,225,lines[0],22,'#48607e'),text(x+22,278,lines[1],18,'#72829a')]
items += [arrow(435,215,495,215),arrow(900,215,960,215),text(65,389,'客户端包自带运行时',20,'#456482'),text(530,389,'保留证书校验和连接同意',20,'#456482'),text(995,389,'普通登录用户运行',20,'#456482')]
save('architecture',445,items)
items=[text(50,58,'常用操作，一眼找到',31,weight=700)]
keys=[(50,'鼠标','点击 / 拖动 / 滚轮','映射到 Windows 物理坐标'),(390,'Ctrl / Cmd + V','粘贴文字','Unicode 文本注入'),(730,'Alt + F','切换全屏','原生窗口等比例显示'),(1070,'关闭窗口','结束会话','释放输入与本次桌面进程')]
for x,key,title,note in keys:
    items += [box(x,100,280,205),box(x+18,119,244,53,'#edf3fc','#edf3fc',9),text(x+31,154,key,23,'#426ba8',600),text(x+22,223,title,24,weight=600),text(x+22,274,note,15,'#72829a')]
save('shortcuts',350,items)
print('Created four self-contained README diagrams.')
