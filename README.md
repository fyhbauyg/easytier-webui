# EasyTier WebUI

给 EasyTier Magisk 模块用的 root 管理器 WebUI。纯原生 HTML/CSS/JavaScript，从 root 管理器的模块 WebUI 入口打开，无服务器、无端口、无开机常驻进程、无外部依赖。

## 安装

下载 [patch/EasyTier-WebUI-v2.4.0.sh](patch/EasyTier-WebUI-v2.4.0.sh)，在 root 管理器终端或 adb root shell 执行：

```sh
su -c "sh /path/to/EasyTier-WebUI-v2.4.0.sh"
```

脚本为自解压补丁包，会先备份已有 `webroot`，再安装到 `/data/adb/modules/easytier_magisk/webroot/` 并校验 SHA-256。安装后无需重启核心或设备，打开 root 管理器的 EasyTier_Magisk WebUI 按钮即可。

## v2.4.0 功能

- 深色自适应总览：网络名、主机名、运行状态与 PID、当前启动模式、虚拟 IPv4、NAT、在线节点数、模块/核心版本。
- 节点表：主机名、虚拟 IPv4/CIDR、路由、延迟、丢包率、协议、NAT、版本。
- 本机详情：Peer ID、实例 ID、监听器、代理网段、热点转发状态、模块描述。
- 模块控制：启用/停用模块、重启核心、切换热点转发。
- 图形化配置编辑：根据当前生效模式显示 `command_args` 或 `config.toml` 表单。支持主机名、实例/网络名称、密钥、虚拟地址、DHCP、协议、MTU、Peers/Listeners/映射/代理网段/出口节点列表、加密/压缩、P2P/NAT 穿透、TUN/smoltcp/多线程等字段。
- 配置保存：字符/TOML 校验、`.panel.bak` 原文件备份、Base64 原子替换、权限 0600、保存后通知核心重启；可撤销未保存修改；启动模式切换只重命名 `command_args ↔ command_args.bak`。
- 运行日志：最近 100 行，渲染前遮盖令牌、密钥等敏感字段。
- 每 3 秒自动刷新，页面隐藏暂停；使用 `ksu.exec(cmd, callbackName)` 异步 Root 桥。

## v2.4.0 新增

- 实时上传/下载速率、累计流量、canvas 双边曲线。
- 路由表、代理、ACL/连接跟踪、连接器详情，连接器用户标识脱敏。
- 刷新间隔、采样点、速率曲线/节点表显示开关，本机 localStorage 保存。
- 日志复制按钮、关于区仓库链接。

## v2.4.0 新增

- 完整 23 项显示开关：网络名称、运行状态、实例标识、主机地址、NAT、累计流量、上传/下载速率、速率曲线、本机详情、事件日志入口、模块控制入口、节点表，以及主机名/IPv4/路由/协议/NAT/延迟/丢包率/上传量/下载量九列；偏好保存在本机 localStorage。
- 节点表新增每节点上传量与下载量列。

## v2.4.0 新增

- 配置导出：读取模块 config.toml 原文并生成带时间戳的 .toml 下载，WebView 不支持下载时回退剪贴板。
- 配置导入：文件选择、256 KiB 上限、NUL/TOML 校验、.panel.bak 备份、原子写；command_args 模式下只写 config.toml 不重启不切换。
- 脱敏日志导出：生成带时间戳的 .txt，失败回退剪贴板。

## 限制

当前 v2.4.0 已恢复模块控制、配置图形写入、速率曲线、路由/代理/ACL/连接器详情、采样显示偏好与日志复制。相对 Android 面板 v2.4.0，尚缺完整 23 项显示开关、Pro 节点选择器全部子详情、配置导入导出文件选择与日志文件导出、应用级在线更新。

## v2.4.0

- 控制页关于区新增 GitHub Releases 在线检查更新：比较语义版本，显示最新或发现新版本并提供发布页下载 sh 补丁包；断网/无 Release 给出提示。
- 当前版本 v2.4.0，功能覆盖模块监控、速率曲线、可写图形配置、导入导出、日志复制/导出、显示偏好、模块控制和在线检查。
