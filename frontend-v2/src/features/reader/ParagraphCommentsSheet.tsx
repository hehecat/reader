import {
  ChevronDown,
  Flame,
  Clock,
  MessageSquare,
  ThumbsUp,
} from "lucide-react";
import * as React from "react";
import { resolveImageUrl } from "@/api/client";
import {
  featuresApi,
  type ParagraphCommentItem,
} from "@/api/endpoints";
import { cn } from "@/lib/cn";
import { formatRelativeTime } from "@/lib/format";
import { Button } from "@/ui/Button";
import { EmptyView, Spinner } from "@/ui/Controls";
import { Sheet, SheetTabPanel, SheetTabs, useSheetTabDirection } from "@/ui/Sheet";

export interface ParagraphCommentsSheetProps {
  open: boolean;
  onClose: () => void;
  chapterUrl: string;
  itemVersion?: string;
  paraIndex: number | null;
  paraText: string;
  initialCount?: number;
}

type SortTab = "hot" | "new";
const SORT_TAB_ORDER = ["hot", "new"] as const;

function formatCommentTime(ts?: number): string {
  if (!ts || ts <= 0) return "";
  // fq-api returns Unix seconds; convert to ms if needed
  const ms = ts < 10_000_000_000 ? ts * 1000 : ts;
  return formatRelativeTime(ms);
}

function CommentImage({ url }: { url: string }) {
  const [broken, setBroken] = React.useState(false);
  const proxied = React.useMemo(() => resolveImageUrl(url) ?? url, [url]);

  if (broken) {
    return (
      <a
        href={proxied}
        target="_blank"
        rel="noreferrer"
        className="inline-flex min-h-10 items-center rounded-lg border border-line/70 bg-subtle/60 px-2.5 py-1.5 text-xs text-ink-muted hover:text-ink"
      >
        查看原图
      </a>
    );
  }

  return (
    <a
      href={proxied}
      target="_blank"
      rel="noreferrer"
      className="block overflow-hidden rounded-xl border border-line/70 bg-subtle/50"
    >
      <img
        src={proxied}
        alt="段评配图"
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="max-h-36 max-w-[180px] object-cover"
      />
    </a>
  );
}

function CommentAvatar({ name, avatar }: { name?: string; avatar?: string }) {
  const [broken, setBroken] = React.useState(false);
  const initial = (name || "读").trim().charAt(0) || "读";
  const src = React.useMemo(
    () => (avatar ? (resolveImageUrl(avatar) ?? avatar) : undefined),
    [avatar],
  );

  if (src && !broken) {
    return (
      <img
        src={src}
        alt={name || "读者"}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className="size-7 shrink-0 rounded-full border border-line/70 object-cover"
      />
    );
  }
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-line/70 bg-subtle text-xs font-medium text-ink-secondary select-none">
      {initial}
    </span>
  );
}

function CommentRow({
  item,
  chapterUrl,
}: {
  item: ParagraphCommentItem;
  chapterUrl: string;
}) {
  const commentId = item.comment_id ?? "";
  const replyTotal = item.reply_count ?? 0;

  const [repliesOpen, setRepliesOpen] = React.useState(false);
  const [replies, setReplies] = React.useState<ParagraphCommentItem[]>([]);
  const [replyCursor, setReplyCursor] = React.useState("");
  const [replyHasMore, setReplyHasMore] = React.useState(false);
  const [loadingReplies, setLoadingReplies] = React.useState(false);
  const [replyError, setReplyError] = React.useState<string | null>(null);

  const loadReplies = React.useCallback(
    async (cursor = "", append = false) => {
      if (!commentId) return;
      setLoadingReplies(true);
      setReplyError(null);
      try {
        const res = await featuresApi.getParagraphCommentReplies({
          chapterUrl,
          commentId,
          count: 15,
          cursor,
        });
        setReplies((prev) => (append ? [...prev, ...(res.replies ?? [])] : (res.replies ?? [])));
        setReplyCursor(res.cursor ?? "");
        setReplyHasMore(Boolean(res.has_more));
      } catch (err) {
        setReplyError(err instanceof Error ? err.message : "加载回复失败");
      } finally {
        setLoadingReplies(false);
      }
    },
    [chapterUrl, commentId],
  );

  const toggleReplies = () => {
    if (repliesOpen) {
      setRepliesOpen(false);
      return;
    }
    setRepliesOpen(true);
    if (replies.length === 0) {
      void loadReplies("", false);
    }
  };

  return (
    <article className="py-3.5 first:pt-1">
      <div className="flex items-start gap-2.5">
        <CommentAvatar name={item.user_name} avatar={item.avatar} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="truncate text-[12.5px] font-medium text-ink">
              {item.user_name || "匿名读者"}
            </span>
            {item.is_author ? (
              <span className="rounded-full bg-accent-soft px-1.5 py-0.5 text-xs font-medium text-accent">
                作者
              </span>
            ) : null}
            {item.titles?.slice(0, 2).map((t) => (
              <span
                key={t}
                className="rounded-full bg-subtle px-1.5 py-0.5 text-xs text-ink-muted"
              >
                {t}
              </span>
            ))}
            <span className="ml-auto shrink-0 text-xs tabular-nums text-ink-muted">
              {formatCommentTime(item.create_time)}
            </span>
          </div>

          {item.text ? (
            <p className="mt-1.5 whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-ink">
              {item.text}
            </p>
          ) : null}

          {item.images && item.images.length > 0 ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {item.images.map((img, i) => (
                <CommentImage key={`${img.url}-${i}`} url={img.url} />
              ))}
            </div>
          ) : null}

          <div className="mt-2 flex items-center gap-4 text-xs text-ink-muted tabular-nums">
            <span className="inline-flex items-center gap-1">
              <ThumbsUp className="size-3" />
              <span>{item.digg_count ?? 0}</span>
            </span>
            {replyTotal > 0 && commentId ? (
              <button
                type="button"
                onClick={toggleReplies}
                className="relative -my-2 inline-flex min-h-10 cursor-pointer items-center gap-1 font-medium text-ink-secondary transition-colors hover:text-accent before:absolute before:-inset-x-2 before:-inset-y-0.5 before:content-['']"
              >
                <MessageSquare className="size-3" />
                <span>
                  {repliesOpen ? "收起回复" : `${replyTotal} 条回复`}
                </span>
                <ChevronDown
                  className={cn(
                    "size-3 transition-transform",
                    repliesOpen && "rotate-180",
                  )}
                />
              </button>
            ) : null}
          </div>

          {/* Nested Replies */}
          {repliesOpen ? (
            <div className="mt-2.5 space-y-2.5 border-l-2 border-line/80 pl-3">
              {loadingReplies && replies.length === 0 ? (
                <div className="py-2">
                  <Spinner label="加载回复…" />
                </div>
              ) : replyError ? (
                <p className="text-xs text-danger">{replyError}</p>
              ) : replies.length === 0 ? (
                <p className="text-xs text-ink-muted">暂无回复</p>
              ) : (
                <>
                  {replies.map((rep, idx) => (
                    <div key={rep.reply_id || idx} className="space-y-1">
                      <div className="flex items-center gap-1.5 text-xs">
                        <span className="font-medium text-ink">
                          {rep.user_name || "匿名读者"}
                        </span>
                        {rep.is_author ? (
                          <span className="rounded-full bg-accent-soft px-1.5 py-0.5 text-xs font-medium text-accent">
                            作者
                          </span>
                        ) : null}
                        {rep.reply_to_user_name ? (
                          <span className="text-ink-muted">
                            回复 <span className="text-ink-secondary">{rep.reply_to_user_name}</span>
                          </span>
                        ) : null}
                        <span className="ml-auto text-xs text-ink-muted tabular-nums">
                          {formatCommentTime(rep.create_time)}
                        </span>
                      </div>
                      {rep.text ? (
                        <p className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-ink-secondary">
                          {rep.text}
                        </p>
                      ) : null}
                    </div>
                  ))}
                  {replyHasMore ? (
                    <button
                      type="button"
                      disabled={loadingReplies}
                      onClick={() => void loadReplies(replyCursor, true)}
                      className="relative inline-flex min-h-10 cursor-pointer items-center text-xs font-medium text-accent hover:underline disabled:opacity-50 before:absolute before:-inset-x-2 before:-inset-y-0.5 before:content-['']"
                    >
                      {loadingReplies ? "加载中…" : "加载更多回复"}
                    </button>
                  ) : null}
                </>
              )}
            </div>
          ) : null}
        </div>
      </div>
    </article>
  );
}

export function ParagraphCommentsSheet({
  open,
  onClose,
  chapterUrl,
  itemVersion = "",
  paraIndex,
  paraText,
  initialCount = 0,
}: ParagraphCommentsSheetProps) {
  const [sortTab, setSortTab] = React.useState<SortTab>("hot");
  const sortTabs = useSheetTabDirection(sortTab, setSortTab, SORT_TAB_ORDER);

  const [comments, setComments] = React.useState<ParagraphCommentItem[]>([]);
  const [cursor, setCursor] = React.useState("");
  const [hasMore, setHasMore] = React.useState(false);
  const [total, setTotal] = React.useState(initialCount);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const fetchList = React.useCallback(
    async (nextCursor: string, append: boolean, signal?: AbortSignal) => {
      if (paraIndex === null || !chapterUrl) return;
      setLoading(true);
      setError(null);
      try {
        const res = await featuresApi.getParagraphComments(
          {
            chapterUrl,
            paraIndex,
            count: 20,
            cursor: nextCursor,
            sort: sortTab === "hot" ? 0 : 1,
            itemVersion,
          },
          signal,
        );
        if (signal?.aborted) return;
        setComments((prev) => (append ? [...prev, ...(res.comments ?? [])] : (res.comments ?? [])));
        setCursor(res.cursor ?? "");
        setHasMore(Boolean(res.has_more));
        setTotal(res.total || initialCount);
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : "加载段评失败");
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [chapterUrl, itemVersion, paraIndex, sortTab, initialCount],
  );

  React.useEffect(() => {
    if (!open || paraIndex === null || !chapterUrl) return;
    setComments([]);
    setCursor("");
    setHasMore(false);
    setTotal(initialCount);
    const controller = new AbortController();
    void fetchList("", false, controller.signal);
    return () => controller.abort();
  }, [open, paraIndex, chapterUrl, sortTab, initialCount, fetchList]);

  return (
    <Sheet
      open={open && paraIndex !== null}
      onClose={onClose}
      side="right"
      size="md"
      mobileHeight="full"
      title={paraIndex !== null ? `段评 · 第 ${paraIndex + 1} 段` : "段评"}
      subtitle={total > 0 ? `共 ${total} 条读者想法` : undefined}
      bodyClassName="flex flex-col overflow-hidden p-0"
    >
      {/* Quoted paragraph excerpt + Sort tabs */}
      <div className="shrink-0 space-y-2.5 border-b border-line px-5 pt-2.5 pb-3">
        {paraText ? (
          <p className="line-clamp-2 border-l-2 border-accent/55 pl-2.5 font-serif text-xs leading-relaxed text-ink-secondary">
            “{paraText}”
          </p>
        ) : null}
        <SheetTabs<SortTab>
          layoutId="reader-para-comments-sort"
          ariaLabel="段评排序"
          value={sortTab}
          onChange={sortTabs.onChange}
          options={[
            { value: "hot", label: "最热", icon: <Flame className="size-3.5" /> },
            { value: "new", label: "最新", icon: <Clock className="size-3.5" /> },
          ]}
        />
      </div>

      {/* Scrollable Comments List */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <SheetTabPanel
          activeKey={sortTab}
          direction={sortTabs.direction}
          className="overflow-y-auto overscroll-contain px-5 py-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
        >
          {loading && comments.length === 0 ? (
            <div className="flex h-full items-center justify-center py-12">
              <Spinner label="正在加载段评…" />
            </div>
          ) : error && comments.length === 0 ? (
            <div className="flex h-full items-center justify-center py-12">
              <EmptyView
                compact
                icon={<MessageSquare className="size-5" />}
                title="段评加载失败"
                description={error}
                action={
                  <Button size="sm" variant="secondary" onClick={() => void fetchList("", false)}>
                    重试
                  </Button>
                }
              />
            </div>
          ) : comments.length === 0 ? (
            <div className="flex h-full items-center justify-center py-12">
              <EmptyView
                compact
                icon={<MessageSquare className="size-5" />}
                title="这一段还没有评论"
                description="切换其他带数字气泡的段落看看读者讨论。"
              />
            </div>
          ) : (
            <div className="divide-y divide-line/70">
              {comments.map((cm, idx) => (
                <CommentRow
                  key={cm.comment_id || `${cm.user_id || "u"}-${idx}`}
                  item={cm}
                  chapterUrl={chapterUrl}
                />
              ))}
              {hasMore ? (
                <div className="flex justify-center pt-4 pb-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={loading}
                    onClick={() => void fetchList(cursor, true)}
                    className="min-h-11 px-4"
                  >
                    加载更多段评
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </SheetTabPanel>
      </div>
    </Sheet>
  );
}
