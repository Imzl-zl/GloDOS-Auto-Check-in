/**
 * Pure Railgun (railgun.info) check-in response interpreter.
 * API shape: { code, message, points, today, list, streak, ... }
 *   code === 0    → check-in succeeded
 *   code === -2   → not logged in ("No permission")
 *   other codes   → failure; "already checked in" is one of them and is
 *                   disambiguated by the caller via GET /api/user/points
 *                   (checkedIn / checkedDates), same as the web console.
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

function listFrom(payload) {
  if (!payload || typeof payload !== "object") return null;
  if (Array.isArray(payload.list)) return payload.list;
  if (Array.isArray(payload.data?.list)) return payload.data.list;
  return null;
}

/**
 * Pull today's earned points + total balance from points/history payloads.
 * Rows look like { change, balance, business, detail }.
 * Tolerates several field names across endpoints.
 */
export function extractPoints(payload) {
  if (!payload || typeof payload !== "object") return emptyPoints();

  let change = null;
  let balance = null;

  const list = listFrom(payload);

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

/**
 * Points earned by one check-in call.
 * On POST /user/checkin, `points` is the earned amount (NOT the balance);
 * the balance only exists on list rows, so it stays null without a list
 * and the caller falls back to GET /user/points.
 */
function extractCheckinPoints(payload) {
  const list = listFrom(payload);
  const first = list && list.length > 0 ? list[0] : null;
  return {
    change:
      toNumber(first?.change ?? first?.points ?? first?.point) ??
      toNumber(payload?.points),
    balance: first
      ? toNumber(first.balance ?? first.total ?? first.points_balance)
      : null,
  };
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

/**
 * Does a GET /user/points payload show today (UTC+8 date key) as checked in?
 * Mirrors the web console: checkedIn flag, checkedDates list, or a
 * checkin history row for today.
 */
export function checkedInToday(payload, todayKey) {
  if (!payload || typeof payload !== "object" || payload.code !== 0) {
    return false;
  }
  if (payload.checkedIn === true) return true;

  const dates = payload.checkedDates ?? payload.checked_dates;
  if (Array.isArray(dates) && dates.includes(todayKey)) return true;

  const rows = Array.isArray(payload.history)
    ? payload.history
    : Array.isArray(payload.list)
      ? payload.list
      : [];
  return rows.some((e) => {
    if (!e || typeof e !== "object") return false;
    if (!/checkin/i.test(String(e.business || ""))) return false;
    if (!(Number(e.change) > 0)) return false;
    return (
      String(e.detail || "") === todayKey ||
      String(e.business || "").includes(todayKey)
    );
  });
}

export function interpretResponse(status, payload, rawText) {
  const points = extractPoints(payload);

  if (status === 401 || status === 403) {
    return errorResult(
      "未登录或会话失效，请先打开 railgun.info 登录",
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

  if (payload == null) {
    if (!rawText || !String(rawText).trim()) {
      return errorResult("签到响应为空，Cookie 可能失效", rawText);
    }
    return errorResult(String(rawText).slice(0, 160), rawText);
  }

  const code = payload.code;
  const serverMessage =
    payload.message != null && String(payload.message).trim()
      ? String(payload.message).trim()
      : null;

  if (code === -2) {
    return errorResult(
      serverMessage || "未登录或会话失效，请先打开 railgun.info 登录",
      payload,
      serverMessage,
      points
    );
  }

  if (code === 0) {
    const earned = extractCheckinPoints(payload);
    const base = serverMessage ? `签到成功：${serverMessage}` : "签到成功";
    return successResult(
      withPointsMessage(base, earned),
      payload,
      serverMessage,
      earned
    );
  }

  // Non-zero code: may be "already checked in today". The caller confirms
  // via GET /user/points + checkedInToday before reporting failure.
  return errorResult(
    serverMessage || `签到失败（code=${code}）`,
    payload,
    serverMessage,
    points
  );
}

export function notificationCopy(result) {
  const message = result?.message || "未知结果";
  if (result?.status === "already") {
    return { title: "Railgun 今日已签到", message };
  }
  if (result?.status === "success" || (result?.ok && result?.status !== "error")) {
    return { title: "Railgun 签到成功", message };
  }
  return { title: "Railgun 签到失败", message };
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
