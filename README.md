# EasyTier WebUI

给 EasyTier Magisk 模块用的 root 管理器 WebUI。纯原生 HTML/CSS/JavaScript，从 root 管理器的模块 WebUI 入口打开，无服务器、无端口、无开机常驻进程、无外部依赖。

## 安装

下载 [patch/EasyTier-WebUI-v2.0.0.sh](patch/EasyTier-WebUI-v2.0.0.sh)，在 root 管理器终端或 adb root shell 执行：

```sh
su -c "sh /path/to/EasyTier-WebUI-v2.0.0.sh"
```

脚本为自解压补丁包，会先备份已有 `webroot`，再安装到 `/data/adb/modules/easytier_magisk/webroot/` 并校验 SHA-256。安装后无需重启核心或设备，打开 root 管理器的 EasyTier_Magisk WebUI 按钮即可。

## v2.0.0 功能

- 深色自适应总览：网络名、主机名、运行状态与 PID、当前启动模式、虚拟 IPv4、NAT、在线节点数、模块/核心版本。
- 节点表：主机名、虚拟 IPv4/CIDR、路由、延迟、丢包率、协议、NAT、版本。
- 本机详情：Peer ID、实例 ID、监听器、代理网段、热点转发状态、模块描述。
- 模块控制：启用/停用模块、重启核心、切换热点转发。
- 图形化配置编辑：根据当前生效模式显示 `command_args` 或 `config.toml` 表单。支持主机名、实例/网络名称、密钥、虚拟地址、DHCP、协议、MTU、Peers/Listeners/映射/代理网段/出口节点列表、加密/压缩、P2P/NAT 穿透、TUN/smoltcp/多线程等字段。
- 配置保存：字符/TOML 校验、`.panel.bak` 原文件备份、Base64 原子替换、权限 0600、保存后通知核心重启；可撤销未保存修改；启动模式切换只重命名 `command_args ↔ command_args.bak`。
- 运行日志：最近 100 行，渲染前遮盖令牌、密钥等敏感字段。
- 每 3 秒自动刷新，页面隐藏暂停；使用 `ksu.exec(cmd, callbackName)` 异步 Root 桥。

## 限制

当前 v2.0.0 已恢复模块控制与配置写入。相对 Android 面板 v2.4.0，APK 中的实时速率曲线、Pro 风格的 Node/Peer/Route/Proxy/ACL 详情页、配置导入导出文件选择、独立事件日志与导出、采样与显示开关、关于/在线更新尚未全部搬到 WebUI。

## 验证

- 备用 Redmi 的已安装 KsuWebUI 识别到 EasyTier_Magisk 并打开 WebUIActivity。
- 总览实测显示运行中 PID 10806、Redmi-M2007J22C、192.168.100.6/24、FullCone、6 条节点记录、v2.6.4。
- `node --check` 通过；`codec.js` 的 command_args / TOML 解析、编辑、序列化往返测试通过。
- 手机已部署同一份四个静态文件；配置原文件未被测试修改。
