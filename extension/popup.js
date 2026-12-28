import { badgeCopy } from "./response.js";
import { parseAccountList } from "./sensenova.js";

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

// ---------------- SenseNova key refresh ----------------
const snPasswordEl = document.getElementById("snPassword");
const snAllBtn = document.getElementById("snAllBtn");
const snAddBtn = document.getElementById("snAddBtn");
const snSearchEl = document.getElementById("snSearch");
const snImportEl = document.getElementById("snImport");
const snImportBtn = document.getElementById("snImportBtn");
const snStatusEl = document.getElementById("snStatus");
const snRowsEl = document.getElementById("snRows");

// snAccounts: [{phone, account, password?}] — password empty means "use unified"
let snAccounts = [];
let snJob = null;
let snKeys = {};
let snJobRunning = false;
let snStructureDirty = true;

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtTime(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return "";
  }
}

function liveResultFor(account) {
  if (!snJob || !Array.isArray(snJob.results)) return null;
  return snJob.results.find((r) => r.account === account) || null;
}

function rowState(account) {
  const live = liveResultFor(account);
  if (live && snJobRunning) return live;
  const saved = snKeys[account];
  if (saved) {
    return {
      status: saved.status === "ok" ? "ok" : "error",
      key: saved.key,
      message: saved.message,
      at: saved.at,
    };
  }
  return null;
}

function statusBadgeHtml(status) {
  if (status === "ok") return '<span class="badge ok">成功</span>';
  if (status === "error") return '<span class="badge fail">失败</span>';
  if (status === "pending" || status === "running")
    return '<span class="badge muted">进行中</span>';
  return "";
}

function footHtml(account, idx) {
  const st = rowState(account);
  const badge = statusBadgeHtml(st?.status);


  let result = "";
  if (st?.status === "ok" && st.key) {
    result = `<div class="sn-result">
      <div class="sn-key" title="点击复制">${escapeHtml(st.key)}</div>
      <button class="sn-copy-btn" data-copykey="1" data-idx="${idx}">复制 Key</button>
      <span class="sn-meta">${escapeHtml(fmtTime(st.at))}</span>
    </div>`;
  } else if (st?.status === "error") {
    result = `<div class="sn-result"><span class="sn-err">${escapeHtml(st.message || "失败")}</span></div>`;
  }

  return `<div class="sn-tail">
    <div class="sn-row-foot">
      <span class="sn-row-actions" style="margin-left:auto">${badge}<button class="sn-refresh" data-idx="${idx}" ${snJobRunning ? "disabled" : ""}>刷新</button><button class="sn-del" data-idx="${idx}" title="删除">×</button></span>
    </div>${result}
  </div>`;
}

const COPY_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

function fieldHtml(f, placeholder, value, idx, isPassword = false) {
  const shown = f === "password" && !value ? "" : value;
  return `<span class="sn-field-wrap">
    <input class="sn-field sn-${f === "phone" ? "phone" : f === "account" ? "acct" : "pw"}-in" data-f="${f}" data-idx="${idx}" ${isPassword ? 'type="password" autocomplete="off"' : ""} placeholder="${placeholder}" value="${escapeHtml(shown)}" />
    <button class="sn-fcopy" data-copyfield="${f}" data-idx="${idx}" title="复制">${COPY_ICON}</button>
  </span>`;
}

function renderSnStructure() {
  snRowsEl.innerHTML = snAccounts
    .map(
      (a, i) => `<div class="sn-row" data-idx="${i}">
        <div class="sn-row-fields">
          ${fieldHtml("phone", "手机号", a.phone, i)}
          ${fieldHtml("account", "账户名", a.account, i)}
          ${fieldHtml("password", "密码（可空）", a.password || "", i, true)}
        </div>
        ${footHtml(a.account, i)}
      </div>`
    )
    .join("");
  snStructureDirty = false;
}

function updateSnFeet() {
  snRowsEl.querySelectorAll(".sn-row").forEach((row) => {
    const idx = Number(row.dataset.idx);
    const acc = snAccounts[idx];
    if (!acc) return;
    const tail = row.querySelector(".sn-tail");
    if (tail) tail.outerHTML = footHtml(acc.account, idx);
    // refresh button disabled state
    const btn = row.querySelector(".sn-refresh");
    if (btn) btn.disabled = snJobRunning;
    const del = row.querySelector(".sn-del");
    if (del) del.disabled = snJobRunning;
  });
}

function renderSnStatus() {
  const valid = snAccounts.filter((a) => a.phone.trim() && a.account.trim()).length;
  if (snJobRunning && snJob) {
    snStatusEl.textContent = `处理中… ${snJob.done || 0}/${snJob.total || valid}`;
    snAllBtn.textContent = `处理中 ${snJob.done || 0}/${snJob.total || valid}`;
  } else if (snJob?.status === "done") {
    const ok = (snJob.results || []).filter((r) => r.status === "ok").length;
    snStatusEl.textContent = `上次任务：${ok}/${snJob.total} 成功 · ${fmtTime(snJob.finishedAt)}`;
    snAllBtn.textContent = valid ? `一键刷新全部 (${valid})` : "一键刷新全部";
  } else {
    snStatusEl.textContent = valid ? `已配置 ${valid} 个账户` : "";
    snAllBtn.textContent = valid ? `一键刷新全部 (${valid})` : "一键刷新全部";
  }
}

let snFilter = "";

function applySnFilter() {
  const q = snFilter.trim().toLowerCase();
  snRowsEl.querySelectorAll(".sn-row").forEach((row) => {
    const idx = Number(row.dataset.idx);
    const acc = snAccounts[idx];
    const hay = `${acc?.phone || ""} ${acc?.account || ""}`.toLowerCase();
    row.style.display = !q || hay.includes(q) ? "" : "none";
  });
}

function renderSn() {
  if (snStructureDirty) renderSnStructure();
  else updateSnFeet();
  renderSnStatus();
  applySnFilter();
}

function persistAccounts() {
  chrome.storage.local.set({ sensenovaAccounts: snAccounts });
}

async function loadSnState() {
  const data = await chrome.storage.local.get({
    sensenovaPassword: "",
    sensenovaJob: null,
    sensenovaKeys: {},
    sensenovaAccounts: null,
  });
  if (data.sensenovaPassword) snPasswordEl.value = data.sensenovaPassword;
  snJob = data.sensenovaJob;
  snKeys = data.sensenovaKeys || {};
  snJobRunning = snJob?.status === "running";

  if (Array.isArray(data.sensenovaAccounts) && data.sensenovaAccounts.length) {
    snAccounts = data.sensenovaAccounts.map((a) => ({
      phone: a.phone || "",
      account: a.account || "",
      password: a.password || "",
    }));
  } else {
    // first run: seed from the pasted-text format if any legacy import exists
    snAccounts = [];
  }
  renderSn();
}

// field edits update state in place (no re-render, keeps focus)
snRowsEl.addEventListener("input", (e) => {
  const field = e.target.closest(".sn-field");
  if (!field) return;
  const row = field.closest(".sn-row");
  const idx = Number(row?.dataset.idx);
  if (!snAccounts[idx]) return;
  const f = field.dataset.f;
  if (f === "phone") snAccounts[idx].phone = field.value;
  else if (f === "account") snAccounts[idx].account = field.value;
  else if (f === "password") snAccounts[idx].password = field.value;
  persistAccounts();
});

snAddBtn.addEventListener("click", () => {
  snAccounts.push({ phone: "", account: "", password: "" });
  snStructureDirty = true;
  renderSn();
  persistAccounts();
  // focus the new row's phone field
  const rows = snRowsEl.querySelectorAll(".sn-row");
  rows[rows.length - 1]?.querySelector(".sn-phone-in")?.focus();
});

snImportBtn.addEventListener("click", () => {
  const parsed = parseAccountList(snImportEl.value);
  if (!parsed.length) {
    snStatusEl.textContent = "没有解析到账户，请检查格式（手机号 + 账户名，空行分隔）";
    return;
  }
  const existing = new Set(snAccounts.map((a) => `${a.phone}${a.account}`));
  let added = 0;
  for (const p of parsed) {
    const key = `${p.phone}${p.account}`;
    if (existing.has(key)) continue;
    existing.add(key);
    snAccounts.push({ phone: p.phone, account: p.account, password: "" });
    added++;
  }
  snImportEl.value = "";
  snStructureDirty = true;
  renderSn();
  persistAccounts();
  snStatusEl.textContent = `导入 ${added} 个账户（跳过 ${parsed.length - added} 个重复）`;
});

async function copyText(text, el) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // fallback: select via temp textarea
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch { /* ignore */ }
    ta.remove();
  }
  if (el) {
    const old = el.dataset.copyText || el.textContent;
    el.dataset.copyText = old;
    el.textContent = "✓ 已复制";
    el.classList.add("copied");
    setTimeout(() => {
      el.classList.remove("copied");
      el.textContent = old;
    }, 1200);
  }
}

snRowsEl.addEventListener("click", async (e) => {
  // per-field copy buttons
  const fcopy = e.target.closest(".sn-fcopy");
  if (fcopy) {
    const idx = Number(fcopy.dataset.idx);
    const acc = snAccounts[idx];
    if (!acc) return;
    const f = fcopy.dataset.copyfield;
    const text =
      f === "phone"
        ? acc.phone
        : f === "account"
          ? acc.account
          : acc.password || snPasswordEl.value;
    if (text) await copyText(text, fcopy);
    return;
  }

  // copy key button
  const copyKeyBtn = e.target.closest(".sn-copy-btn");
  if (copyKeyBtn) {
    const row = copyKeyBtn.closest(".sn-row");
    const keyEl = row?.querySelector(".sn-key");
    if (keyEl?.textContent) {
      await copyText(keyEl.textContent, copyKeyBtn);
    }
    return;
  }

  // click key text itself also copies
  const keyEl = e.target.closest(".sn-key");
  if (keyEl) {
    await copyText(keyEl.textContent, keyEl);
    return;
  }

  const delBtn = e.target.closest(".sn-del");
  if (delBtn && !delBtn.disabled) {
    const idx = Number(delBtn.dataset.idx);
    if (snAccounts[idx]) {
      snAccounts.splice(idx, 1);
      snStructureDirty = true;
      renderSn();
      persistAccounts();
    }
    return;
  }

  const btnEl = e.target.closest(".sn-refresh");
  if (!btnEl || btnEl.disabled) return;
  const idx = Number(btnEl.dataset.idx);
  const acc = snAccounts[idx];
  if (!acc || !acc.phone.trim() || !acc.account.trim()) {
    snStatusEl.textContent = "请先填写该账户的手机号和账户名";
    return;
  }
  const password = acc.password || snPasswordEl.value;
  if (!password) {
    snStatusEl.textContent = "请先输入统一密码（或在该账户行内填写密码）";
    return;
  }
  if (snPasswordEl.value) {
    chrome.storage.local.set({ sensenovaPassword: snPasswordEl.value });
  }
  btnEl.disabled = true;
  btnEl.textContent = "…";
  try {
    const resp = await chrome.runtime.sendMessage({
      type: "sensenova-refresh",
      accounts: [{ phone: acc.phone, account: acc.account, password: acc.password || "" }],
      password,
      persistAccounts: false,
    });
    if (!resp?.ok) snStatusEl.textContent = resp?.message || "任务启动失败";
  } catch (err) {
    snStatusEl.textContent = err?.message || String(err);
  }
});

snAllBtn.addEventListener("click", async () => {
  const valid = snAccounts.filter((a) => a.phone.trim() && a.account.trim());
  if (!valid.length) {
    snStatusEl.textContent = "没有可用账户，请先新增或填写手机号+账户名";
    return;
  }
  const unified = snPasswordEl.value;
  const missing = valid.filter((a) => !a.password && !unified);
  if (missing.length) {
    snStatusEl.textContent = `有 ${missing.length} 个账户未设密码且未填统一密码`;
    return;
  }
  if (snJobRunning) {
    snStatusEl.textContent = "已有任务进行中";
    return;
  }
  try {
    if (unified) {
      chrome.storage.local.set({ sensenovaPassword: unified });
    }
    const resp = await chrome.runtime.sendMessage({
      type: "sensenova-refresh",
      accounts: valid,
      password: unified,
    });
    if (!resp?.ok) snStatusEl.textContent = resp?.message || "任务启动失败";
  } catch (err) {
    snStatusEl.textContent = err?.message || String(err);
  }
});

snPasswordEl.addEventListener("change", () => {
  chrome.storage.local.set({ sensenovaPassword: snPasswordEl.value });
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.sensenovaJob) {
    snJob = changes.sensenovaJob.newValue;
    snJobRunning = snJob?.status === "running";
    renderSn();
  }
  if (changes.sensenovaKeys) {
    snKeys = changes.sensenovaKeys.newValue || {};
    updateSnFeet();
  }
});

snSearchEl.addEventListener("input", () => {
  snFilter = snSearchEl.value;
  applySnFilter();
});

loadSnState();
