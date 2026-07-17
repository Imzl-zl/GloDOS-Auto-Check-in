import assert from "node:assert/strict";
import { interpretResponse, notificationCopy, badgeCopy } from "../extension/response.js";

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
