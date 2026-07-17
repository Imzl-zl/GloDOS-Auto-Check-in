import {
  interpretResponse,
  notificationCopy,
} from "./response.js";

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
  return chrome.storage.local.get({
    lastResult: null,
    lastSuccessDate: null,
    alarmHour: DEFAULT_HOUR,
    alarmMinute: DEFAULT_MINUTE,
  });
}

async function ensureAlarm() {
  const { alarmHour, alarmMinute } = await getSettings();
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.alarms.create(ALARM_NAME, {
    when: nextAlarmWhen(alarmHour, alarmMinute),
    periodInMinutes: 24 * 60,
  });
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
    status: result.status,
    ok: result.ok,
    at: new Date().toISOString(),
    message: result.message,
    serverMessage: result.serverMessage ?? null,
    raw: result.raw,
  };
  const patch = { lastResult };
  // both fresh success and already-checked count as "done for today"
  if (result.ok) {
    patch.lastSuccessDate = todayLocal();
  }
  await chrome.storage.local.set(patch);
  return lastResult;
}

function notify(result) {
  const copy = notificationCopy(result);
  const id = `glados-${Date.now()}`;
  chrome.notifications.create(id, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: copy.title,
    message: copy.message || "未知结果",
    priority: 1,
  });
}

/**
 * @param {{ force?: boolean }} opts
 */
async function runCheckin(opts = {}) {
  const force = Boolean(opts.force);

  try {
    if (!force) {
      const { lastSuccessDate } = await getSettings();
      if (lastSuccessDate === todayLocal()) {
        return {
          skipped: true,
          status: "already",
          ok: true,
          message: "今日已签到，自动跳过",
        };
      }
    }

    const result = await performCheckin();
    const saved = await saveResult(result);
    notify(result);
    return { skipped: false, ...saved };
  } catch (err) {
    const message = err?.message || String(err);
    const saved = await saveResult({
      status: "error",
      ok: false,
      message: `网络错误: ${message}`,
      serverMessage: null,
      raw: null,
    });
    notify(saved);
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
        status: "error",
        ok: false,
        skipped: false,
        message: err?.message || String(err),
      })
    );
  return true;
});

// Keep alarm healthy if SW wakes without install/startup events
ensureAlarm().catch(() => {});
