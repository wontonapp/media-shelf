# 架子

一个应用，四个视图：相册、文件、音乐、影视。它们只是同一个来源的四种看法——照片按时间排，文件夹按目录走，音乐能一直播，影视记住看到哪。

单独部署就能用，也可以接噜噜的文件。

## 装上

需要 Docker 和 Docker Compose。

```bash
cp .env.example .env
# 改 .env：MEDIA_DIR 指向你的照片目录，自己设一个 AUTH_TOKEN
docker compose up -d
```

打开 `http://<这台机器>:3760`，输入 `AUTH_TOKEN` 里的口令。不设口令服务不会启动，免得一装好就是公开的。

第一次进来没有内容时，每个页面会告诉你去哪放东西。文件页可以拖拽上传。

## 配置

| 键 | 默认 | 说明 |
|---|---|---|
| `PORT` | `3760` | 对外端口 |
| `MEDIA_DIR` | `./media` | 要浏览的目录，容器挂到 `/media` |
| `MEDIA_LABEL` | `我的文件` | 来源的显示名 |
| `LOCAL_READONLY` | 空 | 设 `1` 后只能看和下载；愿意的话把 compose 里的挂载改成 `:ro` |
| `AUTH_MODE` | `token` | `token`（一个共同口令）、`oidc`（由噜噜登录）；`none` 只适合完全可信的本机 |
| `AUTH_TOKEN` | 空 | `token` 模式必填，至少 8 位，不能用示例占位口令 |
| `SIGNING_SECRET` | 随机 | 媒体链接签名密钥，至少 32 个字节；不固定的话重启后正在播的链接会失效 |
| `OIDC_ISSUER`、`OIDC_AUDIENCE`、`OIDC_JWKS_URL` | 空 | `oidc` 模式必填，用噜噜的 JWKS 验签 |
| `TRUST_PROXY` | 空 | 在反向代理后面时设 `1`，Cookie 的 Secure 才看 `X-Forwarded-Proto` |
| `DATA_DIR` | `./data` | 缩略图和缓存 |
| `MAX_UPLOAD_MB` | `8192` | 单个上传上限 |
| `THUMB_MAX_SOURCE_MB` | `300` | 超过这个大小的原图不生成缩略图 |
| `LULU_URL` | 空 | 噜噜地址，配了就有噜噜来源 |
| `LULU_TOKEN_MODE` | `service` | `service`、`request` 或 `exchange` |
| `LULU_SERVICE_TOKEN` | 空 | `service` 模式的服务端令牌 |
| `PUBLIC_ORIGIN` | 空 | 反代后的外部地址；留空用相对路径 |

### 接噜噜

在噜噜里打开时，页面通过 `zing.use('auth')` 拿一个 15 分钟、只给本应用的令牌，随请求交给后端；`LULU_TOKEN_MODE=exchange` 时后端还会拿它去换应用令牌。脱离噜噜单独部署时，用 `LULU_SERVICE_TOKEN`（`service` 模式）。

要由噜噜账号登录就把 `AUTH_MODE` 设成 `oidc`：后端用 `jose` 从 `OIDC_JWKS_URL` 取公钥，只认 `EdDSA`/`RS256`，并校验 `iss`、`aud`、`exp`。`<img>`、`<video>` 带不了请求头，列表会把服务端短期票据写进签名媒体链接，票据 15 分钟到 1 小时就失效。

噜噜侧要提供两个接口，契约写在 [`docs/lulu-files-api.md`](docs/lulu-files-api.md)。在那之前可以用假噜噜服务测（见测试）。

## 用起来

- **相册**：按拍摄时间分天，点开是大图，可以双指放大、左右滑。视频在相册里也能直接播。
- **文件**：目录、搜索、预览、下载、上传、新建目录、改名、删除。PDF、Markdown、文本能直接看。
- **音乐**：一直响。切页面、切到后台都不停，锁屏上能上一首下一首。
- **影视**：海报墙，续播，外挂字幕，倍速，画中画。

手机用浏览器打开后可以“添加到主屏幕”，像原生应用一样全屏运行。右上角可以在跟随系统、亮色、暗色之间切换。

## 安全

- 默认要求口令；口令只存在服务端的签名 Cookie 里，接口也认 `Authorization: Bearer <口令>`（只在 `token` 模式生效，`oidc` 模式的旧口令不会绕过噜噜登录）。`SIGNING_SECRET` 留空会随机生成，不会拿空字符串签名。
- 缩略图链接 5 分钟、原片和字幕链接 6 小时就过期，都是单文件签名；长期令牌不会出现在 `<img>`、`<video>` 的地址里。噜噜的用户令牌另走服务端票据。
- 路径沙箱拒绝 `..`，`//`、`/.`、`/..`、`/子目录/..` 都按根目录处理；列目录时不跟随指到根目录外的符号链接，改名和删除只作用于链接本身。来源根目录不能改名或删除。
- `LOCAL_READONLY=1` 时上传、新建、改名、删除在接口层直接 403，不只是藏按钮。
- Markdown 预览经 DOMPurify 净化；媒体流带 `Content-Security-Policy: sandbox`，SVG/HTML 一律按附件下载（PDF 保留内联，否则浏览器查看器不工作）。
- 噜噜字幕只代抓「同源且在条目字幕列表里」的地址，跨源/内网链接一律 400。
- 口令登录和 Bearer 猜错 15 分钟内最多各 10 次；登录跳转只接受同源路径。
- 默认不加密；放到公网前面请套一层 HTTPS 反向代理，并设 `TRUST_PROXY=1`。

## 开发

```bash
npm install
npm run dev        # 前端 3760，后端 3761，vite 自动转发 /api
npm test           # 适配器契约 + 后端行为测试
npm run lint && npm run typecheck && npm run build
```

开发时用 `AUTH_MODE=none MEDIA_ROOT=/path/to/test npm run dev`，后端在 3761。

`npm run smoke:ui` 会真的建目录、上传、改名、删除，再放一遍音乐和影视，并检查灯箱能开。`npm run fps` 在 1000 张图的目录里滚 6 秒报帧率。`npm run shots` 出手机/桌面的亮暗截图，`SHOTS` 指定输出目录。三个脚本都用 Playwright 的 Chromium，也可用 `CHROME` 指到本机浏览器。

### 结构

```
packages/adapter-core   来源契约、类型、契约测试套
apps/bff                Fastify：登录、来源、Range、签名链接、缩略图
apps/web                React 前端：四个视图、播放器、PWA
docs/                   噜噜文件接口、加来源的方法
```

加一个来源 = 实现 `MediaSourceAdapter`（`packages/adapter-core/src/index.ts`），跑通 `runAdapterContract`，细则见 [`docs/sources.md`](docs/sources.md)。WebDAV、Subsonic、Jellyfin、Immich 按这个接口接进来，视图不用改。

当前版本只有本地目录和噜噜两个来源；BFF 用 `sharp` 出图、`pdfjs-dist` 出 PDF 首页、`ffmpeg` 取视频帧和音频封面。

## 用到的开源项目

| 项目 | 许可证 | 用途 |
|---|---|---|
| React、Vite、Fastify | MIT | 应用骨架 |
| Tailwind CSS | MIT | 样式 |
| sharp | Apache-2.0 | 缩略图 |
| pdfjs-dist | Apache-2.0 | PDF 首页 |
| @napi-rs/canvas | MIT | PDF 画布 |
| DOMPurify | MPL-2.0 或 Apache-2.0 | Markdown 净化 |
| ffmpeg | LGPL-3.0-or-later | 视频帧、音频封面 |
| music-metadata | MIT | 音频标签 |
| libvips（sharp 内置） | LGPL-3.0-or-later | 图像缩放 |
| yet-another-react-lightbox | MIT | 相册大图 |
| ArtPlayer | MIT | 影视播放器 |
| TanStack Virtual | MIT | 大目录虚拟滚动 |
| marked | MIT | Markdown 预览 |
| kubai-icons-react | MIT | 图标 |
| exifr | MIT | 拍摄时间 |
| jose | MIT | 令牌处理 |
| Geist 字体 | OFL-1.1 | 西文字体 |

`ffmpeg` 是镜像里单独下载的 LGPL 编译版（不带 `--enable-gpl`），许可证随二进制留在 `/opt/ffmpeg/LICENSE.txt`。PDF 用 npm 包 `pdfjs-dist`，不再安装 GPL 的 `poppler-utils`。
