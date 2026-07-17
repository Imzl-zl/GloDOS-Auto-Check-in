/**
 * Pure GLaDOS check-in response interpreter.
 * status: "success" | "already" | "error"
 */

function errorResult(message, raw, serverMessage = null) {
  return {
    status: "error",
    ok: false,
    message,
    serverMessage,
    raw,
  };
}

function successResult(message, raw, serverMessage) {
  return {
    status: "success",
    ok: true,
    message,
    serverMessage,
    raw,
  };
}

function alreadyResult(message, raw, serverMessage) {
  return {
    status: "already",
    ok: true,
    message,
    serverMessage,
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
  if (status === 401 || status === 403) {
    return errorResult(
      "未登录或会话失效，请先打开 glados.vip 登录",
      payload ?? rawText
    );
  }

  if (status < 200 || status >= 300) {
    return errorResult(
      `HTTP ${status}${rawText ? `: ${String(rawText).slice(0, 120)}` : ""}`,
      payload ?? rawText
    );
  }

  // Community + real API: valid session responses include `message`.
  // "Please Try Tomorrow" = already checked in today (NOT a fresh success).
  // "Checkin! Get N Day" = fresh success.
  if (payload && Object.prototype.hasOwnProperty.call(payload, "message")) {
    const serverMessage = String(payload.message ?? "");

    if (/please try tomorrow/i.test(serverMessage)) {
      return alreadyResult("今日已签到", payload, serverMessage);
    }

    if (/login|unauthorized|未登录|失效/i.test(serverMessage)) {
      return errorResult(
        serverMessage || "未登录或会话失效",
        payload,
        serverMessage
      );
    }

    if (/checkin!/i.test(serverMessage) || /get\s+[-\d.]+\s*days?/i.test(serverMessage)) {
      return successResult(
        formatCheckinReward(serverMessage),
        payload,
        serverMessage
      );
    }

    // Other non-empty messages with HTTP 200: treat as success but keep server text.
    if (serverMessage.trim()) {
      return successResult(
        formatCheckinReward(serverMessage),
        payload,
        serverMessage
      );
    }

    return errorResult("签到响应 message 为空", payload, serverMessage);
  }

  if (payload == null) {
    if (!rawText || !String(rawText).trim()) {
      return errorResult("签到响应为空，Cookie 可能失效", rawText);
    }
    return errorResult(String(rawText).slice(0, 160), rawText);
  }

  return errorResult(
    "签到失败：响应中无 message 字段，Cookie 可能失效",
    payload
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
