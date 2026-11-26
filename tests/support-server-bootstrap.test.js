import test from "node:test";
import assert from "node:assert/strict";
import { PUBLIC_CATEGORIES, STAFF_CATEGORY, RESTRICTED_STAFF_CATEGORY, SUPPORT_ROLES } from "../scripts/bootstrap-support-server.mjs";

test("official support server has separate public beta and private operations spaces", () => {
  const publicNames = PUBLIC_CATEGORIES.flatMap(category => category.channels.map(([name]) => name));
  const staffNames = STAFF_CATEGORY.channels.map(([name]) => name);
  const restrictedNames = RESTRICTED_STAFF_CATEGORY.channels.map(([name]) => name);
  assert.ok(PUBLIC_CATEGORIES.some(category => category.name === "🧪｜產品測試"));
  assert.ok(publicNames.includes("🧪｜測試招募"));
  assert.ok(publicNames.includes("📝｜測試回饋"));
  assert.ok(restrictedNames.includes("🚨｜事故應變"));
  assert.ok(staffNames.includes("✅｜品質驗收"));
  assert.ok(staffNames.includes("📦｜版本發佈"));
  assert.ok(restrictedNames.includes("📈｜營運分析"));
  assert.ok(restrictedNames.includes("🛡️｜管理紀錄"));
  assert.ok(staffNames.includes("📥｜案件處理"));
  assert.equal(staffNames.includes("🛡️｜管理紀錄"), false);
  assert.equal(staffNames.includes("🚨｜事故應變"), false);
  assert.equal(staffNames.includes("📈｜營運分析"), false);
});

test("support server structure has unique category and channel names", () => {
  const categoryNames = [...PUBLIC_CATEGORIES.map(x => x.name), STAFF_CATEGORY.name, RESTRICTED_STAFF_CATEGORY.name];
  const channelNames = [
    ...PUBLIC_CATEGORIES.flatMap(category => category.channels.map(([name]) => name)),
    ...STAFF_CATEGORY.channels.map(([name]) => name),
    ...RESTRICTED_STAFF_CATEGORY.channels.map(([name]) => name)
  ];
  assert.equal(new Set(categoryNames).size, categoryNames.length);
  assert.equal(new Set(channelNames).size, channelNames.length);
});

test("support server roles use least-privilege defaults", () => {
  assert.ok(SUPPORT_ROLES.length >= 8);
  assert.ok(SUPPORT_ROLES.every(role => role.permissions === undefined));
  assert.ok(SUPPORT_ROLES.every(role => Number.isInteger(role.color) && role.color >= 0 && role.color <= 0xFFFFFF));
  assert.ok(SUPPORT_ROLES.every(role => [0xFFFFFF,0xD9D9D9,0xBFBFBF,0x999999,0x777777,0xB3B3B3,0x8C8C8C,0x666666].includes(role.color)));
});
