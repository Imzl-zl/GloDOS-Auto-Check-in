# Railgun Auto Check-in

Chrome / Edge Manifest V3 扩展：在你已登录 [railgun.info](https://railgun.info) 的前提下，**浏览器启动**和**每天 09:00** 自动签到，并弹出桌面通知。

> 不读取、不保存 Cookie 字符串；请求走浏览器会话（`credentials: "include"`）。

## 功能

| 触发 | 行为 |
|------|------|
| 安装 / 更新扩展 | 创建每日闹钟并尝试签到 |
| 浏览器启动 | 自动签到 |
| 每天 09:00（本地时间） | 自动签到 |
| 弹窗「立即签到」 | 强制签到 |

- 自动路径每天最多记一次成功（本地 `lastSuccessDate`）
- **区分三种结果**：`签到成功` / `今日已签到` / `失败`（不会把「已签过」显示成成功）
- 显示 **本次积分**（`list[0].change`）和 **总积分**（`list[0].balance`，必要时回退 `/api/user/points`）
- 成功 / 已签到 / 失败都会桌面通知（标题不同）
- 成功或已签到后会再请求 `/api/user/status`，在通知里附带剩余天数

## 安装

1. 克隆本仓库，或下载 ZIP 解压
2. Chrome 打开 `chrome://extensions/`（Edge：`edge://extensions/`）
3. 打开右上角 **开发者模式**
4. **加载已解压的扩展程序** → 选择仓库里的 `extension/` 目录
5. 先在浏览器登录 https://railgun.info
6. 点扩展图标 → **立即签到** 验证

## 目录结构

```
extension/                 # 可直接加载的扩展
  manifest.json
  background.js
  popup.html / popup.js / popup.css
  icons/
  README.md
test/                       # response.js 纯逻辑测试（node test/response.test.mjs）
```

## 签到接口

来自前端 JS 分析（`/console/points` 每日签到组件）：

```http
POST https://railgun.info/api/user/checkin
Content-Type: application/json;charset=UTF-8

{"token":"railgun.info"}
```

响应为 `{code, message, points, today, list, ...}`：

- `code === 0`：签到成功，`points` 为本次所得积分，`list[0].balance` 为总积分
- `code === -2`：未登录（`No permission`）
- 其他非 0 code：失败；「今日已签过」也是非 0 code，扩展会再请求
  `GET /api/user/points`，根据 `checkedIn` / `checkedDates` / 历史记录判定为「今日已签到」

辅助接口：`GET /api/user/points`（积分余额 / 签到状态）、`GET /api/user/status`
（`data.leftDays` 剩余天数）。每日重置为 UTC+8 00:00。

所有 `/api` 请求需带 `X-XSRF-TOKEN` 头（值为 `XSRF-TOKEN` cookie），扩展通过
`chrome.cookies` 读取注入，与网页端 axios 行为一致。

## 权限说明

| 权限 | 用途 |
|------|------|
| `https://railgun.info/*` | 调用签到 / 状态 API |
| `alarms` | 每日定时 |
| `notifications` | 结果通知 |
| `cookies` | 读取 `XSRF-TOKEN` 以便请求头带 `X-XSRF-TOKEN`（与网页端 axios 一致） |
| `storage` | 最近签到结果 |

## 排障

| 现象 | 处理 |
|------|------|
| 签到失败 / 未登录 | 打开 railgun.info 重新登录后再点「立即签到」 |
| 没有通知 | 检查系统与浏览器通知权限 |
| 启动没有再签 | 当天已成功会跳过自动签到；可看弹窗最近结果 |

## License

MIT
