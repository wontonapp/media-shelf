# 架子

一个应用，四个视图：相册、文件、音乐、影视。它们只是同一个来源的四种看法——照片按时间排，文件夹按目录走，音乐能一直播，影视记住看到哪。

单独部署就能用，也可以接噜噜的文件。

## 装上

需要 Docker 和 Docker Compose。

```bash
cp .env.example .env
# 改 .env：MEDIA_DIR 指向你的照片目录，改掉 AUTH_TOKEN
docker compose up -d
```

打开 `http://<这台机器>:3760`，输入 `AUTH_TOKEN` 里的口令。

第一次进来没有内容时，每个页面会告诉你去哪放东西。文件页可以拖拽上传。

## 配置

| 键 | 默认 | 说明 |
|---|---|---|
| `PORT` | `3760` | 对外端口 |
| `MEDIA_DIR` | `./media` | 要浏览的目录，容器挂到 `/media` |
| `MEDIA_LABEL` | `我的文件` | 来源的显示名 |
| `LOCAL_READONLY` | 空 | 设 `1` 后只能看和下载 |
| `AUTH_MODE` | `none` | `none` 或 `token`；`none` 适合本机单人 |
| `AUTH_TOKEN` | 空 | `token` 模式的口令，至少 8 位 |
| `SIGNING_SECRET` | 随机 | 媒体链接签名密钥；不固定的话重启后正在播的链接会失效 |
| `DATA_DIR` | `./data` | 缩略图和缓存 |
| `MAX_UPLOAD_MB` | `8192` | 单个上传上限 |
| `THUMB_MAX_SOURCE_MB` | `300` | 超过这个大小的原图不生成缩略图 |
| `LULU_URL` | 空 | 噜噜地址，配了就有噜噜来源 |
| `LULU_TOKEN_MODE` | `service` | `service`、`request` 或 `exchange` |
| `LULU_SERVICE_TOKEN` | 空 | `service` 模式的服务端令牌 |
| `PUBLIC_ORIGIN` | 空 | 反代后的外部地址；留空用相对路径 |

### 接噜噜

在噜噜里打开时，页面通过 `zing.use('auth')` 拿一个 15 分钟、只给本应用的令牌，随请求交给后端；`LULU_TOKEN_MODE=exchange` 时后端还会拿它去换应用令牌。脱离噜噜单独部署时，用 `LULU_SERVICE_TOKEN`（`service` 模式）。

噜噜侧要提供两个接口，契约写在 [`docs/lulu-files-api.md`](docs/lulu-files-api.md)。在那之前可以用假噜噜服务测（见测试）。

## 用起来

- **相册**：按拍摄时间分天，点开是大图，可以双指放大、左右滑。视频在相册里也能直接播。
- **文件**：目录、搜索、预览、下载、上传、新建目录、改名、删除。PDF、Markdown、文本能直接看。
- **音乐**：一直响。切页面、切到后台都不停，锁屏上能上一首下一首。
- **影视**：海报墙，续播，外挂字幕，倍速，画中画。

手机用浏览器打开后可以“添加到主屏幕”，像原生应用一样全屏运行。右上角可以在跟随系统、亮色、暗色之间切换。

## 安全

- 口令只存在服务端的签名 Cookie 里；接口也认 `Authorization: Bearer <口令>`。
- 缩略图链接 5 分钟、原片和字幕链接 6 小时就过期，都是单文件签名；长期令牌不会出现在 `<img>`、`<video>` 的地址里。
- 本地目录之外的路径和指到外面的符号链接都会被拒。
- 默认不加密；放到公网前面请套一层 HTTPS 反向代理。

## 开发

```bash
npm install
npm run dev        # 前端 3760，后端 3761，vite 自动转发 /api
npm test           # 适配器契约 + 后端行为测试
npm run lint && npm run typecheck && npm run build
```

开发环境的 `MEDIA_ROOT` 指一个测试目录，`AUTH_MODE=none`。

`npm run smoke:ui` 会真的建目录、上传、改名、删除，再放一遍音乐和影视，并检查灯箱能开。`npm run fps` 在 1000 张图的目录里滚 6 秒报帧率。`npm run shots` 出手机/桌面的亮暗截图，`SHOTS` 指定输出目录。三个脚本都用 Playwright 的 Chromium，也可用 `CHROME` 指到本机浏览器。

### 结构

```
packages/adapter-core   来源契约、类型、契约测试套
apps/bff                Fastify：登录、来源、Range、签名链接、缩略图
apps/web                React 前端：四个视图、播放器、PWA
docs/                   噜噜文件接口、加来源的方法
```

加一个来源 = 实现 `MediaSourceAdapter`（`packages/adapter-core/src/index.ts`），跑通 `runAdapterContract`，细则见 [`docs/sources.md`](docs/sources.md)。WebDAV、Subsonic、Jellyfin、Immich 按这个接口接进来，视图不用改。

当前版本只有本地目录和噜噜两个来源；BFF 用 `sharp` 出图、`ffmpeg` 取视频帧和音频封面、`pdftoppm` 出 PDF 首页。

## 用到的开源项目

| 项目 | 许可证 | 用途 |
|---|---|---|
| React、Vite、Fastify | MIT | 应用骨架 |
| Tailwind CSS | MIT | 样式 |
| sharp | Apache-2.0 | 缩略图 |
| yet-another-react-lightbox | MIT | 相册大图 |
| ArtPlayer | MIT | 影视播放器 |
| TanStack Virtual | MIT | 大目录虚拟滚动 |
| marked | MIT | Markdown 预览 |
| kubai-icons-react | MIT | 图标 |
| exifr | MIT | 拍摄时间 |
| jose | MIT | 令牌处理 |
| Geist 字体 | OFL-1.1 | 西文字体 |

`ffmpeg` 和 `poppler-utils` 是容器里的系统包，独立运行。
