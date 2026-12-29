import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_RECENT_DAYS,
  clampRecentDays,
  haveSameOrder,
  isBookRecentlyAdded,
  isBookUngrouped,
  parseRecentDaysInput,
} from "./shelfGroups.ts";

const DAY_MS = 24 * 60 * 60 * 1000;

test("parseRecentDaysInput accepts 1..365 integers and rejects invalid values", () => {
  assert.equal(parseRecentDaysInput("1"), 1);
  assert.equal(parseRecentDaysInput("7"), 7);
  assert.equal(parseRecentDaysInput(" 365 "), 365);
  assert.equal(parseRecentDaysInput("0"), null);
  assert.equal(parseRecentDaysInput("-3"), null);
  assert.equal(parseRecentDaysInput("366"), null);
  assert.equal(parseRecentDaysInput("7.5"), null);
  assert.equal(parseRecentDaysInput("abc"), null);
  assert.equal(parseRecentDaysInput(""), null);
});

test("clampRecentDays bounds values into 1..365", () => {
  assert.equal(clampRecentDays(0), 1);
  assert.equal(clampRecentDays(500), 365);
  assert.equal(clampRecentDays(Number.NaN), DEFAULT_RECENT_DAYS);
  assert.equal(clampRecentDays(14.4), 14);
});

test("isBookRecentlyAdded filters by createdAt window and excludes missing timestamps", () => {
  const now = 1_700_000_000_000;
  assert.equal(isBookRecentlyAdded({ createdAt: now - 3 * DAY_MS }, 7, now), true);
  assert.equal(isBookRecentlyAdded({ createdAt: now - 7 * DAY_MS }, 7, now), true);
  assert.equal(isBookRecentlyAdded({ createdAt: now - 7 * DAY_MS - 1 }, 7, now), false);
  assert.equal(isBookRecentlyAdded({ createdAt: 0 }, 365, now), false);
  assert.equal(isBookRecentlyAdded({ createdAt: -1 }, 365, now), false);
});

test("isBookUngrouped checks groupIds first then legacy group field", () => {
  assert.equal(isBookUngrouped({ group: 0, groupIds: [] }), true);
  assert.equal(isBookUngrouped({ group: 0 }), true);
  assert.equal(isBookUngrouped({ group: 2 }), false);
  assert.equal(isBookUngrouped({ group: 0, groupIds: [5] }), false);
});

test("haveSameOrder detects ordering changes", () => {
  assert.equal(haveSameOrder([{ id: 1 }, { id: 2 }], [{ id: 1 }, { id: 2 }]), true);
  assert.equal(haveSameOrder([{ id: 1 }, { id: 2 }], [{ id: 2 }, { id: 1 }]), false);
  assert.equal(haveSameOrder([{ id: 1 }], [{ id: 1 }, { id: 2 }]), false);
});
