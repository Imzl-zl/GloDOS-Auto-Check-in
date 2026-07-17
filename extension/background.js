const CHECKIN_URL = "https://www.glados.vip/api/user/checkin";
const STATUS_URL = "https://www.glados.vip/api/user/status";
const ALARM_NAME = "glados-daily-checkin";
const DEFAULT_HOUR = 9;
const DEFAULT_MINUTE = 0;
const TOKEN_BODY = JSON.stringify({ token: "www.glados.vip" });

function todayLocal() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function nextAlarmWhen(hour, minute) {
  const now = new Date();
  const next = new Date();
  next.setHours(hour, minute, 0, 0);
  if (next.getTime() <= now.getTime()) {
    next.setDate(next.getDate() + 1);
  }
  return next.getTime();
}

async function getSettings() {
  const data = await chrome.storage.local.get({
    lastResult: null,
    lastSuccessDate: null,
    alarmHour: DEFAULT_HOUR,
    alarmMinute: DEFAULT_MINUTE,
  });
  return data;
}

async function ensureAlarm() {
  const { alarmHour, alarmMinute } = await getSettings();
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.alarms.create(ALARM_NAME, {
    when: nextAlarmWhen(alarmHour, alarmMinute),
    periodInMinutes: 24 * 60,
  });
}

function interpretResponse(status, payload, rawText) {
  if (status === 401 || status === 403) {
    return {
      ok: false,
      message: "未登录或会话失效，请先打开 glados.vip 登录",
      raw: payload ?? rawText,
    };
  }

  if (status < 200 || status >= 300) {
    return {
      ok: false,
      message: `HTTP ${status}${rawText ? `: ${rawText.slice(0, 120)}` : ""}`,
      raw: payload ?? rawText,
    };
  }

  // Community scripts treat presence of `message` on HTTP 200 as a valid session.
  // "Please Try Tomorrow" means already checked in today.
  if (payload && Object.prototype.hasOwnProperty.call(payload, "message")) {
    const text = String(payload.message || "");
    if (/please try tomorrow/i.test(text)) {
      return { ok: true, message: "今日已签到", raw: payload };
    }
    if (/login|unauthorized|未登录|失效/i.test(text)) {
      return {
        ok: false,
        message: text || "未登录或会话失效",
        raw: payload,
      };
    }
    return {
      ok: true,
      message: text || "签到成功",
      raw: payload,
    };
  }

  if (payload == null) {
    // Empty body with 200 is uncommon; treat as soft success only if no text.
    if (!rawText || !rawText.trim()) {
      return { ok: true, message: "签到请求已完成", raw: rawText };
    }
    return { ok: false, message: rawText.slice(0, 160), raw: rawText };
  }

  const code = payload.code ?? payload.status ?? payload.ret;
  const text = String(
    payload.msg || payload.info || (typeof payload === "string" ? payload : "")
  );

  if (code === 0 || code === "0" || code === 200 || code === "200") {
    return { ok: true, message: text || "签到成功", raw: payload };
  }

  return {
    ok: false,
    message: text || "签到失败：响应中无 message 字段，Cookie 可能失效",
    raw: payload,
  };
}

async function fetchJson(url, init) {
  const res = await fetch(url, {
    credentials: "include",
    cache: "no-store",
    ...init,
  });
  const rawText = await res.text();
  let payload = null;
  if (rawText) {
    try {
      payload = JSON.parse(rawText);
    } catch {
      payload = null;
    }
  }
  return { res, payload, rawText };
}

async function appendLeftDays(message) {
  try {
    const { res, payload } = await fetchJson(STATUS_URL, {
      method: "GET",
      headers: {
        accept: "application/json, text/plain, */*",
      },
    });
    if (!res.ok || !payload?.data) return message;
    const left = payload.data.leftDays;
    if (left == null) return message;
    const days = String(left).split(".")[0];
    return `${message}，剩余 ${days} 天`;
  } catch {
    return message;
  }
}

async function performCheckin() {
  const { res, payload, rawText } = await fetchJson(CHECKIN_URL, {
    method: "POST",
    headers: {
      accept: "application/json, text/plain, */*",
      "content-type": "application/json;charset=UTF-8",
    },
    body: TOKEN_BODY,
  });

  const result = interpretResponse(res.status, payload, rawText);
  if (result.ok) {
    result.message = await appendLeftDays(result.message);
  }
  return result;
}

async function saveResult(result) {
  const lastResult = {
    ok: result.ok,
    at: new Date().toISOString(),
    message: result.message,
    raw: result.raw,
  };
  const patch = { lastResult };
  if (result.ok) {
    patch.lastSuccessDate = todayLocal();
  }
  await chrome.storage.local.set(patch);
  return lastResult;
}

function notify(ok, message) {
  const id = `glados-${Date.now()}`;
  chrome.notifications.create(id, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: ok ? "GLaDOS 签到成功" : "GLaDOS 签到失败",
    message: message || (ok ? "今日已签到" : "未知错误"),
    priority: 1,
  });
}

/**
 * @param {{ force?: boolean, silentSkip?: boolean }} opts
 */
async function runCheckin(opts = {}) {
  const force = Boolean(opts.force);

  try {
    if (!force) {
      const { lastSuccessDate } = await getSettings();
      if (lastSuccessDate === todayLocal()) {
        return {
          skipped: true,
          ok: true,
          message: "今日已签到，自动跳过",
        };
      }
    }

    const result = await performCheckin();
    const saved = await saveResult(result);
    notify(result.ok, result.message);
    return { skipped: false, ...saved };
  } catch (err) {
    const message = err?.message || String(err);
    const saved = await saveResult({
      ok: false,
      message: `网络错误: ${message}`,
      raw: null,
    });
    notify(false, saved.message);
    return { skipped: false, ...saved };
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await ensureAlarm();
  await runCheckin({ force: false });
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureAlarm();
  await runCheckin({ force: false });
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM_NAME) return;
  await runCheckin({ force: false });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || message.type !== "checkin") {
    return false;
  }
  runCheckin({ force: Boolean(message.force) })
    .then((result) => sendResponse(result))
    .catch((err) =>
      sendResponse({
        ok: false,
        skipped: false,
        message: err?.message || String(err),
      })
    );
  return true;
});

// Keep alarm healthy if SW wakes without install/startup events
ensureAlarm().catch(() => {});
