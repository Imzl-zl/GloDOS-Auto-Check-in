/**
 * Pure GLaDOS check-in response interpreter.
 * status: "success" | "already" | "error"
 */

function emptyPoints() {
  return { change: null, balance: null };
}

function toNumber(value) {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function prettyNumber(n) {
  if (n == null) return null;
  if (Number.isInteger(n)) return String(n);
  // trim trailing zeros from fixed decimals like 1.00000000
  return String(n).replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
}

/**
 * Pull today's earned points + total balance from checkin/points payloads.
 * Check-in response shape (observed):
 *   { message, list: [{ change, balance, business, ... }, ...] }
 * Points API is secondary; tolerate several field names.
 */
export function extractPoints(payload) {
  if (!payload || typeof payload !== "object") return emptyPoints();

  let change = null;
  let balance = null;

  const list = Array.isArray(payload.list)
    ? payload.list
    : Array.isArray(payload.data?.list)
      ? payload.data.list
      : null;

  if (list && list.length > 0) {
    const first = list[0] || {};
    change = toNumber(first.change ?? first.points ?? first.point);
    balance = toNumber(first.balance ?? first.total ?? first.points_balance);
  }

  if (balance == null) {
    balance = toNumber(
      payload.balance ??
        payload.points ??
        payload.point ??
        payload.data?.balance ??
        payload.data?.points ??
        payload.data?.point ??
        payload.data?.total
    );
  }

  if (change == null) {
    change = toNumber(
      payload.change ??
        payload.data?.change ??
        payload.data?.earned ??
        payload.earned
    );
  }

  return { change, balance };
}

export function withPointsMessage(message, points) {
  const parts = [];
  const base = String(message || "").trim();
  if (base) parts.push(base);

  if (points?.change != null) {
    const c = prettyNumber(points.change);
    parts.push(`本次 +${c} 积分`);
  }
  if (points?.balance != null) {
    const b = prettyNumber(points.balance);
    parts.push(`总积分 ${b}`);
  }

  return parts.join("，");
}

function errorResult(message, raw, serverMessage = null, points = emptyPoints()) {
  return {
    status: "error",
    ok: false,
    message,
    serverMessage,
    points,
    raw,
  };
}

function successResult(message, raw, serverMessage, points = emptyPoints()) {
  return {
    status: "success",
    ok: true,
    message,
    serverMessage,
    points,
    raw,
  };
}

function alreadyResult(message, raw, serverMessage, points = emptyPoints()) {
  return {
    status: "already",
    ok: true,
    message,
    serverMessage,
    points,
    raw,
  };
}

function formatCheckinReward(serverMessage) {
  const m = String(serverMessage || "");
  // e.g. "Checkin! Get 1 Day" / "Checkin! Get 0 day"
  const reward = m.match(/get\s+([-\d.]+)\s*days?/i);
  if (reward) {
    const days = reward[1];
    if (days === "0" || days === "0.0") {
      return `签到成功：今日奖励 0 天`;
    }
    return `签到成功：获得 ${days} 天`;
  }
  if (/checkin!/i.test(m)) {
    return `签到成功：${m}`;
  }
  return m ? `签到成功：${m}` : "签到成功";
}

export function interpretResponse(status, payload, rawText) {
  const points = extractPoints(payload);

  if (status === 401 || status === 403) {
    return errorResult(
      "未登录或会话失效，请先打开 glados.vip 登录",
      payload ?? rawText,
      null,
      points
    );
  }

  if (status < 200 || status >= 300) {
    return errorResult(
      `HTTP ${status}${rawText ? `: ${String(rawText).slice(0, 120)}` : ""}`,
      payload ?? rawText,
      null,
      points
    );
  }

  // Community + real API: valid session responses include `message`.
  // "Please Try Tomorrow" = already checked in today (NOT a fresh success).
  // "Checkin! Get N Day" = fresh success.
  // list[0].change / list[0].balance = earned points / total points.
  if (payload && Object.prototype.hasOwnProperty.call(payload, "message")) {
    const serverMessage = String(payload.message ?? "");

    if (/please try tomorrow/i.test(serverMessage)) {
      return alreadyResult(
        withPointsMessage("今日已签到", points),
        payload,
        serverMessage,
        points
      );
    }

    if (/login|unauthorized|未登录|失效/i.test(serverMessage)) {
      return errorResult(
        serverMessage || "未登录或会话失效",
        payload,
        serverMessage,
        points
      );
    }

    if (
      /checkin!/i.test(serverMessage) ||
      /get\s+[-\d.]+\s*days?/i.test(serverMessage) ||
      serverMessage.trim()
    ) {
      return successResult(
        withPointsMessage(formatCheckinReward(serverMessage), points),
        payload,
        serverMessage,
        points
      );
    }

    return errorResult("签到响应 message 为空", payload, serverMessage, points);
  }

  if (payload == null) {
    if (!rawText || !String(rawText).trim()) {
      return errorResult("签到响应为空，Cookie 可能失效", rawText);
    }
    return errorResult(String(rawText).slice(0, 160), rawText);
  }

  return errorResult(
    "签到失败：响应中无 message 字段，Cookie 可能失效",
    payload,
    null,
    points
  );
}

export function notificationCopy(result) {
  const message = result?.message || "未知结果";
  if (result?.status === "already") {
    return { title: "GLaDOS 今日已签到", message };
  }
  if (result?.status === "success" || (result?.ok && result?.status !== "error")) {
    return { title: "GLaDOS 签到成功", message };
  }
  return { title: "GLaDOS 签到失败", message };
}

export function badgeCopy(result) {
  if (result?.status === "already") {
    return { text: "今日已签", className: "already" };
  }
  if (result?.status === "success") {
    return { text: "签到成功", className: "ok" };
  }
  if (result?.status === "error" || result?.ok === false) {
    return { text: "失败", className: "fail" };
  }
  return { text: "未知", className: "muted" };
}
