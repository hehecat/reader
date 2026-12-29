import assert from "node:assert/strict";
import test from "node:test";
import {
  CHUNK_RELOAD_COOLDOWN_MS,
  isChunkLoadError,
  tryRecoverFromChunkError,
  type StorageLike,
} from "./chunkRecovery.ts";

function makeMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

test("isChunkLoadError matches browser dynamic import and CSS preload failures", () => {
  assert.equal(
    isChunkLoadError(new TypeError("Failed to fetch dynamically imported module: https://x/static/LibraryPage-abc.js")),
    true,
  );
  assert.equal(isChunkLoadError(new Error("Importing a module script failed.")), true);
  assert.equal(isChunkLoadError(new Error("error loading dynamically imported module")), true);
  assert.equal(isChunkLoadError(new Error("Unable to preload CSS for /static/LibraryPage-abc.css")), true);
  assert.equal(isChunkLoadError(new Error("ChunkLoadError: Loading chunk 3 failed.")), true);
  assert.equal(isChunkLoadError(new Error("Network timeout")), false);
  assert.equal(isChunkLoadError(null), false);
});

test("tryRecoverFromChunkError reloads once and suppresses loops within cooldown", () => {
  const storage = makeMemoryStorage();
  let reloads = 0;
  const reload = () => {
    reloads += 1;
  };

  assert.equal(tryRecoverFromChunkError({ storage, now: 100_000, reload }), true);
  assert.equal(reloads, 1);

  // 冷却窗口内拒绝重复刷新，防止白屏或死循环
  assert.equal(tryRecoverFromChunkError({ storage, now: 100_000 + CHUNK_RELOAD_COOLDOWN_MS - 1, reload }), false);
  assert.equal(reloads, 1);

  // 超过冷却窗口后允许再次恢复
  assert.equal(tryRecoverFromChunkError({ storage, now: 100_000 + CHUNK_RELOAD_COOLDOWN_MS, reload }), true);
  assert.equal(reloads, 2);
});

test("tryRecoverFromChunkError refuses auto-reload when storage throws", () => {
  let reloads = 0;
  const brokenStorage: StorageLike = {
    getItem() {
      throw new Error("SecurityError");
    },
    setItem() {
      throw new Error("SecurityError");
    },
  };
  assert.equal(
    tryRecoverFromChunkError({
      storage: brokenStorage,
      now: 100_000,
      reload: () => {
        reloads += 1;
      },
    }),
    false,
  );
  assert.equal(reloads, 0);
});
