import { useQuery } from "@tanstack/react-query";
import {
  BookMarked,
  BookText,
  ChevronDown,
  ChevronRight,
  HardDrive,
  Settings2,
  Sparkles,
} from "lucide-react";
import * as React from "react";
import { useNavigate } from "react-router-dom";
import { booksApi } from "@/api/endpoints";
import type { Book } from "@/api/types";
import { BookInspectorSheet } from "@/features/book/BookInspectorSheet";
import { cn } from "@/lib/cn";
import {
  buildReaderUrl,
  cleanChapterTitle,
  formatRelativeTime,
  formatUptime,
} from "@/lib/format";
import { useAuthStore } from "@/stores/auth";
import { BookCover } from "@/ui/BookCover";
import { EmptyView } from "@/ui/Controls";
import { PageEnter } from "@/ui/motion";

function getBookCover(book: Book): string | null | undefined {
  return book.customCoverUrl || book.displayCover || book.coverUrl;
}

function isFinished(book: Book): boolean {
  return book.totalChapterNum > 0 && book.durChapterIndex >= book.totalChapterNum - 1;
}

function isStarted(book: Book): boolean {
  return book.durChapterTime > 0 || book.durChapterIndex > 0;
}

function isReading(book: Book): boolean {
  return !isFinished(book) && isStarted(book);
}

function progressPercent(book: Book): number {
  if (book.totalChapterNum <= 0) return 0;
  return Math.min(
    100,
    Math.max(0, Math.floor(((book.durChapterIndex + 1) / book.totalChapterNum) * 100)),
  );
}

function startOfDayMs(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

type FootprintFilter = "all" | "reading" | "finished";
type TimeBucket = "today" | "week" | "earlier";

const BUCKET_LABELS: Record<TimeBucket, string> = {
  today: "今天",
  week: "近 7 天",
  earlier: "更早",
};

const ONE_DAY_MS = 86_400_000;

export default function MePage() {
  const navigate = useNavigate();
  const system = useAuthStore((s) => s.system);
  const user = useAuthStore((s) => s.user);

  const [footprintFilter, setFootprintFilter] = React.useState<FootprintFilter>("all");
  const [footprintExpanded, setFootprintExpanded] = React.useState(false);
  const [inspected, setInspected] = React.useState<{
    book: Book;
    tab: "overview" | "toc" | "sources";
  } | null>(null);

  const { data: shelf = [], isLoading } = useQuery({
    queryKey: ["shelf"],
    queryFn: () => booksApi.getShelf(false),
    staleTime: 30_000,
  });

  const stats = React.useMemo(() => {
    let reading = 0;
    let finished = 0;
    let readChapters = 0;
    for (const b of shelf) {
      if (isFinished(b)) finished += 1;
      else if (isReading(b)) reading += 1;
      if (isStarted(b)) readChapters += Math.max(1, b.durChapterIndex + 1);
    }
    return { total: shelf.length, reading, finished, readChapters };
  }, [shelf]);

  const sortedByRecent = React.useMemo(
    () =>
      [...shelf].sort(
        (a, b) => (b.durChapterTime || b.createdAt || 0) - (a.durChapterTime || a.createdAt || 0),
      ),
    [shelf],
  );

  const footprintGroups = React.useMemo(() => {
    const todayStart = startOfDayMs(new Date());
    const weekStart = todayStart - 6 * ONE_DAY_MS;

    const touched = sortedByRecent.filter((b) => isStarted(b));
    const source = touched.length > 0 ? touched : sortedByRecent;
    const filtered = source.filter((b) => {
      if (footprintFilter === "reading") return isReading(b);
      if (footprintFilter === "finished") return isFinished(b);
      return true;
    });

    const visible = footprintExpanded ? filtered : filtered.slice(0, 8);
    const map: Record<TimeBucket, Book[]> = { today: [], week: [], earlier: [] };
    for (const b of visible) {
      const ts = b.durChapterTime || b.createdAt || 0;
      if (ts >= todayStart) map.today.push(b);
      else if (ts >= weekStart) map.week.push(b);
      else map.earlier.push(b);
    }

    const buckets = (["today", "week", "earlier"] as const)
      .filter((key) => map[key].length > 0)
      .map((key) => ({ key, books: map[key] }));

    return { buckets, totalCount: filtered.length, hasMore: filtered.length > 8 };
  }, [sortedByRecent, footprintFilter, footprintExpanded]);

  const openReader = (book: Book) => {
    navigate(buildReaderUrl(book.bookUrl, book.durChapterIndex));
  };

  return (
    <PageEnter className="mx-auto flex w-full max-w-3xl flex-col gap-9 px-4 pt-3 pb-24 sm:px-6 md:px-8 md:pt-6">
      {/* 1. Identity Header + Borderless Tonal Reading Stats Strip */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-baseline gap-2.5">
            <h1 className="font-serif text-xl font-semibold tracking-tight text-ink">
              {system?.secure && user ? user.username : "本地书房"}
            </h1>
            <span className="font-mono text-xs text-ink-muted">
              v{system?.version || "6.0"}
              {system?.uptimeSeconds ? ` · 运行 ${formatUptime(system.uptimeSeconds)}` : ""}
            </span>
          </div>

          <button
            type="button"
            onClick={() => navigate("/settings")}
            className="inline-flex min-h-10 cursor-pointer items-center gap-1.5 text-xs font-medium text-ink-secondary transition-colors hover:text-ink"
          >
            <Settings2 className="size-3.5" />
            偏好设置
          </button>
        </div>

        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-xl bg-subtle/50 px-5 py-3.5 sm:grid-cols-4 tabular-nums">
          <div>
            <dt className="text-[11px] text-ink-muted">在读</dt>
            <dd className="mt-1 font-mono text-sm font-medium text-ink">
              {isLoading ? "—" : `${stats.reading} 本`}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-ink-muted">藏书</dt>
            <dd className="mt-1 font-mono text-sm font-medium text-ink">
              {isLoading ? "—" : `${stats.total} 本`}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-ink-muted">已读完</dt>
            <dd className="mt-1 font-mono text-sm font-medium text-ink">
              {isLoading ? "—" : `${stats.finished} 本`}
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-ink-muted">累计翻阅</dt>
            <dd className="mt-1 font-mono text-sm font-medium text-ink">
              {isLoading ? "—" : `${stats.readChapters.toLocaleString()} 章`}
            </dd>
          </div>
        </dl>
      </section>

      {/* 2. Borderless Chronological Reading Footprint */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-serif text-sm font-semibold text-ink">阅读足迹</h2>
          <div className="flex items-center gap-4 text-xs" role="tablist" aria-label="足迹筛选">
            {(
              [
                { value: "all", label: "全部" },
                { value: "reading", label: "在读" },
                { value: "finished", label: "已读完" },
              ] as const
            ).map((tab) => {
              const active = footprintFilter === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setFootprintFilter(tab.value);
                    setFootprintExpanded(false);
                  }}
                  className={cn(
                    "cursor-pointer pb-1 transition-colors",
                    active
                      ? "border-b-2 border-accent font-medium text-ink"
                      : "text-ink-muted hover:text-ink",
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {footprintGroups.buckets.length === 0 ? (
          <EmptyView
            compact
            icon={<BookMarked className="size-5" />}
            title={
              footprintFilter === "finished"
                ? "还没有已读完的作品"
                : footprintFilter === "reading"
                  ? "当前没有正在阅读的书籍"
                  : "暂无阅读足迹"
            }
            description="翻开任意一本书阅读后，足迹会按时间顺序记录在这里"
          />
        ) : (
          <div className="space-y-5">
            {footprintGroups.buckets.map((bucket) => (
              <div key={bucket.key} className="space-y-1">
                <p className="text-[11px] font-medium text-ink-muted">
                  {BUCKET_LABELS[bucket.key]} · {bucket.books.length} 本
                </p>
                <div className="divide-y divide-line/45">
                  {bucket.books.map((book) => {
                    const pct = progressPercent(book);
                    const started = isStarted(book);
                    const done = isFinished(book);
                    return (
                      <div
                        key={book.bookUrl}
                        className="group -mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 transition-colors hover:bg-subtle/35"
                      >
                        <button
                          type="button"
                          onClick={() => openReader(book)}
                          className="flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 text-left"
                        >
                          <BookCover
                            src={getBookCover(book)}
                            referer={book.origin}
                            title={book.name}
                            author={book.author}
                            interactive={false}
                            className="w-9 shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline gap-2">
                              <span className="truncate font-serif text-sm font-medium text-ink transition-colors group-hover:text-accent">
                                {book.name}
                              </span>
                              <span className="shrink-0 text-xs text-ink-muted tabular-nums">
                                {done ? "已读完" : started ? `${pct}%` : "未读"}
                                {book.durChapterTime
                                  ? ` · ${formatRelativeTime(book.durChapterTime)}`
                                  : ""}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-xs text-ink-muted">
                              {cleanChapterTitle(book.durChapterTitle) ||
                                (book.durChapterIndex > 0
                                  ? `第 ${book.durChapterIndex + 1} 章`
                                  : "尚未开始阅读")}
                              {book.totalChapterNum > 0
                                ? ` · ${Math.min(book.durChapterIndex + 1, book.totalChapterNum)}/${book.totalChapterNum} 章`
                                : ""}
                            </p>
                          </div>
                        </button>

                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openReader(book)}
                            className="min-h-10 cursor-pointer px-2 text-xs font-medium text-accent transition-opacity hover:opacity-75"
                          >
                            {started ? "续读" : "开卷"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setInspected({ book, tab: "overview" })}
                            aria-label={`查看《${book.name}》详情`}
                            className="flex size-9 cursor-pointer items-center justify-center text-ink-muted transition-colors hover:text-ink"
                          >
                            <ChevronRight className="size-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}

            {footprintGroups.hasMore ? (
              <div className="pt-1 text-center">
                <button
                  type="button"
                  onClick={() => setFootprintExpanded((v) => !v)}
                  className="inline-flex min-h-10 cursor-pointer items-center gap-1 text-xs font-medium text-ink-secondary transition-colors hover:text-ink"
                >
                  {footprintExpanded
                    ? "收起更多足迹"
                    : `展开全部 ${footprintGroups.totalCount} 条足迹`}
                  <ChevronDown
                    className={cn(
                      "size-3.5 transition-transform",
                      footprintExpanded && "rotate-180",
                    )}
                  />
                </button>
              </div>
            ) : null}
          </div>
        )}
      </section>

      {/* 3. Borderless Tool & Source Links */}
      <section className="space-y-2 border-t border-line/60 pt-8">
        <h2 className="font-serif text-sm font-semibold text-ink">书源与数据</h2>
        <div className="divide-y divide-line/45">
          {[
            {
              title: "书源管理",
              desc: "导入订阅书源、测速筛选与规则调试",
              icon: BookText,
              to: "/studio/sources",
            },
            {
              title: "正文净化规则",
              desc: "管理正则替换规则并实时预览效果",
              icon: Sparkles,
              to: "/studio/purify",
            },
            {
              title: "备份与缓存管理",
              desc: "WebDAV 备份恢复、章节与封面缓存清理",
              icon: HardDrive,
              to: "/settings?tab=storage",
            },
          ].map((row) => {
            const Icon = row.icon;
            return (
              <button
                key={row.to}
                type="button"
                onClick={() => navigate(row.to)}
                className="group -mx-2 flex min-h-12 w-[calc(100%+1rem)] cursor-pointer items-center justify-between gap-3 rounded-lg px-2 py-3 text-left transition-colors hover:bg-subtle/35 hover:text-accent"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <Icon className="size-4 shrink-0 text-ink-muted transition-colors group-hover:text-accent" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink transition-colors group-hover:text-accent">
                      {row.title}
                    </p>
                    <p className="truncate text-xs text-ink-muted">{row.desc}</p>
                  </div>
                </div>
                <ChevronRight className="size-4 shrink-0 text-ink-muted transition-transform group-hover:translate-x-0.5 group-hover:text-accent" />
              </button>
            );
          })}
        </div>
      </section>

      <BookInspectorSheet
        open={Boolean(inspected)}
        onClose={() => setInspected(null)}
        book={inspected?.book ?? null}
        initialTab={inspected?.tab ?? "overview"}
      />
    </PageEnter>
  );
}
