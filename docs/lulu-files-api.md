# 噜噜文件接口（媒体读取用）

`media-shelf` 只经 HTTP 调噜噜，不共享数据库。噜噜侧按本文实现即可；`apps/bff/src/adapters/lulu-files.ts` 是唯一消费者，`apps/bff/test/fake-lulu.ts` 是可执行的参考实现。

## 鉴权

两种令牌都放在 `Authorization: Bearer <token>`：

- **应用令牌**：15 分钟、`aud` 为 `media-shelf` 的非对称签名 JWT。页面在噜噜里打开时由外壳 `zing.use('auth').getToken()` 提供，后端用 `POST /api/auth/app-token` 交换。
- **服务端令牌**：长期、给独立部署用，等同噜噜的 API key。

令牌缺失、过期、`aud` 不符一律 `401`。文件接口只返回令牌所属用户自己的文件。

### `GET /.well-known/jwks.json`

公开的验签公钥。`Ed25519`（或 `RS256`），形如：

```json
{ "keys": [{ "kty": "OKP", "crv": "Ed25519", "x": "…", "kid": "k1", "use": "sig", "alg": "EdDSA" }] }
```

### `POST /api/auth/app-token`

调用方带用户身份令牌，换取 `{ audience }` 指定的应用令牌：

```json
{ "audience": "media-shelf" }
```

响应 `200`：

```json
{ "token": "<jwt>", "expiresIn": 900 }
```

`expiresIn` 秒。载荷至少含 `{ iss: "lulu", aud, sub, exp }`。

## 条目

```ts
interface FileItem {
  id: string                 // 用户内唯一、稳定
  parentId: string | null    // 根为 null
  path: string               // 以 / 开头；用于显示和相对路径
  name: string
  kind: 'folder' | 'image' | 'video' | 'audio' | 'document' | 'other'
  mime: string
  bytes: number
  createdAt: number          // epoch ms
  updatedAt: number
  takenAt?: number
  width?: number
  height?: number
  durationSec?: number
  audioMeta?: { title?: string; artist?: string; album?: string; trackNo?: number }
  videoMeta?: { subtitles?: Array<{ label: string; lang: string; url: string }> }
  origin?: 'upload' | 'agent' | 'gen-studio' | 'breeze-voice' | 'external'
}
```

## 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/files?parentId=&recursive=1&kinds=image,video&sortBy=&sortOrder=&cursor=&limit=` | 列目录；不带 `parentId` 是根。`recursive=1` 合并子目录。`sortBy` 取 `name`/`updatedAt`/`takenAt`/`bytes`，`sortOrder` 取 `asc`/`desc`，默认 `name asc`。`limit` 默认 100、上限 500。 |
| `GET` | `/api/files/:id` | 单个条目 |
| `GET` | `/api/files/:id/content` | 原文件；支持单段 `Range: bytes=a-b`，回 `206` 和 `Content-Range`，越界 `416` |
| `GET` | `/api/files/:id/thumb?size=sm\|md\|lg` | 缩略图；`sm`/`md`/`lg` 约 240/640/1280 宽 |
| `GET` | `/api/files/:id/subtitle/:ref` | 外挂字幕原文（SRT 或 VTT） |
| `GET` | `/api/files/search?q=&limit=` | 按名字搜 |
| `POST` | `/api/files` | `multipart/form-data`：`parentId` 字段、`file` 文件；冲突 `409` |
| `POST` | `/api/files/mkdir` | `{ parentId, name }`；冲突 `409` |
| `PATCH` | `/api/files/:id` | `{ name }` |
| `DELETE` | `/api/files/:id` | 目录递归删 |

列表响应：

```json
{ "items": [FileItem], "nextCursor": "…", "total": 42 }
```

`nextCursor` 有值就表示还有下一页，原样传回。`total` 可省。

`videoMeta.subtitles[].url` 可以是完整 URL，也可以只是同目录下的文件名/引用；后者由 `subtitle` 接口解析。完整 URL 必须和 `LULU_URL` 同源**并且**出现在该条目的 `videoMeta.subtitles` 里，跨源一律 `400`（BFF 不代抓外链）；重定向按失败处理，不跟随。

## 错误

```json
{ "error": "not_found", "message": "人话" }
```

`400`/`404`/`409`/`416`/`401` 之外一律按上游故障处理。`message` 会原样显示给用户，写清楚哪一步不行。

## 能力

当前媒体端把噜噜来源标成可写、可搜、可缩略图、可按时间线铺开。噜噜暂不支持的能力，把对应请求回 `400` 即可，媒体端会按 `capabilities` 隐藏按钮。
