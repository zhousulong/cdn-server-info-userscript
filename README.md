# CDN & Server Info Displayer

<div align="center">

![Version](https://img.shields.io/badge/version-7.66.8-blue.svg)
![License](https://img.shields.io/badge/license-MIT-green.svg)
![Tampermonkey](https://img.shields.io/badge/Tampermonkey-Compatible-orange.svg)

一个优雅的用户脚本，用于实时显示网站的 CDN 提供商、边缘节点、HTTP 首字节延迟和缓存状态。

[安装](#安装) • [功能特性](#功能特性) • [使用方法](#使用方法) • [更新日志](#版本更新)

</div>

---

## ✨ 功能特性

### 🌐 CDN 检测

自动识别 **127 家 CDN / WAF / GSLB 厂商**（其中 115 家可通过 CNAME 识别），包括：

<details>
<summary>点击查看完整列表</summary>

- **国际 CDN**
    - Cloudflare
    - AWS CloudFront
    - Fastly
    - Akamai
    - Vercel
    - BunnyCDN
    - KeyCDN
    - CDN77
    - StackPath
    - QUIC.cloud
    - Medianova
    - CacheFly
    - BytePlus CDN (TikTok)

- **国内 CDN**
    - 腾讯云 EdgeOne、阿里云 CDN、字节跳动 / 火山引擎 CDN
    - 百度智能云、华为云、金山云、七牛云、又拍云
    - 京东云、天翼云、网宿、EdgeNext

- **Web 服务器**
    - LiteSpeed
    - OpenResty
    - Apache
    - Nginx

</details>

### 📊 信息展示

- **缓存状态检测**：实时显示 HIT、MISS、BYPASS、DYNAMIC 状态
- **POP / 节点码**：国际厂商显示机场码；国内厂商有明确节点标识时保留原始节点码，并标明不是已验证的城市位置
- **HTTP TTFB**：显示本次检测请求的首字节耗时，包含网络与服务端处理时间，不冒充 ICMP Ping
- **协议与建连**：显示本次请求协商的 HTTP 协议（HTTP/2、HTTP/3 等）和 TCP+TLS 建连耗时；连接复用时显示 `reused`。建连耗时是浏览器里最接近网络往返（ping）的指标
- **服务器信息**：识别 Web 服务器类型和版本
- **颜色编码**：
    - 🟢 **绿色** - 缓存命中 (HIT)
    - 🔴 **红色** - 缓存未命中 (MISS)
    - 🔵 **蓝色** - 缓存绕过 (BYPASS/DYNAMIC)

### 🎨 用户界面

- **亮色 / 暗色主题**：冷白航图与深色仪器两套配色，并支持跟随页面与系统
- **品牌状态签**：折叠时显示真实 CDN Logo、缓存状态、边缘节点与 TTFB；无 Logo 时自动生成厂商字母缩写
- **边缘航图仪**：展开后以微型节点路线呈现“当前连接到边缘节点”的关系，并突出首字节耗时与缓存状态
- **响应式布局**：完美适配桌面和移动设备
- **设置面板**：主题、DNS、站点隐藏、位置重置和详情复制集中管理
- **可拖拽**：拖动折叠状态签或底部手柄调整位置
- **Shadow DOM 隔离**：确保样式不受网站影响

### 🔒 安全与隐私

- ✅ 自动排除敏感页面（登录、支付等）
- ✅ 仅读取 HTTP 响应头，不修改页面内容
- ✅ 无账号、无统计埋点、不收集浏览历史
- ⚙️ DNS 查询会把当前域名发送给 `dns.google` 或 `dns.alidns.com`；可在设置中完全关闭
- ⚙️ 地区判断会访问 `1.1.1.1/cdn-cgi/trace`，关闭 DNS 查询时不会发起
- ⚙️ 检测规则由用户脚本管理器从本项目 GitHub 资源地址获取

### ⚡ 技术特性

- 使用 HEAD 请求获取响应头并测一次 TTFB（最小化网络开销），不后台轮询 Ping
- 支持单页应用 (SPA) 的 URL 变化检测
- 智能重试机制处理网络请求失败
- 模块化 CDN 检测规则，易于扩展
- 优先级系统确保准确识别（CDN > 服务器）

---

## 📦 安装

### 前置要求

安装用户脚本管理器（任选其一）：

- [Tampermonkey](https://www.tampermonkey.net/) - 推荐，支持所有主流浏览器
- [Violentmonkey](https://violentmonkey.github.io/) - 开源替代方案
- [Greasemonkey](https://www.greasespot.net/) - Firefox 专用

### 安装脚本

点击下方链接安装：

**[📥 安装 CDN & Server Info Displayer](https://raw.githubusercontent.com/zhousulong/cdn-server-info-userscript/main/cdn-server-info.user.js)**

或者手动安装：

1. 复制 [cdn-server-info.user.js](https://raw.githubusercontent.com/zhousulong/cdn-server-info-userscript/main/cdn-server-info.user.js) 的内容
2. 在 Tampermonkey 中创建新脚本
3. 粘贴代码并保存

---

## 🚀 使用方法

### 基本使用

安装后，脚本会在网页右下角显示一个 `130 × 46px` 的品牌状态签；展开后显示边缘航图面板：

```
   ┌──────────────────────────────┐
   │ ☁ Cloudflare        ⚙  ◐  × │
   ├──────────────────────────────┤
   │  ┌────────────────────────┐  │
   │  │      ·········●  HKG  │  │
   │  └────────────────────────┘  │
   │  36 ms                   HIT │
   │  TIME TO FIRST BYTE          │
   │  SERVER              cloudflare
   │  PROTOCOL                 HTTP/3
   │  CONNECT                  reused
   │  HTTP/3 · REUSED       Less ⌃ │
   └──────────────────────────────┘

   折叠：☁ Cloudflare   HIT
                      HKG · 36ms
```

### 交互操作

- **展开 / 缩小**：点击右下角品牌状态签展开，点击面板左上角的“—”按钮回到状态签
- **收起详情**：点击“Less”只隐藏服务器、协议与 DNS 明细，不缩小整个面板
- **拖拽移动**：拖动折叠状态签或底部拖拽手柄
- **切换主题**：点击面板上的 ☀️/🌙 图标固定切换亮色 / 暗色
- **打开设置**：点击面板右上角的滑杆按钮
- **关闭面板**：点击 × 按钮
- **恢复隐藏站点**：在当前网站使用用户脚本管理器的“Enable CDN panel on this site”菜单

### POP 与 TTFB 怎么读

| 面板字段 | 示例         | 含义                                                            |
| -------- | ------------ | --------------------------------------------------------------- |
| `POP`    | `SJC`        | Cloudflare 等国际厂商公开的边缘节点 / 机场码                    |
| `POP`    | `CN3842`     | 国内厂商返回的边缘节点码，不代表已验证的城市或地理位置          |
| `POP`    | `L2-EA120-5` | 上层缓存节点码；阿里系响应中优先显示非 L2 节点，没有时才显示 L2 |
| `POP`    | `—`          | 响应未提供可靠节点信息，不使用请求 UUID、CNAME 或访问者位置猜测 |
| `TTFB`   | `36 ms`      | 当前检测请求从发起到收到首个响应字节的实测耗时                  |

国内 CDN 节点码目前覆盖：

| 厂商                | 识别来源                        | 示例                   |
| ------------------- | ------------------------------- | ---------------------- |
| 阿里云 CDN          | `Via` 中的 L1 / L2 节点         | `CN3842`、`L2-EA120-5` |
| 字节跳动 / 火山引擎 | `Via` 中的缓存节点              | `JSWUXI`、`CN7594`     |
| 百度智能云          | `Ohc-Cache-Hit`                 | `BJCT3`                |
| 金山云              | `X-Cache-Status` / `X-Link-Via` | `YANC`                 |
| 华为云              | `Via` 中的 `HCDN` / `CHN` 节点  | `HD-ZJ`                |
| 天翼云              | `Ctl-Cache-Status`              | `ZJ-WENZHOU`           |
| 网宿 / CDNetworks   | `Via` / `X-Px`                  | `FOC`                  |
| 又拍云              | `Via` 中的 `V.mix-*` 节点       | `MIX-HB-WUXI-084`      |

`TTFB` **不是 ICMP Ping**：它还会受到 TCP/TLS 握手、HTTP 协议、请求排队、CDN 缓存状态及源站处理时间影响，适合比较同一浏览器访问同一 URL 的响应变化，不等同于网络带宽。脚本复用原有 HEAD 检测请求，HEAD 返回 403 / 405 时改用 GET；不会额外发送持续 Ping。

将鼠标悬停在 `TTFB` 数值上可查看请求方法和精确毫秒。设置的 **Copy details** 会导出结构化数据，例如：

```json
{
    "provider": "Alibaba Cloud CDN",
    "cache": "MISS",
    "pop": "CN3842",
    "popType": "node-code",
    "latency": {
        "value": "61 ms",
        "ttfbMs": 61,
        "networkMs": null,
        "method": "HEAD",
        "protocol": "h2",
        "connectMs": 42,
        "reused": false
    }
}
```

### 自定义设置

脚本会自动保存您的偏好设置：

- 主题选择（Auto / Light / Dark）
- DNS 查询开关（关闭后不会向 DoH 服务发送域名）
- 在指定站点永久隐藏面板
- 面板位置、展开状态与右下角锚点

---

## 📋 版本更新

### v7.66.8 (2026-11-27) - 分离 Sufy 规则与图标，修复 BytePlus `via` 节点提取

#### 🔍 CDN 规则与节点修正

- **新增 `Sufy` 海外品牌识别**：通过海外 `x-qiniu-zone`（`as0` 等）与 `qnyglobal.com` / `sufydns` / `sufycdn` CNAME 区分 `Sufy` 与国内 `Qiniu Cloud`。
- **补全七牛/Sufy 缓存与节点解析**：支持 `x-qnm-cache`（如 `Miss,RawProxy`）与 `x-m-log`（`QNM:<node>`）提取，并在 `extra` 中展示 `Zone` 与 `Req-ID`。
- **修复 `BytePlus CDN` `via` 节点遗漏**：抽取共享 `getByteViaPop`，补全 `cache08.jswxct02` 等多字母城市节点与 `live\d+\.(cn\d+)` 回退匹配，同时补充 `x-tt-trace-tag` 缓存与 `x-tt-logid` 回退。

#### 🧩 品牌标识

- **新增 `Sufy` 单色 SVG Logo**：按 `currentColor` 规范接入双层静态矢量图形，并通过 Shadow DOM 浅/深色渲染与回归测试。

### v7.66.7 (2026-11-27) - 修复多款品牌 SVG 图标镂空与层叠遮挡问题

#### 🧩 品牌标识

- **静态矢量布尔重构**：针对单色 `currentColor` 渲染环境，将 `CDN77`、`EdgeNext`、`Cloudflare`、`Microsoft Azure CDN`、`HiNet CDN`、`QRATOR` 的多层覆盖或反白衬底结构替换为纯静态矢量镂空与差集路径（无 `<mask>`、无 `id`，避免 Shadow DOM 多实例 ID 冲突），彻底解决同心圆变实心水滴、斜带/文字被遮挡及反色失效问题。
- **退化路径清理**：移除 `Apache` 图标末尾零面积退化 `<path>` 节点，并在 Shadow DOM 折叠态与展开态浅/深色主题下完成渲染复核。

### v7.66.6 (2026-11-27) - 修正 CDN 缓存与节点识别并补全 Tengine 图标

#### 🔍 CDN 缓存与节点修正

- **缓存状态标准化**：新增 `normalizeCacheToken` 与 `getServerTimingCache`，统一识别 `TCP_HIT`、`TCP_MEM_HIT`、`TCP_MISS`、`CONFIG_NOCACHE`、`RefreshHit` 与 `server-timing` 中的 `cdn-cache` 状态，并补充 `akamai-cache-status`、`x-77-cache`、`x-keycdn-cache` 检测。
- **规则与边界收敛**：`Akamai` 补充 `akamai-grn`、`akamai-cache-status`、`akamai-request-bc`；`Tencent Cloud CDN` 补充 `TencentEdgeOne` / `NWSs`；`KeyCDN` 与 `Medianova` 按格式隔离 `x-edge-location`，避免相互误判；`QUIC.cloud` 兼容 2-4 位 POP 提取。
- **多厂商处理器修正**：优化 `Cloudflare`、`AWS CloudFront`、`Fastly`（回源多层 `x-cache` 取末跳）、`Vercel`（优先 `x-vercel-pop`）、`Microsoft Azure CDN`（`x-azure-ref` POP 提取）、`CDN77`、`Akamai`、`Tencent Cloud CDN`、`Gcore`、`Huawei Cloud CDN`、`Baidu Cloud CDN`、`ByteDance CDN`（跳过 L2 节点提取边缘 POP）与 `CacheFly`（`x-cf3` 的 `P`/`R` 状态映射）。
- **角色判断修复**：`getProviderRole` 仅在无已知 CDN 命中时回退检查 `Server` 源站头，避免源站透传 `nginx` / `gunicorn` 时把 CDN 误标为 `WEB SERVER`。

#### 🧩 品牌标识

- **新增 Tengine 图标**：按单色 `currentColor` SVG 规范补全 `Tengine` Logo，并在 `getProviderRole` 补充 `tengine` 归类为 `WEB SERVER`，附带回归测试。

### v7.66.5 (2026-11-27) - 补全 Web Server Logo

#### 🧩 品牌标识

- **新增 Web Server 图标**：按单色 `currentColor` SVG 规范补全 `Caddy`、`lighttpd`、`Envoy`、`Gunicorn`、`Jetty`、`Kestrel`、`Microsoft-IIS`、`Tomcat`、`Traefik`、`Uvicorn`、`Varnish` 与 `HAProxy` 共 12 个服务端 Logo。
- **完善匹配与别名**：`getProviderIcon` 新增首段 token 拆分与别名映射（`IIS` → `Microsoft-IIS`、`Apache Tomcat`/`Apache-Coyote` → `Tomcat`），修复短名称与带括号/版本号响应头的图标识别。
- **补齐角色分类**：`getProviderRole` 补充 `angie`、`apache-coyote`、`haproxy`、`lighttpd`、`microsoft-iis`，并兼容 `Jetty(...)` 等带括号格式识别为 `WEB SERVER`。
- **回归校验**：在 `tools/test_parse_info.mjs` 新增常见源站响应头匹配与全量 SVG 规范测试。

### v7.66.4 (2026-11-12) - 主题误判修复

#### 🎨 自动主题

- **背景优先**：先读取 `body` / `html` 的实际渲染背景，再回退到主题属性、类名和 `color-scheme`，避免页面残留 `data-theme="light"` 时把深色页面误判为亮色。
- **恢复原始阈值**：背景亮度重新使用 `< 128` 作为深色判断线，修复中间灰度背景被误判为亮色的问题。
- **透明背景兼容**：透明色继续向下回退，不把 `transparent` / `rgba(..., 0)` 当作有效背景。
- **回归测试**：新增背景亮度、灰度边界与透明色测试，并复核 Auto 动态切换及手动 Light / Dark 锁定。

### v7.66.3 (2026-11-12) - 石墨 Logo

#### 🪨 品牌标识

- **去除橙色**：展开头部与折叠状态签的厂商 Logo 从橙色改为石墨灰，亮色使用 `#4b5563`，暗色使用 `#cbd5e1`。
- **统一变量**：Atlas 品牌色与旧面板变量同步更新，避免展开态和折叠态出现两种颜色。
- **状态色保留**：HIT 绿、MISS 红、BYPASS / DYNAMIC 蓝继续只用于语义状态，不再与 Logo 抢视觉。
- **双端复核**：桌面与移动端、亮色与暗色下的展开头部和折叠状态签均已验证。

### v7.66.2 (2026-11-12) - 自动主题跟随修复

#### 🎨 主题检测

- **不再误判深色**：`color-scheme: light dark` 只表示页面同时支持两套配色，不再被当成固定深色；只有单一显式 `light` / `dark` 才直接生效。
- **补齐主题属性**：自动监听 `data-mode`、`data-bs-theme`、`data-color-mode`、`data-color-scheme` 与 `data-appearance`，页面切换主题时面板同步刷新。
- **扩展类名识别**：支持 `theme-dark`、`theme-light`、`dark-mode` 等常见写法，并继续以背景亮度和系统偏好作为回退。
- **回归测试**：新增主题 token 测试，覆盖深色/浅色命名与误匹配场景。

### v7.66.1 (2026-11-12) - 头部对齐修复

#### 📐 面板网格

- **单行头部**：Logo、厂商名与最小化 / 设置 / 主题 / 关闭四个按钮改为同一 flex 行，共用一条水平中线。
- **清除旧间距**：移除 Logo 遗留的 `12px` 下边距，修复 Logo 比厂商名高 `6px` 的问题。
- **统一内容网格**：地图、延迟摘要、服务器、明细与底部操作统一为 `10px` 左右内缩，桌面与移动端共用同一对齐基准。

### v7.66.0 (2026-11-12) - 边缘航图仪

#### 🧭 面板与折叠入口重构

- **品牌状态签**：折叠入口由圆钮改为 `130 × 46px` 横向状态签，真实 CDN Logo、缓存状态、边缘节点与 TTFB 同时可读。
- **边缘航图仪**：展开面板改为微型节点路线、TTFB 主读数和缓存状态徽章，服务器、协议与建连信息保留在下方明细。
- **亮暗双主题**：独立调校冷白与深色两套背景、网格、文字、边框和状态色，并继续支持跟随页面与系统。
- **无 Logo 回退**：没有 SVG 图标的厂商自动使用小型双字母标识，不再放大占用状态签主体。
- **四态校验**：HIT / MISS / BYPASS / DYNAMIC / N/A 在折叠与展开状态下均使用统一状态色。
- **右下角锚点**：展开与收缩始终保持右下角 `right: 20px` / `bottom: 20px`，不随面板宽度变化漂移。

### v7.65.1 (2026-11-12) - 纯白可见性修复

#### 💠 亮色圆钮与面板

- **白底轮廓**：亮色圆钮改为冷银烟晶基底与中性深灰镜缘，不再依赖会与纯白背景融为一体的白色外圈。
- **状态透光**：移除云窗周围的橙色环境光，HIT / MISS / BYPASS 的纯色光只从 Logo 镂空轮廓透出。
- **灰色可读性**：加强 N/A 状态的中性灰对比度，保留与彩色状态一致的玻璃层次。
- **面板边界**：同步加强浅色展开面板的外轮廓和分隔线；暗色主题不变。
- **双端回归**：在纯白和浅底色上复核四状态、移动端及右下角展开/收回锚点。

### v7.65.0 (2026-11-11) - 镂空云窗

#### 💠 折叠圆钮

- **Logo 镂空窗**：真实 SVG 图标转为玻璃内层遮罩，状态光从图标轮廓中透出，不再叠加橙色品牌图标。
- **中性玻璃层**：Logo 周围的背景降低饱和度并轻微提亮或压暗，让只有镂空轮廓保留纯粹的状态色。
- **通用图标支持**：所有带 SVG 图标的 CDN 自动使用镂空效果；无图标厂商继续回退为中性字母徽章。
- **双端双主题**：桌面 `76px`、移动端 `64px`，亮暗主题及 HIT / MISS / BYPASS / N/A 四态均已复核。

### v7.64.0 (2026-11-11) - 折射光斑

#### 💠 折叠圆钮

- **折射光斑**：状态色从偏移的中心色芯向外渐隐，并在右下形成一层轻微焦散，不再使用完整同心内环。
- **透镜边缘**：保留透明玻璃外圈、白色高光和不规则折射弧，让色光看起来存在于镜片内部。
- **品牌比例**：延续桌面 `50px`、移动端 `42px` 的小尺寸图标，为色光与玻璃边缘留出空间。
- **四态配色**：提高 HIT 绿、MISS 红、BYPASS / DYNAMIC 蓝的色芯强度，N/A 继续使用中性灰。

### v7.63.0 (2026-11-11) - 光学双环

#### 🔭 折叠圆钮

- **双环状态场**：中心色芯负责状态识别，内层彩色光环把状态色向外扩散，外层白色折射环和透明玻璃边缘保持透镜质感。
- **品牌图标缩小**：桌面端由 `56px` 调整为 `50px`，移动端由 `48px` 调整为 `42px`，为内环和玻璃留出更多空间。
- **四态延续**：HIT 绿、MISS 红、BYPASS / DYNAMIC 蓝、N/A 灰继续使用高饱和中心色场，亮暗主题分别调校。

### v7.62.1 (2026-11-11) - 中心状态色场

#### 🎨 状态辨识

- **中心扩散**：状态色改为从镜片中心向外渐隐的径向色场，不再集中在圆钮底部。
- **高饱和配色**：HIT 使用鲜绿、MISS 使用红珊瑚、BYPASS / DYNAMIC 使用亮蓝，N/A 保持中性灰；亮暗主题分别调校。
- **主视觉保留**：橙色品牌图标、白色镜片边缘和顶部高光继续作为主体，状态色负责背景识别。

### v7.62.0 (2026-11-11) - 状态底色聚焦

#### 💡 折叠状态底色

- **融入镜片**：移除独立状态圆点，HIT、MISS、BYPASS / DYNAMIC、N/A 分别以绿、红、蓝、灰底光染入玻璃底色。
- **层次保持**：品牌图标、白色镜片边缘和顶部高光仍是主体，状态色从底部向内渐隐，不抢主视觉。
- **双主题适配**：亮色主题使用低饱和染色玻璃，暗色主题使用更亮的透光色场；状态同时写入按钮的无障碍标签。

### v7.61.0 (2026-11-11) - 速度指标聚焦

#### ⚡ 新增速度指标

- **Protocol**：显示本次探测实际协商的协议（HTTP/2、HTTP/3 等），来自浏览器 Resource Timing，零额外请求。
- **Connect**：显示 TCP + TLS 建连耗时，是浏览器里最接近网络往返（ping）的指标；连接复用时显示 `reused`，悬停可查看说明。

#### 🧹 面板精简

- **移除重复的 Response 行**：与主网格的 TTFB 列完全重复。
- **移除 Content 行**：内容类型与速度无关；原 Transport 行只显示 HTTPS/HTTP，由真实协议数据替代。
- **复制详情**：`latency` 中新增 `protocol`、`connectMs`、`reused`；移除 `transport`、`contentType` 字段。

#### 🧪 工程

- 新增协议名归一化测试（`h2`/`h3`/`http/1.1`）。

### v7.60.0 (2026-11-11) - 国内 CDN 节点码与 HTTP 延迟

#### 🌐 国内节点识别

- **阿里云 / 火山引擎**：从 `Via` 解析 `cn3842`、`l2ea120-5` 等节点码，优先显示非 L2 节点并保留层级和数字后缀；不再把数字节点误显示成 `CN` 国家码。
- **百度 / 金山 / 华为 / 天翼云 / 网宿**：补齐已有节点分支的节点码标记，修正华为小写 `Via` 节点与省市代码解析。
- **又拍云**：支持 `Via: V.mix-hb-wuxi-084` 这类明确节点格式。
- **准确性边界**：国内 `POP` 列显示的是厂商返回的节点码，不声称已验证城市；腾讯 EdgeOne 等仅返回 UUID 的响应继续显示未知，不反推位置。

#### ⚡ 连接速度

- **TTFB 指标**：复用检测用的 HEAD 请求测量 HTTP 首字节耗时；HEAD 被拒并改用 GET 时只记录最终请求。
- **零额外探测**：不做持续 Ping 或新增测速请求；悬停可查看请求方法、精确毫秒和可用的浏览器网络时序。
- **清晰语义**：TTFB 包含网络、排队与服务端处理时间，不等于 ICMP RTT，也不是下载带宽。
- **详情复制**：复制结果新增延迟数值、请求方法以及 POP 的节点码类型。
- **厂商名一致**：修复腾讯 EdgeOne 自定义处理器名称，统一显示 `Tencent Cloud CDN`，正确保留其缓存状态。

#### 🧪 工程

- 增加国内节点码、腾讯不误报、阿里多节点、又拍云和延迟格式化回归测试。

### v7.59.0 (2026-11-11) - 设置中心与发布校验

#### 🆕 设置与隐私

- **面板设置中心**：新增主题、DNS、站点隐藏、位置重置和详情复制。
- **真正的 Auto 主题**：优先跟随页面主题，无法判断时再跟随系统主题。
- **DNS 隐私开关**：关闭后不再请求 Google / AliDNS DoH，也会跳过 `1.1.1.1` 地区判断。
- **按站点隐藏**：持久隐藏当前 hostname，不再在当前网站显示面板。
- **恢复入口**：通过用户脚本管理器菜单可在隐藏站点重新启用面板。
- **复制详情**：将 URL、厂商、角色、缓存、POP、Server、传输协议、内容类型和 DNS 结果复制为 JSON。

#### 🎨 面板体验

- **源站识别**：Web Server 且无缓存头时显示 `ORIGIN RESPONSE`，不再展示两个无意义的 `—`。
- **详情补全**：增加 Transport 与 Content 信息，并随“Less”一起收起。
- **排版校正**：拉开顶部功能按钮与品牌 Logo 的距离，并统一 Server / 详情行的标签与值基线。
- **移动端设置态**：自动增高面板，保留 44px 触控热区，小屏仍可滚动兜底。
- **焦点与键盘**：设置对话框支持 Esc 关闭、Tab 循环和焦点返回。

#### 🧪 工程

- **检测回归测试**：覆盖 Cloudflare、Akamai、Vercel、源站、未知响应、缓存语义与 HTML 转义。
- **发布版本校验**：校验 `package.json`、`package-lock.json`、userscript 版本 / 资源参数 / 描述、README 徽章与更新日志。
- **CI 校验**：GitHub Actions 执行语法、版本、Lint、测试与格式检查。

### v7.58.1 (2026-11-11) - 缩小状态修复

#### 🐛 修复

- **默认状态**：首次加载恢复为状态圆钮，不再在桌面端自动展开整个面板。
- **最小化入口**：展开后新增左上角“—”按钮，可随时缩回品牌圆钮。
- **状态持久化**：缩回圆钮后会记住状态，刷新页面仍保持圆钮。
- **右下角锚定**：展开时向左上生长，缩回时回到同一个右下角；拖动后也以面板右下角为固定锚点。
- **详情收起**：明确区分“Less（收起详情）”与“最小化到圆钮”两种操作。

### v7.58.0 (2026-11-11) - 仪器面板重构与折叠位置修复

#### 🎨 界面

- **晨光仪器**：银白陶瓷、苔绿色状态灯与更大的品牌视觉。
- **夜光仪器**：深色金属外壳、暖橙 Logo 与低亮度数据层级。
- **无图标兜底**：自动生成 `CA`、`EN` 等厂商字母徽章，不再退回通用雷达图。
- **交互重构**：状态灯圆钮折叠、独立拖拽手柄、详情收起和 44px 移动端触控热区。
- **主题持久化**：手动选择的浅色/深色主题不再被网页主题覆盖。

#### 🐛 修复

- **右下角折叠漂移**：移除展开时冲突的位置校正，保持 `right` / `bottom` 锚点，折叠圆钮返回原位置。
- **拖动后定位**：验证拖动后的展开方向及折叠位置，面板不再落在展开内容的左上角。
- **DNS 二次校正**：只更新厂商名称与徽章，避免误写缓存状态字段。

### v7.57.1 (2026-11-10) - 安全与稳定性修复

#### 🔒 安全

- **修复 XSS**：响应头 `Server` 值、POP、缓存状态及 DNS CNAME 值此前未经转义直接写入 `innerHTML`，可被恶意/被篡改的响应头或 DNS 应答注入执行脚本；现统一 `escapeHtml()` / `textContent` 处理。

#### 🔧 检测准确性

- **移除通用头无值匹配**：`VergeCloud`、`Gcore`、`BytePlus`、`Fastly`、`StackCDN` 等 9 处 `x-request-id` / `x-cache-status` / `x-served-by` / `x-id` 通用头改为专有信号，避免误识别（符合 PROJECT_RULES 禁用通用头原则）。
- **通用 `id_header` 降级**：`x-request-id` / `x-served-by` 等通用头不再加 +50 分，仅 +10。
- **修复 Akamai POP 正则**：`/cache-([a-z0-9]+)-/` 会把 `lga1234` 整段捕获，改为只取 3 字母机场码。
- **缓存状态解析**：改用词边界匹配，避免 `NOHIT` 误判为 `HIT`，并支持 `STALE` / `REVALIDATED` 与 Kestrel `hascache`。
- **Cookie 匹配**：按 `name=value` 精确匹配，不再对整个 `Set-Cookie` 串做子串匹配。
- **优先级收敛**：`ByteDance CDN` 26→18、`BytePlus CDN` 25→17，避免头部分被异常抬高。

#### 🐛 稳定性

- **SPA DNS 竞态**：DNS 异步结果回调增加 token 校验，过期请求不再覆盖新页面面板。
- **DNS 请求超时**：DoH 增加 4s 超时；不再永久缓存负结果；用户地区增加 10 分钟缓存。
- **滚动监听生命周期**：改用 `AbortController`，面板移除时自动解绑；修复拖动后误触发折叠。
- **展开视口约束**：接线 `adjustPanelPosition`，展开时自动回弹避免溢出；拖动边界按展开尺寸计算。
- **存储弹窗越界**：拖动 clamp 使用展开尺寸。

#### 🧹 工程与体验

- 删除死代码 `createSettingsPanel`；移除失效的 `.eslintrc.json`。
- `npm test` 接入真实回归套件；ESLint 配置补全 globals，`npm run lint` 转绿。
- 面板补充 `prefers-reduced-motion` 与 `:focus-visible` 焦点样式、按钮 `aria-label`。
- 同步工具 `sync_ip438_cnames.py` 的 glob 正则与运行时一致（`*` 只在单标签展开）。

### v7.57.0 (2026-10-28) - CDN 规则库同步 ip438 CNAME 对照表

#### 🆕 新增功能

- **CNAME 规则支持通配符**：`"kunlun*.com"`、`"tdnsv*.com"` 这类带 `*` 的后缀可直接写进 `cdn_rules.json`，`*` 只在单个标签内展开
- **73 个仅靠 CNAME 识别的厂商**：网宿 CDN、蓝汛 ChinaCache、360 云 CDN、天翼云 CTYun、世纪互联、帝联/快网/新浪云/网易云/美团云、Bilibili、Azure App Service / Traffic Manager、GitHub & GitLab Pages、Heroku、Sangfor、奇安信/绿盟/安恒 WAF 等
- **CNAME 规则从 137 条增至 387 条**，来源为 ip438 对照表 + 线上 DoH 抽样校验

#### 🔧 改进优化

- 网宿系后缀（`lxdns` / `wscdns` / `wsdvs` / `chinanetcenter` / `cdn20` / `wswebcdn` / `wsglb0`）从 CDNetworks 迁出，独立成 `Wangsu CDN`
- 修正错误归属：`hwcdn.net` 归还 StackPath(Highwinds)、`azurewebsites.net` 归还 Azure App Service、`ccgslb` / `chinacache` 归还蓝汛
- DNS 匹配逻辑抽出 `cnameMatchesPattern()`，不再在 provider/pattern 双层循环里重复 split
- 新增规则库维护与回归工具：`tools/sync_ip438_cnames.py`、`tools/test_cname_matching.mjs`

### v7.5.0 (2025-12-17) - 缓存检测和样式隔离增强

#### 🆕 新增功能

- **增强 LiteSpeed 缓存检测**：添加了对 `x-litespeed-cache` 和 `x-lsadc-cache` 响应头的支持
- **新增服务器检测**：支持 LiteSpeed、OpenResty、Apache、Nginx 的检测和图标显示

#### 🔧 改进优化

- **CSS 样式隔离**：优化 Shadow DOM 样式隔离机制，确保面板在不同网站上的渲染一致性
- **图标匹配算法**：改进模糊匹配逻辑，修复 QUIC.cloud、LiteSpeed 等提供商的图标显示问题
- **面板宽度调整**：优化为 252px，在使用 border-box 布局模型后保持原有视觉宽度

#### 🗑️ 移除功能

- 移除了无实际作用的右键菜单功能，简化用户交互

<details>
<summary>查看历史版本</summary>

### v7.4.0 - 服务器检测和图标优化

- 添加 LiteSpeed/OpenResty/Apache/Nginx 检测
- 改进图标匹配算法
- 修复水印显示问题

### v6.1.1 - 显示优化

- 优化字体大小和面板宽度
- 更好地显示长 CDN 名称

### v6.1.0 - UI 重新设计

- 采用 iOS 风格玻璃效果
- 简化信息显示
- 优化移动端体验

### v6.0.0 - 重大更新

- 新增 5 个 CDN 提供商
- 扩展信息显示
- 增加自定义选项

### v5.8.5 - 功能增强

- 添加 Wovn.io 检测
- 改进 Akamai 检测规则
- 增强 POP 位置解析

### v5.8.0 - 模块化重构

- 模块化 CDN 检测规则
- 添加设置面板
- 支持主题切换

</details>

---

## 🛠️ 技术架构

### 核心技术

- **检测机制**：基于 HTTP 响应头分析
- **UI 框架**：原生 JavaScript + Shadow DOM
- **样式系统**：CSS3 + Glassmorphism
- **存储方案**：GM_setValue/GM_getValue

### 检测规则

CDN 检测规则存储在 [`cdn_rules.json`](./cdn_rules.json) 中，支持：

- 响应头匹配
- 服务器名称匹配
- Via 头解析
- CNAME 后缀 / 标签 / 通配符匹配（DNS 兜底识别）
- 优先级系统

国内 CDN 通常没有 Cloudflare `CF-RAY` 这类公开机场码。脚本的厂商专用解析器会从 `Via`、缓存状态等明确字段提取节点码；`popKind: node-code` 用于区分它与已验证的地理位置。没有可靠字段时不推断城市。

示例规则：

```json
{
    "Cloudflare": {
        "headers": ["cf-ray", "cf-cache-status"],
        "pop_header": "cf-ray",
        "pop_regex": "^[0-9a-f]+-([A-Z]{3})",
        "priority": 10
    }
}
```

#### CNAME 规则的三种写法

| 写法            | 含义                               | 命中示例                        |
| --------------- | ---------------------------------- | ------------------------------- |
| `"akadns"`      | 完整标签匹配                       | `a.akadns.net` / `a.akadns.com` |
| `"dnsv1.com"`   | 域名后缀匹配                       | `shop.cdn.dnsv1.com`            |
| `"kunlun*.com"` | 通配符匹配，`*` 只在单个标签内展开 | `shop.kunlunaq.com`             |

只有 `cnames` + `priority` 的规则不会进入响应头打分，只在 DNS 检测阶段生效，因此新增厂商不会引入误识别。

#### 规则库维护工具

```bash
python3 tools/sync_ip438_cnames.py --dry-run   # 预览 ip438 CNAME 对照表的合并结果
python3 tools/sync_ip438_cnames.py             # 合并进 cdn_rules.json（可重复执行）
node tools/test_cname_matching.mjs             # 用脚本内真实的匹配函数做冲突 + 样例回归
```

数据来源快照：[`tools/ip438_cdnfinder_cnames.json`](./tools/ip438_cdnfinder_cnames.json)（[ip438 CDN 厂商查询](https://www.ip438.com/tool/cdnfinder/)）。

---

## 🤝 贡献指南

欢迎提交 Issue 和 Pull Request！

### 添加新的 CDN 检测规则

1. Fork 本仓库
2. 编辑 `cdn_rules.json` 添加新规则
3. 在 `cdn-server-info.user.js` 中添加对应的 SVG 图标（可选）
4. 提交 PR 并说明新增的 CDN 提供商

### 报告问题

如果发现 CDN 检测不准确或有其他问题，请[提交 Issue](https://github.com/zhousulong/cdn-server-info-userscript/issues)，并提供：

- 网站 URL
- 期望检测到的 CDN
- 实际显示的结果
- 浏览器控制台的响应头信息

---

## 👨‍💻 开发者指南

### 版本管理工作流

本项目使用自动化脚本管理版本号,确保 `package.json` 和 `cdn-server-info.user.js` 中的版本号保持同步。

#### 快速使用

```bash
# 补丁版本 (bug修复): 7.54.0 → 7.54.1
npm run version:patch

# 次版本 (新功能): 7.54.0 → 7.55.0
npm run version:minor

# 主版本 (重大更新): 7.54.0 → 8.0.0
npm run version:major
```

#### 完整提交流程

```bash
# 1. 更新版本号
npm run version:minor

# 2. 更新 README 版本说明
git diff

# 3. 运行完整检查
npm run lint
npm test
npm run release:check
npm run format:check

# 4. 提交更改
git add .
git commit -m "chore: bump version to 7.55.0"
git push
```

#### 语义化版本规范

- **主版本号 (Major)**: 不兼容的 API 修改
- **次版本号 (Minor)**: 向下兼容的功能性新增
- **修订号 (Patch)**: 向下兼容的问题修正

详细说明请查看 [版本更新指南](.agent/VERSION_UPDATE_GUIDE.md)

### 代码质量检查

```bash
# 语法检查
node --check cdn-server-info.user.js

# 运行 ESLint 检查
npm run lint

# CNAME / 响应头解析回归测试
npm test

# 发布版本号与文档一致性检查
npm run release:check

# 自动修复 ESLint 问题
npm run lint:fix

# 检查代码格式
npm run format:check

# 自动格式化代码
npm run format
```

---

## 📄 许可证

本项目采用 [MIT License](LICENSE) 开源协议。

---

## 👨‍💻 作者

**Zhou Sulong**

- GitHub: [@zhousulong](https://github.com/zhousulong)

---

## ⭐ Star History

如果这个项目对你有帮助，请给个 Star ⭐️

---

<div align="center">

Made with ❤️ by Zhou Sulong

</div>
