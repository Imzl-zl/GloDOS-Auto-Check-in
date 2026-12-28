/**
 * SenseNova (platform.sensenova.cn) API key management.
 *
 * Login is a full OAuth2 Authorization-Code + PKCE flow against Ory Hydra:
 *   1. GET /oauth2/auth            -> Hydra redirects to /login?login_challenge=…
 *   2. POST iam…/v1/auth/nova/login {username,password,challenge}
 *      -> { redirect } pointing back into /oauth2/auth?login_verifier=…
 *   3. follow redirect chain       -> lands on /?code=…&state=…
 *   4. POST /oauth2/token          -> { access_token, … }
 *
 * The access token is a Bearer JWT accepted by /lite/console/v1/metered/api-keys.
 *
 * This module only uses fetch + WebCrypto; it runs in the extension service
 * worker / popup and in Node (>=18) for tests. Cookie persistence is handled
 * by the caller's fetch (browser does it automatically with credentials:'include';
 * Node tests must wrap fetch with a cookie jar).
 */

export const SENSENOVA_PLATFORM = "https://platform.sensenova.cn";
export const SENSENOVA_IAM = "https://iam.sensecoreapi.cn/iam/authn";
export const SENSENOVA_CLIENT_ID = "nova";
export const SENSENOVA_REDIRECT_URI = SENSENOVA_PLATFORM;
export const SENSENOVA_KEY_TYPE = "API_KEY_TYPE_TOKEN_PLAN";
export const SENSENOVA_API_KEYS_URL = `${SENSENOVA_PLATFORM}/lite/console/v1/metered/api-keys`;

export class SenseNovaError extends Error {
  constructor(message, reason = null, raw = null) {
    super(message);
    this.name = "SenseNovaError";
    this.reason = reason;
    this.raw = raw;
  }
}

const enc = new TextEncoder();

function b64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256b64url(text) {
  const digest = await crypto.subtle.digest("SHA-256", enc.encode(text));
  return b64url(new Uint8Array(digest));
}

function randomString(n) {
  const alphabet =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(n));
  let out = "";
  for (const b of bytes) out += alphabet[b % alphabet.length];
  return out;
}

function randomVerifier() {
  const bytes = crypto.getRandomValues(new Uint8Array(48));
  return b64url(bytes);
}

/**
 * Parse the account block the user pastes (from 请求.txt style text).
 * Accepts either "phone\\naccount" pairs separated by blank lines, or one
 * "phone account" / "phone,account" pair per line. Returns
 * [{ phone, account }] with duplicates removed.
 */
export function parseAccountList(text) {
  // Split into blocks separated by blank lines; each block is one account
  // written either as two lines ("phone" then "account") or a single
  // "phone account" / "phone,account" line.
  const blocks = String(text || "")
    .split(/\r?\n\s*\r?\n|\r?\n{2,}/)
    .map((b) => b.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))
    .filter((b) => b.length > 0);

  const pairs = [];
  const seen = new Set();
  const push = (phone, account) => {
    phone = String(phone || "").trim();
    account = String(account || "").trim();
    if (!phone || !account) return;
    const key = `${phone}${account}`;
    if (seen.has(key)) return;
    seen.add(key);
    pairs.push({ phone, account });
  };

  const isPhone = (s) => /^\+?\d{6,15}$/.test(s);
  for (const block of blocks) {
    if (block.length === 1) {
      const m = block[0].match(/^\+?(\d{6,15})[\s,，:：]+(\S+)$/);
      if (m) push(m[1], m[2]);
      continue;
    }
    // find the phone line inside the block; the next line is the account
    const pi = block.findIndex(isPhone);
    if (pi >= 0 && pi + 1 < block.length) push(block[pi], block[pi + 1]);
  }
  return pairs;
}

async function readJson(res) {
  const text = await res.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return { __raw: text };
  }
}

function iamError(payload, fallback) {
  const details = payload?.details;
  let reason = null;
  if (Array.isArray(details)) {
    const errInfo = details.find((d) => d && d.reason);
    if (errInfo) reason = errInfo.reason;
  }
  const msg =
    (Array.isArray(details)
      ? details.find((d) => d && d.locale === "en")?.message
      : null) ||
    payload?.message ||
    fallback;
  return new SenseNovaError(msg, reason, payload);
}

/**
 * Full OAuth login. Returns the access_token (Bearer JWT, ~3h validity).
 * Requires a fetch that persists cookies across redirects
 * (browser fetch with credentials:'include', or a cookie-jar wrapper).
 */
export async function login(username, password) {
  const verifier = randomVerifier();
  const challenge = await sha256b64url(verifier);
  const state = randomString(16);

  const authUrl =
    `${SENSENOVA_PLATFORM}/oauth2/auth?` +
    new URLSearchParams({
      client_id: SENSENOVA_CLIENT_ID,
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
      redirect_uri: SENSENOVA_REDIRECT_URI,
      scope: "openid offline offline_access",
      state,
      // Force credential prompt on every login: without it, an existing Hydra
      // SSO session makes /oauth2/auth skip the login page and return an
      // authorization code for the *previous* account (no login_challenge).
      prompt: "login",
    }).toString();

  // Follows the whole 302 chain: /oauth2/auth -> iam login -> /login?login_challenge=…
  const authRes = await fetch(authUrl, {
    credentials: "include",
    redirect: "follow",
    headers: { Accept: "text/html,application/xhtml+xml" },
  });
  const finalUrl = authRes.url || "";
  const loginChallenge = new URL(finalUrl).searchParams.get("login_challenge");
  if (!loginChallenge) {
    throw new SenseNovaError(
      "无法获取 login_challenge（OAuth 跳转异常）",
      "no_login_challenge",
      { finalUrl, status: authRes.status }
    );
  }

  // Risk check: some accounts must pass a click-captcha we cannot solve.
  try {
    const capRes = await fetch(
      `${SENSENOVA_IAM}/v1/auth/nova/needCaptcha?identifier=${encodeURIComponent(username)}`,
      {
        credentials: "include",
        headers: { Accept: "application/json", Origin: SENSENOVA_PLATFORM },
      }
    );
    const cap = await readJson(capRes);
    if (cap?.result === true) {
      throw new SenseNovaError(
        "该账户需要验证码，无法自动登录",
        "captcha_required",
        cap
      );
    }
  } catch (e) {
    if (e instanceof SenseNovaError) throw e;
    // network failure on the check is non-fatal; login will surface real errors
  }

  const loginRes = await fetch(`${SENSENOVA_IAM}/v1/auth/nova/login`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/plain, */*",
      Origin: SENSENOVA_PLATFORM,
      Referer: finalUrl,
    },
    body: JSON.stringify({
      username,
      password,
      challenge: loginChallenge,
    }),
  });
  const loginPayload = await readJson(loginRes);
  if (!loginRes.ok) {
    throw iamError(loginPayload, `登录失败 HTTP ${loginRes.status}`);
  }
  const redirect = loginPayload?.redirect;
  if (!redirect || typeof redirect !== "string") {
    throw new SenseNovaError("登录响应缺少 redirect", "no_redirect", loginPayload);
  }

  // Follow the verifier chain; the last hop lands on /?code=…&state=…
  const cbRes = await fetch(redirect, {
    credentials: "include",
    redirect: "follow",
    headers: { Accept: "text/html,application/xhtml+xml" },
  });
  const code = new URL(cbRes.url || "").searchParams.get("code");
  if (!code) {
    throw new SenseNovaError(
      "OAuth 回调未返回 code",
      "no_code",
      { finalUrl: cbRes.url, status: cbRes.status }
    );
  }

  const tokRes = await fetch(`${SENSENOVA_PLATFORM}/oauth2/token`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: SENSENOVA_CLIENT_ID,
      code,
      redirect_uri: SENSENOVA_REDIRECT_URI,
      code_verifier: verifier,
      state,
    }).toString(),
  });
  const tok = await readJson(tokRes);
  if (!tokRes.ok || !tok?.access_token) {
    throw new SenseNovaError(
      tok?.error_description || tok?.message || "Token 换取失败",
      tok?.error || "token_exchange_failed",
      tok
    );
  }
  return tok.access_token;
}

async function apiKeysFetch(token, { method = "GET", path = "", body } = {}) {
  const res = await fetch(`${SENSENOVA_API_KEYS_URL}${path}`, {
    method,
    credentials: "include",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json, text/plain, */*",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await readJson(res);
  if (!res.ok) {
    const msg =
      payload?.message ||
      (Array.isArray(payload?.details)
        ? payload.details.find((d) => d?.locale === "en")?.message
        : null) ||
      `HTTP ${res.status}`;
    throw new SenseNovaError(msg, payload?.error_key || `http_${res.status}`, payload);
  }
  return payload;
}

/** List all TOKEN_PLAN api keys (paginated). Returns [{id, displayname, api_key, …}] */
export async function listApiKeys(token) {
  const keys = [];
  let pageToken = "";
  do {
    const params = new URLSearchParams({
      key_type: SENSENOVA_KEY_TYPE,
      page_size: "100",
    });
    if (pageToken) params.set("page_token", pageToken);
    const payload = await apiKeysFetch(token, { path: `?${params}` });
    for (const k of payload?.api_keys || []) keys.push(k);
    pageToken = payload?.next_page_token || "";
  } while (pageToken);
  return keys;
}

export async function deleteApiKey(token, id) {
  await apiKeysFetch(token, { method: "DELETE", path: `/${id}` });
}

/**
 * Create a key; returns the raw api_key string.
 * Response shape observed: { api_key: "…", … } (single object) — tolerate
 * wrapped variants too.
 */
export async function createApiKey(token, displayname) {
  const payload = await apiKeysFetch(token, {
    method: "POST",
    body: { displayname, key_type: SENSENOVA_KEY_TYPE },
  });
  // POST /api-keys returns { api_key: {…metadata…}, api_key_plain: "sk-…" }
  const key =
    payload?.api_key_plain ||
    payload?.apiKeyPlain ||
    payload?.data?.api_key_plain ||
    (typeof payload?.api_key === "string" ? payload.api_key : null) ||
    payload?.api_keys?.[0]?.api_key_plain ||
    payload?.api_keys?.[0]?.api_key;
  if (!key) {
    throw new SenseNovaError("创建 Key 响应中未找到 api_key", "no_key_in_response", payload);
  }
  return key;
}

/**
 * One account end-to-end: login → delete all old keys → create a fresh one.
 * Returns { phone, account, key, deleted }.
 */
export async function refreshAccountKey({ phone, account, password }) {
  const token = await login(account, password);
  const oldKeys = await listApiKeys(token);
  for (const k of oldKeys) {
    if (k?.id) await deleteApiKey(token, k.id);
  }
  const key = await createApiKey(token, `${account}-${Date.now().toString(36)}`);
  return { phone, account, key, deleted: oldKeys.length };
}
