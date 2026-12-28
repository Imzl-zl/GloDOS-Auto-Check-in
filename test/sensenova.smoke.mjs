// Smoke test: real OAuth login + key refresh for ONE account from 请求.txt.
// Usage: node test/sensenova.smoke.mjs [accountIndex]
// Requires network access to platform.sensenova.cn / iam.sensecoreapi.cn.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  parseAccountList,
  refreshAccountKey,
} from "../extension/sensenova.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const raw = readFileSync(join(root, "请求.txt"), "utf8");

// ---- cookie-jar fetch: follows redirects manually so every hop's
// ---- Set-Cookie is captured (undici does not persist cookies). ----
const cookieStore = new Map(); // hostname -> Map(name->value)
const realFetch = globalThis.fetch;

function storeCookies(url, res) {
  const domain = new URL(url).hostname;
  const list =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [];
  for (const sc of list) {
    const [pair] = sc.split(";");
    const i = pair.indexOf("=");
    if (i < 0) continue;
    const name = pair.slice(0, i).trim();
    const value = pair.slice(i + 1).trim();
    if (!cookieStore.has(domain)) cookieStore.set(domain, new Map());
    cookieStore.get(domain).set(name, value);
  }
}

function cookieHeader(url) {
  const cookies = cookieStore.get(new URL(url).hostname);
  if (!cookies || cookies.size === 0) return "";
  return [...cookies.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function jarFetch(input, init = {}) {
  let url = typeof input === "string" ? input : input.url;
  const method = init.method || "GET";
  let body = init.body;
  const headers = new Headers(init.headers || {});
  const redirectMode = init.redirect ?? "follow";

  for (let hop = 0; hop < 12; hop++) {
    const ch = cookieHeader(url);
    headers.delete("cookie");
    if (ch) headers.set("cookie", ch);
    const res = await realFetch(url, {
      method,
      body,
      headers,
      redirect: "manual",
      credentials: init.credentials,
    });
    storeCookies(url, res);
    const loc = res.headers.get("location");
    const isRedirect = res.status >= 300 && res.status < 400 && loc;
    if (!isRedirect || redirectMode === "manual" || hop === 11) {
      // expose final url like browser fetch does
      Object.defineProperty(res, "url", { value: url });
      return res;
    }
    url = new URL(loc, url).toString();
    // 303 -> GET, 301/302 POST->GET per fetch spec for 301/302 only when POST;
    // keep method for 307/308
    if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === "POST")) {
      // actually browsers convert POST->GET on 301/302/303; our chain uses GET anyway
    }
    if (res.status === 303) {
      // switch to GET
    }
  }
  throw new Error("too many redirects");
}
globalThis.fetch = jarFetch;

// ---- parse accounts ----
const accountSection = raw.slice(raw.indexOf("账户"));
const password = /密码都是(.+?)。?\s*$/m.exec(accountSection)?.[1]?.trim();
const accounts = parseAccountList(accountSection);
console.log(`parsed ${accounts.length} accounts, password len ${password?.length}`);

const idx = Number(process.argv[2] ?? 1);
const target = accounts[idx];
if (!target) throw new Error(`no account at index ${idx}`);
console.log(`testing account[${idx}] phone=${target.phone} account=${target.account}`);

const t0 = Date.now();
const result = await refreshAccountKey({ ...target, password });
console.log(`done in ${Date.now() - t0}ms`);
console.log(`deleted=${result.deleted}`);
console.log(`key=${result.key}`);
