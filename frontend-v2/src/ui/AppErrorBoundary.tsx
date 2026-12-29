import { Component, type ErrorInfo, type ReactNode } from "react";
import { isChunkLoadError, tryRecoverFromChunkError } from "@/lib/chunkRecovery";

interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  error: Error | null;
  isChunkError: boolean;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = {
    error: null,
    isChunkError: false,
  };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return {
      error,
      isChunkError: isChunkLoadError(error),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    if (isChunkLoadError(error) && tryRecoverFromChunkError()) {
      return;
    }
    console.error("[AppErrorBoundary]", error, info.componentStack);
  }

  render() {
    const { error, isChunkError } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="flex min-h-screen items-center justify-center bg-bg px-6 py-12 text-ink">
        <div className="w-full max-w-md rounded-2xl border border-line bg-elevated p-6 shadow-[var(--shadow-md)]">
          <h1 className="text-base font-semibold text-ink">
            {isChunkError ? "应用已更新，需要刷新页面" : "页面加载遇到问题"}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-muted">
            {isChunkError
              ? "检测到当前标签页引用的旧版脚本已失效。请刷新页面以加载最新版本，无需手动清理站点数据。"
              : "渲染过程中发生意外错误。您可以尝试刷新页面或返回书架。"}
          </p>
          <div className="mt-5 flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex h-9 cursor-pointer items-center justify-center rounded-xl bg-accent px-4 text-sm font-medium text-white transition-opacity hover:opacity-90"
            >
              刷新页面
            </button>
            <button
              type="button"
              onClick={() => window.location.assign("/")}
              className="inline-flex h-9 cursor-pointer items-center justify-center rounded-xl border border-line bg-surface px-4 text-sm font-medium text-ink transition-colors hover:border-line-strong"
            >
              返回书架
            </button>
          </div>
        </div>
      </div>
    );
  }
}
