# Railgun Auto Check-in

Chrome / Edge Manifest V3 扩展：浏览器启动 + 每天 09:00 自动签到 [railgun.info](https://railgun.info)。

## 安装

1. 打开 Chrome → `chrome://extensions/`
2. 打开右上角 **开发者模式**
3. **加载已解压的扩展程序** → 选择本目录 `extension/`
4. 先在浏览器登录 https://railgun.info （保持登录态）
5. 点扩展图标 → **立即签到** 验证

Edge 同理：`edge://extensions/`。

## 行为

| 触发 | 行为 |
|------|------|
| 安装/更新扩展 | 创建每日闹钟并尝试签到 |
| 浏览器启动 | 尝试签到 |
| 每天 09:00（本地时间） | 尝试签到 |
| 弹窗「立即签到」 | 强制签到 |

- 自动签到每天最多成功记一次（本地 `lastSuccessDate`）
- **三种结果分开显示**：
  - 服务端 `Checkin! Get N Day` → 通知「签到成功」
  - 服务端 `Please Try Tomorrow` → 通知「今日已签到」（不是成功）
  - 未登录 / 网络错误 → 通知「签到失败」
- 弹窗显示 **本次积分** / **总积分**（来自签到响应 `list[0].change` / `balance`）
- **不会**读取或保存你的 Cookie 字符串；请求走浏览器会话

## 权限

- `https://railgun.info/*`：调用签到 API
- `alarms`：每日定时
- `notifications`：结果通知
- `storage`：最近签到结果
- `cookies`：读取 `XSRF-TOKEN`，请求头回带 `X-XSRF-TOKEN`（与网页端一致）

## 接口

```
POST https://railgun.info/api/user/checkin
Content-Type: application/json;charset=UTF-8
Body: {"token":"railgun.info"}
```

响应 `{code, message, points, today, list}`：`code===0` 成功；`code===-2` 未登录；
其他非 0 code 由 `GET /api/user/points`（`checkedIn`/`checkedDates`）判定是否已签。
辅助：`GET /api/user/points`、`GET /api/user/status`（`data.leftDays`）。重置时间 UTC+8 00:00。

## 排障

| 现象 | 处理 |
|------|------|
| 签到失败 / 未登录 | 打开 railgun.info 重新登录后再点立即签到 |
| 没有通知 | 检查系统通知权限、Chrome 通知设置 |
| 启动没签 | 看 popup 最近结果；当天已成功会跳过自动签到 |
