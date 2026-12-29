import type { Book } from "@/api/types";

export const RECENT_DAYS_MIN = 1;
export const RECENT_DAYS_MAX = 365;
export const DEFAULT_RECENT_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

export function clampRecentDays(days: number): number {
  if (!Number.isFinite(days)) return DEFAULT_RECENT_DAYS;
  return Math.min(RECENT_DAYS_MAX, Math.max(RECENT_DAYS_MIN, Math.round(days)));
}

/**
 * 解析「新加入」统计天数输入：仅接受 1～365 的正整数字符串。
 */
export function parseRecentDaysInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isInteger(parsed) || parsed < RECENT_DAYS_MIN || parsed > RECENT_DAYS_MAX) {
    return null;
  }
  return parsed;
}

export function getBookGroupIds(book: Pick<Book, "group" | "groupIds">): number[] {
  if (book.groupIds && book.groupIds.length > 0) {
    return book.groupIds;
  }
  return book.group > 0 ? [book.group] : [];
}

export function isBookUngrouped(book: Pick<Book, "group" | "groupIds">): boolean {
  return getBookGroupIds(book).length === 0;
}

/**
 * 按入库时间（createdAt）筛选最近 N 天内加入书架的书籍；历史无时间戳（<= 0）不计入。
 */
export function isBookRecentlyAdded(
  book: Pick<Book, "createdAt">,
  days: number,
  now = Date.now(),
): boolean {
  const createdAt = book.createdAt;
  if (!Number.isFinite(createdAt) || createdAt <= 0) return false;
  const safeDays = clampRecentDays(days);
  return createdAt >= now - safeDays * DAY_MS;
}

export function haveSameOrder(a: readonly { id: number }[], b: readonly { id: number }[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i]?.id !== b[i]?.id) return false;
  }
  return true;
}
