import assert from "node:assert/strict";
import test from "node:test";
import {
  computeCurlGeometry,
  pointerToCurlTip,
  progressToArcTip,
  type CurlMode,
} from "./pageCurl.ts";
import { buildReaderUrl, cleanChapterTitle, cleanIntro } from "../../lib/format.ts";

function makeRng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const MODES: readonly CurlMode[] = ["spread-next", "spread-prev", "single-next", "single-prev"];
const CORNERS: readonly ("top" | "bottom")[] = ["top", "bottom"];

test("pageCurl: computeCurlGeometry stays finite and bounded across 1000 randomized geometries", () => {
  const rand = makeRng(0x504f5445);

  for (let i = 0; i < 1000; i += 1) {
    const mode = MODES[Math.floor(rand() * MODES.length)]!;
    const cornerY = CORNERS[Math.floor(rand() * CORNERS.length)]!;
    const w = 100 + Math.floor(rand() * 1400);
    const h = 150 + Math.floor(rand() * 1000);
    // Include out-of-bounds pointer positions to test clamping
    const tip = {
      x: (rand() * 2 - 0.5) * w,
      y: (rand() * 2 - 0.5) * h,
    };

    const g = computeCurlGeometry(mode, w, h, cornerY, tip);
    assert.ok(Number.isFinite(g.progress), `case ${i}: progress not finite`);
    assert.ok(g.progress >= 0 && g.progress <= 1, `case ${i}: progress out of [0,1]: ${g.progress}`);
    assert.ok(!g.topClipCss.includes("NaN") && !g.topClipCss.includes("Infinity"), `case ${i}: bad topClipCss`);
    assert.ok(!g.flapClipCss.includes("NaN") && !g.flapClipCss.includes("Infinity"), `case ${i}: bad flapClipCss`);
    assert.ok(
      !g.flapContentMatrix.includes("NaN") && !g.flapContentMatrix.includes("Infinity"),
      `case ${i}: bad flapContentMatrix`,
    );
    assert.ok(Number.isFinite(g.tip.x) && Number.isFinite(g.tip.y), `case ${i}: non-finite tip`);
  }
});

test("pageCurl: progressToArcTip spans [0, 1] cleanly and hardBoundary caps curl progress", () => {
  const rand = makeRng(0x12345678);

  for (const mode of MODES) {
    for (const cornerY of CORNERS) {
      const startTip = progressToArcTip(mode, 1000, 720, cornerY, 0.002, 4);
      const endTip = progressToArcTip(mode, 1000, 720, cornerY, 0.999, 4);
      const gStart = computeCurlGeometry(mode, 1000, 720, cornerY, startTip);
      const gEnd = computeCurlGeometry(mode, 1000, 720, cornerY, endTip);
      assert.ok(gStart.progress < 0.1, `${mode}/${cornerY}: start progress too high: ${gStart.progress}`);
      assert.ok(gEnd.progress > 0.9, `${mode}/${cornerY}: end progress too low: ${gEnd.progress}`);
    }
  }

  // Hard boundary invariant: dragging arbitrarily far across the sheet must stay damped below 0.35
  for (let i = 0; i < 200; i += 1) {
    const mode = MODES[Math.floor(rand() * MODES.length)]!;
    const cornerY = CORNERS[Math.floor(rand() * CORNERS.length)]!;
    const w = 400 + Math.floor(rand() * 800);
    const h = 500 + Math.floor(rand() * 400);
    const startX = mode.endsWith("next") ? w * 0.9 : w * 0.1;
    const curX = mode.endsWith("next") ? -w * 0.5 : w * 1.5;
    const tip = pointerToCurlTip({
      mode,
      w,
      h,
      cornerY,
      startX,
      startY: cornerY === "top" ? h * 0.1 : h * 0.9,
      curX,
      curY: h * 0.5,
      hardBoundary: true,
    });
    const g = computeCurlGeometry(mode, w, h, cornerY, tip);
    assert.ok(
      g.progress < 0.35,
      `hardBoundary case ${i} (${mode}): progress ${g.progress} exceeded elastic cap`,
    );
  }
});

test("format: cleanChapterTitle filters status words and is idempotent across 500 random inputs", () => {
  const rand = makeRng(0xabcdef01);
  const statusWords = ["完结", "已完本", "连载中", "置顶", "推荐", "断更", "上架"];
  for (const w of statusWords) {
    assert.equal(cleanChapterTitle(w), "");
    assert.equal(cleanChapterTitle(`【${w}】`), "");
    assert.equal(cleanChapterTitle(`状态：${w}`), "");
  }

  const samples = [
    "第一章 初入诡秘",
    "【第99章 红烟囱】",
    "状态：已完结",
    "（第二章 雾都）",
    "  第三章  ",
    "完本",
    "",
  ];
  for (let i = 0; i < 500; i += 1) {
    const s = samples[Math.floor(rand() * samples.length)]!;
    const once = cleanChapterTitle(s);
    const twice = cleanChapterTitle(once);
    assert.equal(once, twice, `cleanChapterTitle not idempotent on ${JSON.stringify(s)}`);
  }

  // cleanIntro never leaves raw HTML tags or dot-only garbage
  assert.equal(cleanIntro("......"), "");
  assert.equal(cleanIntro("<p>你好&nbsp;世界</p><br/><b>第二行</b>"), "你好 世界\n第二行");
});

test("format: buildReaderUrl roundtrips bookUrl and chapter index losslessly", () => {
  const urls = [
    "https://example.test/book/123?foo=bar&baz=1",
    "https://中文书源.test/诡秘之主/index.html",
    "local://book/a b c#frag",
  ];
  for (const bookUrl of urls) {
    for (const idx of [0, 1, 98, 1927]) {
      const built = buildReaderUrl(bookUrl, idx);
      const parsed = new URL(built, "http://127.0.0.1");
      assert.equal(parsed.pathname, "/reader");
      assert.equal(parsed.searchParams.get("url"), bookUrl);
      assert.equal(parsed.searchParams.get("index"), String(idx));
    }
  }
});
