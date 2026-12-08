<div align="center">

# 砚台 · Reader

**自托管在线阅读服务：多源流式搜索 · 书海发现 · 纸面阅读器 · 段评 · 书源工坊 · 正文净化 · 听书**

Rust (`axum` + `SQLite`) + React 19 (`frontend-v2` + Tailwind CSS v4) · 单容器部署 · 数据完全掌握在自己手中

[![ci](https://github.com/hehecat/reader/actions/workflows/ci.yml/badge.svg)](https://github.com/hehecat/reader/actions/workflows/ci.yml)

[快速开始](#快速开始) · [界面展示](#界面展示) · [核心能力](#核心能力) · [常用配置速查](#常用配置速查) · [本地开发](#本地开发)

</div>

![砚台 · Reader 桌面端与移动端展示](docs/images/showcase-hero.jpg)

---

## 快速开始

### 1. 默认单用户启动（推荐）

```bash
git clone https://github.com/hehecat/reader.git
cd reader/deploy
docker compose up -d
```

打开 `http://<机器IP>:8080` 即可使用（无需 `.env`）。进入「书源」导入 legado 书源 JSON 或远程订阅（仓库不内置书源）。

### 2. 多用户 + 注册邀请码

```bash
cd deploy && cp .env.example .env
# 在 .env 中填写：
# READER_APP_MODE=multi
# READER_APP_SECURE=true
# READER_APP_INVITECODE=你的邀请码
docker compose up -d
```

### 3. 低内存模式（关闭 Camoufox，仅约 20MB 内存）

默认镜像内置 Camoufox（惰性启动、不开机预热）。如果不需要过 Cloudflare 质询，可直接关闭以保持最小内存占用：

```bash
# 在 deploy/.env 中追加：
READER_CAMOUFOX_DISABLE=1
```

---

## 界面展示

![砚台 · Reader 桌面端展示](docs/images/showcase-desktop.jpg)

![砚台 · Reader 移动端展示](docs/images/showcase-mobile.jpg)

---

## 核心能力

- **沉浸阅读与段评**：宣纸 / 羊皮纸 / 护眼绿 / 夜间四套主题、双页对开与仿真翻页、跨端阅读进度同步、书签划线笔记、Edge / HttpTTS / 浏览器听书；兼容 `fq-api` 段评与 `.heic` 自动转码。
- **多源引擎与兼容生态**：多源 SSE 流式搜索（健康度分级排序）、书海频道探活、智能换源、完整 legado 规则引擎 + Boa JS 沙箱；兼容 KOReader 月读「开源阅读」`reader3` 正文接口。
- **书房与离线能力**：本地 `.txt` / `.epub` 导入与目录监听、整书后台离线缓存（支持多本并发进度与断点续传）、在线书籍导出为 `EPUB` / `TXT`、私密分组隐藏（双向对齐 Legado `show` 字段）、WebDAV 定时云备份。

---

## 常用配置速查

完整参数与反代（SSE 禁缓冲/禁压缩）说明见 [docs/configuration.md](docs/configuration.md)，排错与回滚见 [docs/operations.md](docs/operations.md)。

### 基础与多用户

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `READER_PORT` / `READER_SERVER_PORT` | `8080` | 宿主机映射端口（Compose） / 进程监听端口（二进制） |
| `READER_APP_WORKDIR` | `.` | 数据根目录，SQLite 与本地书存放在其 `storage/` 下 |
| `READER_APP_MODE` | `single` | `single`（单用户）或 `multi`（多用户命名空间隔离） |
| `READER_APP_SECURE` | `false` | 开启登录鉴权与会话保护（多用户模式需同时开启） |
| `READER_APP_INVITECODE` | — | 多用户新账号注册邀请码（留空则不校验邀请码） |
| `READER_APP_USERLIMIT` | `0`（不限） | 多用户最大注册人数上限 |
| `READER_APP_DEFAULTUSERBOOKLIMIT` | `5000` | 新用户默认书架藏书上限（另有 `READER_APP_DEFAULTUSERBOOKSOURCELIMIT`） |
| `READER_APP_MINUSERPASSWORDLENGTH` | `6` | 用户密码最小长度 |
| `READER_TOKEN_TTL_DAYS` | `30` | 登录 Token 有效期（天） |

### Camoufox 与反爬内存控制

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `READER_CAMOUFOX_DISABLE` | `0` | 设为 `1` 彻底禁用 Camoufox 求解器（容器常驻仅约 20MB 内存） |
| `CAMOUFOX_SOLVER_PREWARM` | `0` | 是否开机预热 Firefox（默认 `0` 惰性拉起；设 `1` 可消除首次过盾冷启动） |
| `READER_CAMOUFOX_URL` | — | 指向外部自建 Camoufox 求解服务（配置后可设 `CAMOUFOX_SOLVER_AUTOSTART=0`） |
| `READER_CAMOUFOX_PROXY` | — | Camoufox 专用代理（如 `socks5://host:port`，机房 IP 解 Turnstile 必需） |
| `READER_BROWSER_FIRST` | `1`（Compose 为 `0`） | `0` 直连优先仅拦截时回退浏览器；`1` GET 优先走浏览器 |

### 网络、局域网书源与代理

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `READER_ALLOW_PRIVATE_SOURCE` | `false` | 允许书源访问内网/回环地址（接入局域网或自建 `fq-api` 时需设为 `true`） |
| `SSRF_ALLOW_PRIVATE` | `false` | 允许图片代理、HttpTTS、登录检测访问内网地址 |
| `READER_HTTP_PROXY` | — | 常规书源 HTTP 抓取代理 |
| `READER_HTTP_RETRIES` | `2`（Compose 为 `1`） | 单源抓取/搜索重试次数 |
| `READER_FQ_API_BASE` | — | 可选，覆盖段评代理的 `fq-api` 上游地址 |

### 缓存、备份与扩展

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `READER_DB_BACKUP` | `1` | 启服前自动备份 `reader.db`（保留最近 5 份，`0` 关闭） |
| `READER_DB_MAX_CONNECTIONS` | `24` | SQLite WAL 连接池上限（`1..64`） |
| `READER_IMAGE_CACHE_MB` | `512` | 封面/正文/段评图片磁盘 LRU 缓存上限（MB） |
| `READER_UPLOAD_MAX_MB` | `100` | 本地 `.txt`/`.epub` 单文件上传上限（MB） |
| `READER_AUTO_BACKUP_HOUR` | `3` | 每日自动 WebDAV 备份触发小时（`0–23`） |
| `READER_DICT_ONLINE` | `1` | 本地词典未命中时是否在线兜底（`0` 为纯离线） |
| `READER_LOG_DIR` | — | 指定后开启按日轮转日志文件 |
| `READER_APP_WEB_ROOT` | — | 指定外部前端静态目录，覆盖二进制内嵌产物 |

> **前端即时生效项（无需重启）**：单源搜索超时（3–60s）、纸色与字体、TTS 音源、WebDAV 备份地址与私密分组均在网页「设置」或「管理分组」内实时生效。

---

## 本地开发

环境要求：Rust `1.97`、Node.js `22+`、`pnpm 11+`。

```bash
# 1. 构建前端并同步到后端嵌入目录
cd frontend-v2
pnpm install && pnpm test && pnpm typecheck && pnpm lint && pnpm build
rm -rf ../backend/web-ui/dist && cp -R dist ../backend/web-ui/dist

# 2. 运行后端测试与本地服务
cd ../backend
cargo test --lib --tests
READER_SERVER_PORT=4605 READER_APP_WEB_ROOT="$PWD/web-ui/dist" cargo run --bin reader-dev
```

---

## 致谢

- [legado](https://github.com/gedoor/legado)：书源规则语义与生态
- [reader (warpdotsys)](https://github.com/warpdotsys/reader-dev)：Rust 重写路线参考
- [hectorqin/reader](https://github.com/hectorqin/reader)：早期服务器版起点
