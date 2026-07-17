# GloDOS Auto Check-in

Chrome / Edge Manifest V3 扩展：在你已登录 [glados.vip](https://www.glados.vip) 的前提下，**浏览器启动**和**每天 09:00** 自动签到，并弹出桌面通知。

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
5. 先在浏览器登录 https://www.glados.vip
6. 点扩展图标 → **立即签到** 验证

## 目录结构

```
extension/                 # 可直接加载的扩展
  manifest.json
  background.js
  popup.html / popup.js / popup.css
  icons/
  README.md
docs/superpowers/          # 设计说明
```

## 签到接口

来自浏览器 Network 抓包（HAR）：

```http
POST https://www.glados.vip/api/user/checkin
Content-Type: application/json;charset=UTF-8

{"token":"www.glados.vip"}
```

## 权限说明

| 权限 | 用途 |
|------|------|
| `https://www.glados.vip/*` | 调用签到 / 状态 API |
| `alarms` | 每日定时 |
| `notifications` | 结果通知 |
| `storage` | 最近签到结果 |

## 排障

| 现象 | 处理 |
|------|------|
| 签到失败 / 未登录 | 打开 glados.vip 重新登录后再点「立即签到」 |
| 没有通知 | 检查系统与浏览器通知权限 |
| 启动没有再签 | 当天已成功会跳过自动签到；可看弹窗最近结果 |

## License

MIT
