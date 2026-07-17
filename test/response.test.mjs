import assert from "node:assert/strict";
import {
  interpretResponse,
  notificationCopy,
  badgeCopy,
  extractPoints,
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

test("Please Try Tomorrow is already, not success", () => {
  const r = interpretResponse(200, { message: "Please Try Tomorrow", list: [] }, null);
  assert.equal(r.status, "already");
  assert.equal(r.ok, true);
  assert.match(r.message, /今日已签/);
  assert.equal(r.serverMessage, "Please Try Tomorrow");
});

test("Checkin! Get 1 Day is success", () => {
  const r = interpretResponse(200, { message: "Checkin! Get 1 Day", list: [] }, null);
  assert.equal(r.status, "success");
  assert.equal(r.ok, true);
  assert.match(r.message, /签到成功|获得|1/);
  assert.equal(r.serverMessage, "Checkin! Get 1 Day");
});

test("Checkin! Get 0 day is success with zero days", () => {
  const r = interpretResponse(200, { message: "Checkin! Get 0 day", list: [] }, null);
  assert.equal(r.status, "success");
  assert.equal(r.ok, true);
  assert.equal(r.serverMessage, "Checkin! Get 0 day");
});

test("401 is error", () => {
  const r = interpretResponse(401, null, "Unauthorized");
  assert.equal(r.status, "error");
  assert.equal(r.ok, false);
  assert.match(r.message, /登录|会话|失效|未登录/);
});

test("missing message field is error (cookie likely dead)", () => {
  const r = interpretResponse(200, { code: 0 }, null);
  assert.equal(r.status, "error");
  assert.equal(r.ok, false);
});

test("notification title differs for already vs success", () => {
  const already = notificationCopy({
    status: "already",
    ok: true,
    message: "今日已签到，剩余 10 天",
  });
  const success = notificationCopy({
    status: "success",
    ok: true,
    message: "签到成功：获得 1 天，剩余 11 天",
  });
  const fail = notificationCopy({
    status: "error",
    ok: false,
    message: "网络错误",
  });

  assert.equal(already.title, "GLaDOS 今日已签到");
  assert.equal(success.title, "GLaDOS 签到成功");
  assert.equal(fail.title, "GLaDOS 签到失败");
  assert.match(already.message, /今日已签到/);
});

test("badge copy uses 今日已签 not 成功", () => {
  assert.equal(badgeCopy({ status: "already", ok: true }).text, "今日已签");
  assert.equal(badgeCopy({ status: "already", ok: true }).className, "already");
  assert.equal(badgeCopy({ status: "success", ok: true }).text, "签到成功");
  assert.equal(badgeCopy({ status: "success", ok: true }).className, "ok");
  assert.equal(badgeCopy({ status: "error", ok: false }).text, "失败");
  assert.equal(badgeCopy({ status: "error", ok: false }).className, "fail");
});

test("extracts change and balance from checkin list[0]", () => {
  const points = extractPoints({
    code: 1,
    message: "Please Try Tomorrow",
    list: [
      {
        change: "1.00000000",
        balance: "5.0000000000000000",
        business: "system:checkin:2022-01-25",
      },
      {
        change: "2.00000000",
        balance: "4.0000000000000000",
      },
    ],
  });
  assert.equal(points.change, 1);
  assert.equal(points.balance, 5);
});

test("extractPoints tolerates missing list", () => {
  assert.deepEqual(extractPoints({ message: "Checkin! Get 1 Day" }), {
    change: null,
    balance: null,
  });
  assert.deepEqual(extractPoints(null), { change: null, balance: null });
});

test("extractPoints can read total from points API payload", () => {
  assert.equal(extractPoints({ data: { points: 12.5 } }).balance, 12.5);
  assert.equal(extractPoints({ points: 9 }).balance, 9);
  assert.equal(
    extractPoints({
      list: [{ change: "1", balance: "20" }],
    }).balance,
    20
  );
});

test("withPointsMessage appends earned and total points", () => {
  const msg = withPointsMessage("今日已签到，剩余 10 天", {
    change: 1,
    balance: 5,
  });
  assert.match(msg, /今日已签到/);
  assert.match(msg, /本次\s*\+?1/);
  assert.match(msg, /总积分\s*5/);
  assert.match(msg, /剩余 10 天/);
});

test("withPointsMessage skips null point fields", () => {
  assert.equal(
    withPointsMessage("签到成功：获得 1 天", { change: null, balance: null }),
    "签到成功：获得 1 天"
  );
  assert.match(
    withPointsMessage("签到成功：获得 1 天", { change: 3, balance: null }),
    /本次\s*\+?3/
  );
});

test("interpretResponse attaches points from list", () => {
  const r = interpretResponse(
    200,
    {
      message: "Checkin! Get 1 Day",
      list: [{ change: "2.00000000", balance: "8.00000000" }],
    },
    null
  );
  assert.equal(r.status, "success");
  assert.equal(r.points.change, 2);
  assert.equal(r.points.balance, 8);
  assert.match(r.message, /本次/);
  assert.match(r.message, /总积分/);
});
