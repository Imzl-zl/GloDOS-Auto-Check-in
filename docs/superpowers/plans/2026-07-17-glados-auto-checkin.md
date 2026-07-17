# GLaDOS Auto Check-in Implementation Plan

> Implemented inline after approved design.

**Goal:** Chrome MV3 extension that auto check-ins glados.vip on browser start and daily alarm.

**Architecture:** Service worker (`background.js`) owns check-in, alarms, notifications; popup shows last result and force check-in.

**Tech Stack:** Chrome Extension Manifest V3, `fetch` with `credentials: "include"`.

## Delivered files

- `extension/manifest.json`
- `extension/background.js`
- `extension/popup.html` / `popup.js` / `popup.css`
- `extension/icons/icon{16,48,128}.png`
- `extension/README.md`

## Verification

- `node --check` on JS files: pass
- `manifest.json` JSON parse: pass
- Manual: load unpacked → login glados.vip → popup 立即签到
