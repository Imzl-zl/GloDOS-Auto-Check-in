import {
  interpretResponse,
  notificationCopy,
  extractPoints,
  checkedInToday,
  withPointsMessage,
} from "./response.js";
import {
  refreshAccountKey,
  SenseNovaError,
} from "./sensenova.js";

const SITE_ORIGIN = "https://railgun.info";
const CHECKIN_URL = `${SITE_ORIGIN}/api/user/checkin`;
const POINTS_URL = `${SITE_ORIGIN}/api/user/points`;
const STATUS_URL = `${SITE_ORIGIN}/api/user/status`;
// The web console posts { token: window.location.hostname }
const TOKEN_BODY = JSON.stringify({ token: "railgun.info" });
const ALARM_NAME = "railgun-daily-checkin";
const LEGACY_ALARM_NAME = "glados-daily-checkin";
const DEFAULT_HOUR = 9;
const DEFAULT_MINUTE = 0;

// Server resets the daily check-in at 00:00 UTC+8
function todayKey() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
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
  await chrome.alarms.clear(LEGACY_ALARM_NAME);
  await chrome.alarms.create(ALARM_NAME, {
    when: nextAlarmWhen(alarmHour, alarmMinute),
    periodInMinutes: 24 * 60,
  });
}

// The site sets an XSRF-TOKEN cookie; its axios client echoes it back as
// X-XSRF-TOKEN on every /api request. Mirror that here.
async function xsrfToken() {
  const cookie = await chrome.cookies.get({
    url: SITE_ORIGIN,
    name: "XSRF-TOKEN",
  });
  return cookie?.value || null;
}

async function fetchJson(url, init) {
  const token = await xsrfToken();
  const headers = { ...(init?.headers || {}) };
  if (token) headers["X-XSRF-TOKEN"] = token;
  const res = await fetch(url, {
    credentials: "include",
    cache: "no-store",
    ...init,
    headers,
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

async function fetchLeftDays() {
  try {
    const { res, payload } = await fetchJson(STATUS_URL, {
      method: "GET",
      headers: { accept: "application/json, text/plain, */*" },
    });
    if (!res.ok || payload?.code !== 0 || !payload?.data) return null;
    const left = payload.data.leftDays;
    if (left == null) return null;
    return String(left).split(".")[0];
  } catch {
    return null;
  }
}

/**
 * Fallback when checkin list has no balance.
 * Prefer checkin list; only fill missing fields.
 */
async function fetchPointsFallback(existing) {
  const points = {
    change: existing?.change ?? null,
    balance: existing?.balance ?? null,
  };
  if (points.balance != null) return points;

  try {
    const { res, payload } = await fetchJson(POINTS_URL, {
      method: "GET",
      headers: { accept: "application/json, text/plain, */*" },
    });
    if (!res.ok || payload?.code !== 0) return points;
    const extra = extractPoints(payload);
    if (points.change == null) points.change = extra.change;
    if (points.balance == null) points.balance = extra.balance;
  } catch {
    // ignore points API failures
  }
  return points;
}

function composeMessage(baseMessage, leftDays, points) {
  let msg = baseMessage;
  // strip any previous points suffix from interpretResponse; rebuild with final points
  // interpretResponse already embeds points; rebuild from status parts carefully:
  // prefer: base without points → leftDays → points
  // Since interpretResponse already called withPointsMessage, re-run cleanly from server-less base.
  // Callers pass a base that may already include points; strip known point suffixes.
  msg = String(msg || "")
    .replace(/，本次 \+[^，]+积分/g, "")
    .replace(/，总积分 [^，]+/g, "")
    .replace(/，剩余 \d+ 天/g, "");

  if (leftDays != null) {
    msg = `${msg}，剩余 ${leftDays} 天`;
  }
  return withPointsMessage(msg, points);
}

async function fetchPointsState() {
  try {
    const { res, payload } = await fetchJson(POINTS_URL, {
      method: "GET",
      headers: { accept: "application/json, text/plain, */*" },
    });
    if (!res.ok || !payload || payload.code !== 0) return null;
    return payload;
  } catch {
    return null;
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

  let result = interpretResponse(res.status, payload, rawText);

  // A non-zero code is also how the API reports "already checked in".
  // The web console disambiguates via GET /user/points; do the same.
  if (
    result.status === "error" &&
    payload &&
    typeof payload.code === "number" &&
    payload.code !== 0 &&
    payload.code !== -2
  ) {
    const state = await fetchPointsState();
    if (state && checkedInToday(state, todayKey())) {
      const points = extractPoints(state);
      result = {
        status: "already",
        ok: true,
        message: withPointsMessage("今日已签到", points),
        serverMessage: result.serverMessage,
        points,
        raw: payload,
      };
    }
  }

  if (result.ok) {
    const [leftDays, points] = await Promise.all([
      fetchLeftDays(),
      fetchPointsFallback(result.points),
    ]);
    result.points = points;
    result.message = composeMessage(result.message, leftDays, points);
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
    points: result.points ?? { change: null, balance: null },
    raw: result.raw,
  };
  const patch = { lastResult };
  // both fresh success and already-checked count as "done for today"
  if (result.ok) {
    patch.lastSuccessDate = todayKey();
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
      if (lastSuccessDate === todayKey()) {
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
      points: { change: null, balance: null },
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

// ---------------- SenseNova key refresh ----------------

const SENSENOVA_JOB_KEY = "sensenovaJob";
const SENSENOVA_KEYS_KEY = "sensenovaKeys";
const SENSENOVA_ACCOUNTS_KEY = "sensenovaAccounts";

async function setSensenovaJob(patch) {
  const job = (await chrome.storage.local.get(SENSENOVA_JOB_KEY))[SENSENOVA_JOB_KEY] || {};
  await chrome.storage.local.set({
    [SENSENOVA_JOB_KEY]: { ...job, ...patch },
  });
}

async function recordSensenovaResult(entry) {
  const data = await chrome.storage.local.get(SENSENOVA_KEYS_KEY);
  const map = data[SENSENOVA_KEYS_KEY] || {};
  map[entry.account] = {
    phone: entry.phone,
    status: entry.status,
    key: entry.key || null,
    message: entry.message || null,
    at: new Date().toISOString(),
  };
  await chrome.storage.local.set({ [SENSENOVA_KEYS_KEY]: map });
}

async function runSensenovaRefresh(accounts, password, persistAccounts = true) {
  const results = [];
  if (persistAccounts) {
    await chrome.storage.local.set({ [SENSENOVA_ACCOUNTS_KEY]: accounts });
  }
  await setSensenovaJob({
    status: "running",
    total: accounts.length,
    done: 0,
    results,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  });

  for (const acc of accounts) {
    const entry = { phone: acc.phone, account: acc.account, status: "pending" };
    results.push(entry);
    await setSensenovaJob({ results: [...results] });
    try {
      const r = await refreshAccountKey({
        ...acc,
        password: acc.password || password,
      });
      entry.status = "ok";
      entry.key = r.key;
      entry.deleted = r.deleted;
    } catch (err) {
      entry.status = "error";
      entry.message =
        err instanceof SenseNovaError
          ? `${err.reason ? `[${err.reason}] ` : ""}${err.message}`
          : err?.message || String(err);
    }
    await recordSensenovaResult(entry);
    await setSensenovaJob({ done: results.filter((r) => r.status !== "pending").length, results: [...results] });
  }

  const okCount = results.filter((r) => r.status === "ok").length;
  await setSensenovaJob({
    status: "done",
    finishedAt: new Date().toISOString(),
  });
  chrome.notifications.create(`sensenova-${Date.now()}`, {
    type: "basic",
    iconUrl: "icons/icon128.png",
    title: "SenseNova Key 刷新完成",
    message: `${okCount}/${results.length} 个账户成功`,
    priority: 1,
  });
  return { okCount, total: results.length, results };
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "sensenova-refresh") {
    const accounts = Array.isArray(message.accounts) ? message.accounts : [];
    const password = String(message.password || "");
    if (!accounts.length || !password) {
      sendResponse({ ok: false, message: "缺少账户列表或密码" });
      return false;
    }
    // read-modify-write guard: refuse to start a second concurrent job
    chrome.storage.local
      .get(SENSENOVA_JOB_KEY)
      .then((data) => {
        const job = data[SENSENOVA_JOB_KEY];
        if (job?.status === "running") {
          sendResponse({ ok: false, message: "已有任务进行中" });
          return;
        }
        runSensenovaRefresh(accounts, password, message.persistAccounts !== false)
          .then((r) => sendResponse({ ok: true, ...r }))
          .catch((err) =>
            sendResponse({ ok: false, message: err?.message || String(err) })
          );
      });
    return true;
  }

  if (message.type !== "checkin") {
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
