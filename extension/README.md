# Railgun Auto Check-in + SenseNova Key 管理

Chrome / Edge Manifest V3 扩展：浏览器启动 + 每天 09:00 自动签到 [railgun.info](https://railgun.info)，并可批量刷新 [SenseNova](https://platform.sensenova.cn) 的 API Key。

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

## SenseNova Key 管理

弹窗下半部分按账户逐行管理：

- **新增账户**：`+ 新增账户` 添加一行（手机号 / 账户名 / 密码）；密码留空则用顶部「统一密码」
- **批量导入**：折叠区粘贴文本（每组「手机号 + 账户名」，空行分隔）一键导入
- **单独换 Key**：每行「刷新」按钮，只处理该账户
- **一键换 Key**：顶部「一键刷新全部 (N)」串行处理全部有效账户
- 结果按账户持久保存（`sensenovaKeys`），行内直接显示 `sk-…` 新 Key（点击复制）和手机号；任务在后台 service worker 执行，关弹窗不中断

每个账户串行执行：

1. OAuth2 + PKCE 登录（`platform.sensenova.cn/oauth2/auth` → `iam.sensecoreapi.cn/iam/authn/v1/auth/nova/login` → `/oauth2/token`）拿 `access_token`
2. `GET /lite/console/v1/metered/api-keys` 列出全部 `API_KEY_TYPE_TOKEN_PLAN` Key
3. `DELETE` 清空旧 Key
4. `POST` 创建新 Key，返回 `api_key_plain`（`sk-…`）

注意：若某账户触发滑块验证码（`needCaptcha`），该账户标记失败跳过，不影响其他账户。

真实链路冒烟测试：`node test/sensenova.smoke.mjs [账户序号]`（读取 `请求.txt`，会真实删/建 Key）。

## 权限

- `https://railgun.info/*`：调用签到 API
- `https://platform.sensenova.cn/*`、`https://iam.sensecoreapi.cn/*`：SenseNova 登录与 Key 管理
- `alarms`：每日定时
- `notifications`：结果通知
- `storage`：最近签到结果 / SenseNova 任务进度 / 账户密码
- `cookies`：读取 `XSRF-TOKEN`，请求头回带 `X-XSRF-TOKEN`（与网页端一致）；OAuth 流程的 cookie 由浏览器自动管理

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
