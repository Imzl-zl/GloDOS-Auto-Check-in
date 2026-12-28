import assert from "node:assert/strict";
import {
  interpretResponse,
  notificationCopy,
  badgeCopy,
  extractPoints,
  checkedInToday,
  withPointsMessage,
} from "../extension/response.js";

function test(name, fn) {
  try {
    fn();
    console.log(`ok - ${name}`);
  } catch (err) {
    console.error(`not ok - ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

const TODAY = "2026-07-17";

test("code 0 with points and list is success", () => {
  const r = interpretResponse(
    200,
    {
      code: 0,
      message: "Check-in successful",
      points: 3,
      today: TODAY,
      list: [{ change: "3.00000000", balance: "12.00000000", business: `checkin:${TODAY}` }],
    },
    null
  );
  assert.equal(r.status, "success");
  assert.equal(r.ok, true);
  assert.equal(r.points.change, 3);
  assert.equal(r.points.balance, 12);
  assert.match(r.message, /签到成功/);
  assert.match(r.message, /本次\s*\+?3/);
  assert.match(r.message, /总积分\s*12/);
});

test("code 0 without list takes earned points, balance stays null", () => {
  const r = interpretResponse(200, { code: 0, points: 1.5 }, null);
  assert.equal(r.status, "success");
  assert.equal(r.points.change, 1.5);
  assert.equal(r.points.balance, null);
});

test("payload.points is earned, not balance", () => {
  const r = interpretResponse(200, { code: 0, points: 2 }, null);
  assert.equal(r.points.balance, null);
});

test("code -2 is auth error", () => {
  const r = interpretResponse(200, { code: -2, message: "No permission" }, null);
  assert.equal(r.status, "error");
  assert.equal(r.ok, false);
  assert.match(r.message, /No permission|登录|会话/);
});

test("401 is error", () => {
  const r = interpretResponse(401, null, "Unauthorized");
  assert.equal(r.status, "error");
  assert.equal(r.ok, false);
  assert.match(r.message, /登录|会话|失效|未登录/);
});

test("non-zero code is error pending points check", () => {
  const r = interpretResponse(200, { code: -1, message: "Already checked in" }, null);
  assert.equal(r.status, "error");
  assert.equal(r.ok, false);
  assert.equal(r.serverMessage, "Already checked in");
});

test("empty body is error", () => {
  const r = interpretResponse(200, null, "");
  assert.equal(r.status, "error");
  assert.equal(r.ok, false);
});

test("checkedInToday trusts checkedIn flag", () => {
  assert.equal(checkedInToday({ code: 0, checkedIn: true }, TODAY), true);
  assert.equal(checkedInToday({ code: 0, checkedIn: false }, TODAY), false);
});

test("checkedInToday reads checkedDates", () => {
  assert.equal(
    checkedInToday({ code: 0, checkedDates: ["2026-07-16", TODAY] }, TODAY),
    true
  );
  assert.equal(
    checkedInToday({ code: 0, checkedDates: ["2026-07-16"] }, TODAY),
    false
  );
});

test("checkedInToday scans history rows", () => {
  assert.equal(
    checkedInToday(
      {
        code: 0,
        history: [
          { change: "2", balance: "9", business: `checkin:${TODAY}`, detail: TODAY },
        ],
      },
      TODAY
    ),
    true
  );
  // zero-change rows don't count
  assert.equal(
    checkedInToday(
      { code: 0, history: [{ change: "0", business: `checkin:${TODAY}` }] },
      TODAY
    ),
    false
  );
  // non-checkin rows don't count
  assert.equal(
    checkedInToday(
      { code: 0, history: [{ change: "5", business: "exchange:shop", detail: TODAY }] },
      TODAY
    ),
    false
  );
});

test("checkedInToday rejects non-zero code payloads", () => {
  assert.equal(checkedInToday({ code: -2, checkedIn: true }, TODAY), false);
  assert.equal(checkedInToday(null, TODAY), false);
});

test("extractPoints reads list rows and points balance", () => {
  assert.deepEqual(
    extractPoints({
      code: 0,
      points: 7,
      list: [{ change: "1.00000000", balance: "7.00000000" }],
    }),
    { change: 1, balance: 7 }
  );
  assert.equal(extractPoints({ code: 0, points: 12.5 }).balance, 12.5);
  assert.deepEqual(extractPoints(null), { change: null, balance: null });
});

test("withPointsMessage appends earned and total points", () => {
  const msg = withPointsMessage("今日已签到", { change: 1, balance: 5 });
  assert.match(msg, /今日已签到/);
  assert.match(msg, /本次\s*\+?1/);
  assert.match(msg, /总积分\s*5/);
});

test("notification and badge copy use Railgun titles", () => {
  assert.equal(
    notificationCopy({ status: "already", ok: true, message: "x" }).title,
    "Railgun 今日已签到"
  );
  assert.equal(
    notificationCopy({ status: "success", ok: true, message: "x" }).title,
    "Railgun 签到成功"
  );
  assert.equal(
    notificationCopy({ status: "error", ok: false, message: "x" }).title,
    "Railgun 签到失败"
  );
  assert.equal(badgeCopy({ status: "already", ok: true }).text, "今日已签");
  assert.equal(badgeCopy({ status: "success", ok: true }).text, "签到成功");
  assert.equal(badgeCopy({ status: "error", ok: false }).text, "失败");
});
