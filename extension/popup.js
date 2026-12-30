import { badgeCopy } from "./response.js";

const badgeEl = document.getElementById("badge");
const timeEl = document.getElementById("time");
const changeEl = document.getElementById("change");
const balanceEl = document.getElementById("balance");
const messageEl = document.getElementById("message");
const btn = document.getElementById("checkinBtn");
const footerEl = document.getElementById("footer");

function formatTime(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function prettyNumber(n) {
  if (n == null || n === "") return "—";
  const num = Number(n);
  if (!Number.isFinite(num)) return String(n);
  if (Number.isInteger(num)) return String(num);
  return String(num).replace(/(\.\d*?[1-9])0+$/, "$1").replace(/\.0+$/, "");
}

function normalizeResult(lastResult) {
  if (!lastResult) return null;
  // migrate old stored results without status
  if (!lastResult.status) {
    if (lastResult.ok === false) return { ...lastResult, status: "error" };
    if (/今日已签|please try tomorrow/i.test(String(lastResult.message || ""))) {
      return { ...lastResult, status: "already" };
    }
    if (lastResult.ok) return { ...lastResult, status: "success" };
  }
  return lastResult;
}

function renderResult(lastResult, settings) {
  const hour = settings?.alarmHour ?? 9;
  const minute = String(settings?.alarmMinute ?? 0).padStart(2, "0");
  footerEl.textContent = `启动时 + 每天 ${hour}:${minute} 自动签到`;

  const result = normalizeResult(lastResult);
  if (!result) {
    badgeEl.textContent = "未知";
    badgeEl.className = "badge muted";
    timeEl.textContent = "—";
    changeEl.textContent = "—";
    balanceEl.textContent = "—";
    messageEl.textContent = "尚未签到";
    return;
  }

  const badge = badgeCopy(result);
  badgeEl.textContent = badge.text;
  badgeEl.className = `badge ${badge.className}`;
  timeEl.textContent = formatTime(result.at);
  changeEl.textContent =
    result.points?.change != null ? `+${prettyNumber(result.points.change)}` : "—";
  balanceEl.textContent = prettyNumber(result.points?.balance);
  messageEl.textContent = result.message || "—";
}

async function load() {
  const data = await chrome.storage.local.get({
    lastResult: null,
    alarmHour: 9,
    alarmMinute: 0,
  });
  renderResult(data.lastResult, data);
}

btn.addEventListener("click", async () => {
  btn.disabled = true;
  btn.textContent = "签到中…";
  try {
    await chrome.runtime.sendMessage({
      type: "checkin",
      force: true,
    });
    await load();
  } catch (err) {
    badgeEl.textContent = "失败";
    badgeEl.className = "badge fail";
    messageEl.textContent = err?.message || String(err);
  } finally {
    btn.disabled = false;
    btn.textContent = "立即签到";
  }
});

load();
