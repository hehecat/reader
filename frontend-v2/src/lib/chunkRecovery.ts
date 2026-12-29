import { lazy, type ComponentType, type LazyExoticComponent } from "react";

const RELOAD_STAMP_KEY = "reader.chunk_reload_at";
export const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

const CHUNK_ERROR_PATTERNS = [
  "failed to fetch dynamically imported module",
  "importing a module script failed",
  "error loading dynamically imported module",
  "unable to preload css",
  "loading chunk",
  "loading css chunk",
  "chunkloaderror",
];

function extractErrorMessage(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message?: unknown }).message ?? "");
  }
  return "";
}

/**
 * 判断错误是否为前端发版后旧页面加载失效分包（JS/CSS chunk 404）所致。
 */
export function isChunkLoadError(err: unknown): boolean {
  const msg = extractErrorMessage(err).toLowerCase();
  if (!msg) return false;
  return CHUNK_ERROR_PATTERNS.some((pattern) => msg.includes(pattern));
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

/**
 * 尝试通过刷新页面拉取新版入口 HTML 与分包清单。
 * 使用冷却窗口（15s）防止后端不可用或离线时陷入循环刷新。
 */
export function tryRecoverFromChunkError(options?: {
  storage?: StorageLike | null;
  now?: number;
  reload?: () => void;
}): boolean {
  const storage = options?.storage === undefined ? getDefaultStorage() : options.storage;
  const now = options?.now ?? Date.now();
  const reload =
    options?.reload ??
    (() => {
      if (typeof window !== "undefined") {
        window.location.reload();
      }
    });

  if (storage) {
    try {
      const raw = storage.getItem(RELOAD_STAMP_KEY);
      const last = raw ? Number(raw) : 0;
      if (Number.isFinite(last) && last > 0 && now - last < CHUNK_RELOAD_COOLDOWN_MS) {
        return false;
      }
      storage.setItem(RELOAD_STAMP_KEY, String(now));
    } catch {
      // sessionStorage 不可用时保守拒绝自动刷新，交由 ErrorBoundary 提示手动刷新
      return false;
    }
  }

  reload();
  return true;
}

/**
 * 注册 Vite `vite:preloadError` 全局监听器，在旧标签页动态导入失效分包时自动恢复。
 */
export function installVitePreloadErrorHandler(): void {
  if (typeof window === "undefined") return;
  window.addEventListener("vite:preloadError", (event) => {
    if (tryRecoverFromChunkError()) {
      event.preventDefault();
    }
  });
}

/**
 * 带旧分包失效自动恢复的 React.lazy 封装。
 */
export function lazyWithRetry<T extends ComponentType<Record<string, never>>>(
  importer: () => Promise<{ default: T }>,
): LazyExoticComponent<T> {
  return lazy(() =>
    importer().catch((err: unknown) => {
      if (isChunkLoadError(err) && tryRecoverFromChunkError()) {
        // 页面正在重载，挂起渲染避免在刷新前闪烁错误页
        return new Promise<{ default: T }>(() => {});
      }
      throw err;
    }),
  );
}
