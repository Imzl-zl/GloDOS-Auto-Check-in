const badgeEl = document.getElementById("badge");
const timeEl = document.getElementById("time");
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

function renderResult(lastResult, settings) {
  const hour = settings?.alarmHour ?? 9;
  const minute = String(settings?.alarmMinute ?? 0).padStart(2, "0");
  footerEl.textContent = `启动时 + 每天 ${hour}:${minute} 自动签到`;

  if (!lastResult) {
    badgeEl.textContent = "未知";
    badgeEl.className = "badge muted";
    timeEl.textContent = "—";
    messageEl.textContent = "尚未签到";
    return;
  }

  badgeEl.textContent = lastResult.ok ? "成功" : "失败";
  badgeEl.className = `badge ${lastResult.ok ? "ok" : "fail"}`;
  timeEl.textContent = formatTime(lastResult.at);
  messageEl.textContent = lastResult.message || "—";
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
    const result = await chrome.runtime.sendMessage({
      type: "checkin",
      force: true,
    });
    if (result?.skipped) {
      messageEl.textContent = result.message || "已跳过";
    }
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
