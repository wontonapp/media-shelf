# 加一个来源

四个视图只认 `MediaSourceAdapter`（`packages/adapter-core/src/index.ts`）。新的来源（WebDAV、Subsonic、Jellyfin、Immich……）实现这个接口，BFF 注册进去，前端自动出现来源切换和按能力显隐的按钮。

## 契约

- `list` / `getItem`：返回 `MediaItem`。`id` 必须在来源内唯一且稳定，`path` 以 `/` 开头。分页用 `cursor`，不要一次全吐。
- `openStream(id, range)`：返回可读流、总长度和 MIME。`range` 越界抛 `MediaError(416)`，id 不存在抛 `404`。
- `getThumbnail?(item, size)`：来源自带缩略图时实现；返回原始字节即可，BFF 统一缩放和缓存。视频帧、音频封面、PDF 首页由 BFF 用 ffmpeg / pdfjs 兜底。
- `localPath?(id)`：来源就在本机时返回真实路径，BFF 可以直接把文件交给 ffmpeg/pdfjs，不用先拷贝。
- `subtitles?` / `getSubtitle?`：外挂字幕。
- `search?` / `upload?` / `mkdir?` / `rename?` / `remove?`：只有 `capabilities` 为真时前端才显示对应操作。
- 所有方法接 `AbortSignal`，超时要真的中断上游请求。

适配器只认自己的上游协议，不碰 HTTP 细节、不做 URL 签名。签名 URL 由 BFF 注入的 `MediaUrls` 生成，浏览器拿到的是 `/m/…`，长期令牌不会进页面。

## 能力声明

`capabilities` 决定界面：

| 键 | 为 true 时 |
|---|---|
| `browseTree` | 文件视图可用 |
| `flatTimeline` | 相册/音乐/影视可以跨目录铺开 |
| `search` | 显示搜索框 |
| `rangeStream` | 播放器可以拖动，否则只能顺序看 |
| `thumbnails` | 请求缩略图 |
| `write` | 显示上传、新建、改名、删除 |
| `musicMetadata` | 按专辑/歌手聚合（下一版） |

声明了就要做到；做不到的请求回 `400` 也算违约。

## 测试

`packages/adapter-core/src/contract.ts` 里的 `runAdapterContract` 覆盖列目录、翻页、排序、过滤、Range、缩略图、路径不存在、递归时间线。外来来源参照 `apps/bff/test/fake-lulu.ts` 起一个假上游，然后：

```ts
runAdapterContract('my-source', myCase)
if (write) runWriteContract('my-source', myCase)
```

## 注册

在 `apps/bff/src/sources.ts` 里按配置构造，`id` 用稳定短名。需要凭据时实现 `LuluTokenProvider` 同款接口：每次请求取一次令牌，401 时刷新一次再重试。
