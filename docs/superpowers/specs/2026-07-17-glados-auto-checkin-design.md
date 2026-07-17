# GLaDOS 自动签到 Chrome 扩展 — Design Spec

**Date:** 2026-07-17  
**Status:** Approved for implementation

## Goal

用户已登录 `https://www.glados.vip` 时，浏览器启动以及每天定时自动完成签到，并通过桌面通知反馈结果。

## Non-Goals

- 不抓取/不硬编码 Cookie 或账号密码
- 不实现登录流程
- 不做油猴脚本（本轮仅 Chrome 扩展）
- 不做跨设备同步 / 多账号

## Observed API (from HAR `glodos.txt`)

| Item | Value |
|------|--------|
| Method / URL | `POST https://www.glados.vip/api/user/checkin` |
| Body | `{"token":"www.glados.vip"}` |
| Content-Type | `application/json;charset=UTF-8` |
| Auth | Browser session cookies (same-origin; not present in HAR export) |
| Follow-up | `GET https://www.glados.vip/api/user/status` (optional status refresh) |

HAR 未包含 Cookie 与响应 body；扩展依赖用户在 Chrome 中已登录 GLaDOS，由浏览器自动附带 Cookie。

## Architecture

Manifest V3 service worker + popup UI。

```
Browser start / Alarm tick / Popup manual
        │
        ▼
  background.js  ── check once-per-day guard
        │
        ▼
  POST /api/user/checkin  (credentials: include)
        │
        ├── success → chrome.storage + notification
        └── fail    → chrome.storage + notification
```

### Components

| File | Responsibility |
|------|----------------|
| `extension/manifest.json` | MV3 permissions, background, popup, icons |
| `extension/background.js` | Startup + alarm + message handler; check-in logic; notifications |
| `extension/popup.html` | Minimal UI shell |
| `extension/popup.js` | Show last result; manual check-in button |
| `extension/popup.css` | Popup styles |

### Permissions

- `alarms` — daily schedule
- `notifications` — result toast
- `storage` — last result + last success date
- `host_permissions`: `https://www.glados.vip/*` — call API with cookies

## Behavior

### Triggers

1. **Browser startup:** `chrome.runtime.onStartup` → try check-in
2. **Extension install/update:** `chrome.runtime.onInstalled` → create alarm + try check-in
3. **Daily alarm:** `chrome.alarms` named `glados-daily-checkin`, default `09:00` local time (period 24h)
4. **Manual:** popup “立即签到” → `runtime.sendMessage({ type: 'checkin', force: true })`

### Once-per-day guard

- Store `lastSuccessDate` as local calendar date string `YYYY-MM-DD`
- Automatic triggers skip if `lastSuccessDate === today`
- Manual trigger always runs (force)

### Check-in request

```http
POST /api/user/checkin
Content-Type: application/json;charset=UTF-8
Body: {"token":"www.glados.vip"}
credentials: include
```

### Response handling

API response shape is not fully known from HAR. Parse defensively:

- HTTP non-2xx → failure
- JSON with common success markers (`code === 0` or `0`, or message containing 成功 / Checkin!) → success
- JSON with “already checked” style messages → treat as success (idempotent day)
- Otherwise surface `message` / raw text as failure reason

### Storage schema (`chrome.storage.local`)

```ts
{
  lastResult: {
    ok: boolean,
    at: string,          // ISO timestamp
    message: string,
    raw?: unknown
  },
  lastSuccessDate: string | null,  // YYYY-MM-DD local
  alarmHour: number,               // default 9
  alarmMinute: number              // default 0
}
```

### Notifications

- Success: title `GLaDOS 签到成功`，body = server message or “今日已签到”
- Failure: title `GLaDOS 签到失败`，body = reason (e.g. 未登录 / 网络错误)

### Popup

- Show last result time + message + ok/fail badge
- Button: 立即签到
- Note: “请先在浏览器登录 glados.vip”

## Error cases

| Case | Behavior |
|------|----------|
| Not logged in / 401-like | Fail notify: 请先登录 GLaDOS |
| Network error | Fail notify with error message |
| Already checked today (auto) | Skip silently (no notify) |
| Already checked today (manual/API) | Success path if API says already done |
| CORS / host permission missing | Fail notify |

## Testing (manual)

1. Load unpacked extension from `extension/`
2. Log in at `https://www.glados.vip`
3. Open popup → 立即签到 → expect success notification
4. Reload extension / restart browser → auto path should skip if already success today
5. Change system date or clear `lastSuccessDate` to retest auto path

## Security / Privacy

- No credentials stored by extension
- Only talks to `www.glados.vip`
- Session cookies stay in browser; extension never reads Cookie string into storage
