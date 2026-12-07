const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]!)
}

export function loginPage(error = '', next = ''): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>登录 · 架子</title>
<meta name="theme-color" content="#f7f7f8">
<style>
  :root {
    color-scheme: light dark;
    --bg: oklch(0.972 0.003 262); --card: oklch(0.995 0.002 262); --fg: oklch(0.21 0.008 262);
    --muted: oklch(0.5 0.012 262); --border: oklch(0.905 0.006 262); --primary: oklch(0.235 0.009 262);
    --primary-fg: oklch(0.985 0.002 262); --danger: oklch(0.55 0.2 18);
    --shadow: 0 1px 2px oklch(0.21 0.01 262 / .05), 0 20px 44px -10px oklch(0.21 0.01 262 / .14);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: oklch(0.205 0.006 262); --card: oklch(0.248 0.007 262); --fg: oklch(0.93 0.004 262);
      --muted: oklch(0.69 0.01 262); --border: oklch(0.32 0.008 262); --primary: oklch(0.93 0.004 262);
      --primary-fg: oklch(0.2 0.007 262); --danger: oklch(0.68 0.18 18);
      --shadow: 0 10px 28px oklch(0 0 0 / .45), 0 24px 56px -12px oklch(0 0 0 / .6);
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 24px;
    background: var(--bg); color: var(--fg);
    font: 16px/1.5 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans CJK SC', system-ui, sans-serif;
  }
  form {
    width: min(360px, 100%); background: var(--card); border: 1px solid var(--border);
    border-radius: 14px; padding: 28px; box-shadow: var(--shadow);
  }
  h1 { font-size: 20px; margin: 0 0 6px; letter-spacing: -0.01em; }
  p { margin: 0 0 20px; color: var(--muted); font-size: 14px; }
  label { display: block; font-size: 13px; color: var(--muted); margin-bottom: 6px; }
  input {
    width: 100%; font: inherit; font-size: 16px; color: var(--fg); background: transparent;
    border: 1px solid var(--border); border-radius: 10px; padding: 11px 12px; margin-bottom: 16px;
  }
  input:focus-visible { outline: 2px solid var(--fg); outline-offset: 1px; }
  button {
    width: 100%; font: inherit; font-weight: 600; font-size: 15px; cursor: pointer;
    background: var(--primary); color: var(--primary-fg); border: 0; border-radius: 10px; padding: 12px;
    min-height: 44px;
  }
  .error { color: var(--danger); font-size: 14px; margin: -6px 0 14px; }
</style>
</head>
<body>
<form method="post" action="/login">
  ${next ? `<input type="hidden" name="next" value="${escapeHtml(next)}">` : ''}
  <h1>架子</h1>
  <p>相册、文件、音乐、影视，都在这一个地方。</p>
  <label for="token">访问口令</label>
  <input id="token" name="token" type="password" autocomplete="current-password" autofocus required>
  ${error ? `<div class="error">${escapeHtml(error)}</div>` : ''}
  <button type="submit">进去</button>
</form>
</body>
</html>`
}
