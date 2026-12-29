import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Eye, EyeOff, Folder, FolderPlus, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react";
import { Reorder, useDragControls } from "motion/react";
import * as React from "react";
import { booksApi } from "@/api/endpoints";
import type { BookGroupWithCount } from "@/api/types";
import { cn } from "@/lib/cn";
import { usePrefsStore } from "@/stores/prefs";
import { notify } from "@/stores/toast";
import { Button, IconButton } from "@/ui/Button";
import { Badge, InlineConfirm, Spinner } from "@/ui/Controls";
import { Input } from "@/ui/Input";
import { SPRING_SNAPPY, useReducedMotion } from "@/ui/motion";
import { Sheet } from "@/ui/Sheet";
import {
  haveSameOrder,
  parseRecentDaysInput,
  RECENT_DAYS_MAX,
  RECENT_DAYS_MIN,
} from "./shelfGroups";

export interface GroupManagerSheetProps {
  open: boolean;
  onClose: () => void;
  recentCount: number;
  ungroupedCount: number;
}

const PRESET_GROUPS = ["正在追更", "养肥待宰", "完结精选", "古典名著"];

const ROW_CLASS =
  "group py-2.5 transition-colors sm:rounded-2xl sm:border sm:border-line sm:bg-elevated/85 sm:px-3.5 sm:hover:border-line-strong";

interface SortableGroupRowProps {
  group: BookGroupWithCount;
  isEditing: boolean;
  editDraft: string;
  isSaving: boolean;
  isToggling: boolean;
  isDeleting: boolean;
  isDragging: boolean;
  reordering: boolean;
  reduced: boolean;
  constraintsRef: React.RefObject<HTMLDivElement | null>;
  onEditDraftChange: (v: string) => void;
  onStartEditing: (group: BookGroupWithCount) => void;
  onCancelEditing: () => void;
  onCommitRename: (group: BookGroupWithCount) => void;
  onToggleVisibility: (group: BookGroupWithCount) => void;
  onDelete: (group: BookGroupWithCount) => Promise<void>;
  onDragStart: (groupId: number) => void;
  onDragEnd: () => void;
}

function SortableGroupRow({
  group,
  isEditing,
  editDraft,
  isSaving,
  isToggling,
  isDeleting,
  isDragging,
  reordering,
  reduced,
  constraintsRef,
  onEditDraftChange,
  onStartEditing,
  onCancelEditing,
  onCommitRename,
  onToggleVisibility,
  onDelete,
  onDragStart,
  onDragEnd,
}: SortableGroupRowProps) {
  const dragControls = useDragControls();
  const canDrag = !isEditing && !reordering;

  return (
    <Reorder.Item
      as="div"
      value={group}
      dragListener={false}
      dragControls={dragControls}
      dragConstraints={constraintsRef}
      dragElastic={0.08}
      layout={reduced ? undefined : "position"}
      transition={SPRING_SNAPPY}
      onDragEnd={onDragEnd}
      className={cn(
        ROW_CLASS,
        "relative select-none",
        isEditing && "sm:border-accent/55 sm:bg-elevated sm:shadow-[var(--shadow-sm)]",
        isDragging && "z-20 bg-elevated shadow-[var(--shadow-md)] sm:border-accent/55",
      )}
    >
      {isEditing ? (
        <div className="space-y-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <input
              type="text"
              autoFocus
              value={editDraft}
              disabled={isSaving}
              onChange={(e) => onEditDraftChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  onCommitRename(group);
                } else if (e.key === "Escape") {
                  e.stopPropagation();
                  onCancelEditing();
                }
              }}
              className="h-8 min-w-0 flex-1 rounded-lg border border-accent/60 bg-bg px-2.5 text-[13px] text-ink outline-none ring-2 ring-accent/15"
            />
            <IconButton
              size="sm"
              tone="accent"
              disabled={isSaving || !editDraft.trim()}
              aria-label="保存重命名"
              onClick={() => onCommitRename(group)}
            >
              <Check className="size-3.5" />
            </IconButton>
            <IconButton
              size="sm"
              disabled={isSaving}
              aria-label="取消重命名"
              onClick={onCancelEditing}
            >
              <X className="size-3.5" />
            </IconButton>
          </div>
          <p className="px-0.5 text-xs text-ink-muted">按 Enter 保存 · Esc 取消</p>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <span
              role="button"
              tabIndex={-1}
              aria-label={`拖动排序 ${group.name}`}
              title="按住拖动调整分组顺序"
              style={{ touchAction: "none" }}
              onPointerDown={(e) => {
                if (!canDrag) return;
                e.preventDefault();
                onDragStart(group.id);
                dragControls.start(e);
              }}
              className={cn(
                "flex size-7 shrink-0 items-center justify-center rounded-xl transition-transform",
                canDrag
                  ? "cursor-grab active:scale-95 active:cursor-grabbing"
                  : "cursor-default opacity-60",
                group.show === false
                  ? "bg-subtle text-ink-muted"
                  : "bg-accent-soft/75 text-accent",
              )}
            >
              {group.show === false ? (
                <EyeOff className="size-3.5" />
              ) : (
                <Folder className="size-3.5" />
              )}
            </span>

            <button
              type="button"
              onClick={() => onStartEditing(group)}
              className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
              title="点击原地重命名"
            >
              <span className="truncate text-[13.5px] font-medium text-ink">{group.name}</span>
              <Badge className="shrink-0">{group.bookCount} 本</Badge>
              {group.show === false ? (
                <Badge tone="warn" className="shrink-0">
                  已隐藏
                </Badge>
              ) : null}
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <IconButton
              size="sm"
              active={group.show === false}
              disabled={isToggling || reordering}
              aria-label={
                group.show === false ? `取消隐藏 ${group.name}` : `私密隐藏 ${group.name}`
              }
              title={
                group.show === false
                  ? "恢复公开显示（在书架顶栏与全部列表中展示）"
                  : "设为私密隐藏（从书架顶栏与全部列表中彻底隐藏）"
              }
              onClick={() => onToggleVisibility(group)}
              className="opacity-80 transition-opacity group-hover:opacity-100"
            >
              {group.show === false ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
            </IconButton>
            <IconButton
              size="sm"
              disabled={reordering}
              aria-label={`重命名 ${group.name}`}
              onClick={() => onStartEditing(group)}
              className="opacity-70 transition-opacity group-hover:opacity-100"
            >
              <Pencil className="size-3.5" />
            </IconButton>
            <InlineConfirm
              confirmLabel="确认删除"
              busy={isDeleting}
              onConfirm={() => onDelete(group)}
              trigger={(arm) => (
                <IconButton
                  size="sm"
                  tone="danger"
                  disabled={reordering}
                  aria-label={`删除 ${group.name}`}
                  onClick={arm}
                  className="opacity-70 transition-opacity group-hover:opacity-100"
                >
                  <Trash2 className="size-3.5" />
                </IconButton>
              )}
            />
          </div>
        </div>
      )}
    </Reorder.Item>
  );
}

export function GroupManagerSheet({
  open,
  onClose,
  recentCount,
  ungroupedCount,
}: GroupManagerSheetProps) {
  const queryClient = useQueryClient();
  const reduced = useReducedMotion();

  const showRecentGroup = usePrefsStore((s) => s.showRecentGroup);
  const showUngroupedGroup = usePrefsStore((s) => s.showUngroupedGroup);
  const recentGroupDays = usePrefsStore((s) => s.recentGroupDays);
  const setShowRecentGroup = usePrefsStore((s) => s.setShowRecentGroup);
  const setShowUngroupedGroup = usePrefsStore((s) => s.setShowUngroupedGroup);
  const setRecentGroupDays = usePrefsStore((s) => s.setRecentGroupDays);

  const { data: rawGroups = [], isLoading } = useQuery({
    queryKey: ["groups"],
    queryFn: () => booksApi.getGroups(),
    enabled: open,
    staleTime: 30_000,
  });

  // Only show user-created groups (id > 0); backend system pseudo-groups use negative IDs
  const groups = React.useMemo(() => rawGroups.filter((g) => g.id > 0), [rawGroups]);
  const totalGroupedBooks = React.useMemo(
    () => groups.reduce((acc, g) => acc + (g.bookCount || 0), 0),
    [groups],
  );

  const [orderedGroups, setOrderedGroups] = React.useState<BookGroupWithCount[]>(groups);
  const orderedGroupsRef = React.useRef<BookGroupWithCount[]>(groups);
  orderedGroupsRef.current = orderedGroups;

  const [draggingId, setDraggingId] = React.useState<number | null>(null);
  const [reordering, setReordering] = React.useState(false);
  const dragSnapshotRef = React.useRef<BookGroupWithCount[]>([]);
  const dragCancelledRef = React.useRef(false);
  const customListRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (draggingId === null && !reordering) {
      setOrderedGroups(groups);
    }
  }, [groups, draggingId, reordering]);

  // 拖动期间支持 Esc / pointercancel 取消拖动并恢复原顺序
  React.useEffect(() => {
    if (draggingId === null) return;
    const cancelDrag = () => {
      dragCancelledRef.current = true;
      setOrderedGroups(dragSnapshotRef.current);
      setDraggingId(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        cancelDrag();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("pointercancel", cancelDrag, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("pointercancel", cancelDrag, true);
    };
  }, [draggingId]);

  const [newName, setNewName] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  const [editingRecentDays, setEditingRecentDays] = React.useState(false);
  const [recentDaysDraft, setRecentDaysDraft] = React.useState(String(recentGroupDays));

  const [editingId, setEditingId] = React.useState<number | null>(null);
  const [editDraft, setEditDraft] = React.useState("");
  const [savingId, setSavingId] = React.useState<number | null>(null);
  const [togglingId, setTogglingId] = React.useState<number | null>(null);
  const [deletingId, setDeletingId] = React.useState<number | null>(null);

  React.useEffect(() => {
    if (!open) {
      setEditingId(null);
      setEditDraft("");
      setEditingRecentDays(false);
      setDraggingId(null);
    }
  }, [open]);

  React.useEffect(() => {
    if (!editingRecentDays) {
      setRecentDaysDraft(String(recentGroupDays));
    }
  }, [recentGroupDays, editingRecentDays]);

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["groups"] }),
      queryClient.invalidateQueries({ queryKey: ["shelf"] }),
    ]);
  };

  const createGroupByName = async (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    if (groups.some((g) => g.name.toLowerCase() === clean.toLowerCase())) {
      notify.info(`分组「${clean}」已存在`);
      return;
    }
    setCreating(true);
    try {
      await booksApi.saveGroup({ name: clean });
      setNewName("");
      await invalidate();
      notify.success(`已新建分组「${clean}」`);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "新建分组失败");
    } finally {
      setCreating(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    await createGroupByName(newName);
  };

  const startEditingRecentDays = () => {
    setEditingId(null);
    setEditDraft("");
    setRecentDaysDraft(String(recentGroupDays));
    setEditingRecentDays(true);
  };

  const cancelEditingRecentDays = () => {
    setEditingRecentDays(false);
    setRecentDaysDraft(String(recentGroupDays));
  };

  const commitRecentDays = () => {
    const parsed = parseRecentDaysInput(recentDaysDraft);
    if (parsed === null) {
      notify.error(`请输入 ${RECENT_DAYS_MIN}～${RECENT_DAYS_MAX} 的整数`);
      return;
    }
    setRecentGroupDays(parsed);
    setEditingRecentDays(false);
    notify.success(`「新加入」已更新为最近 ${parsed} 天`);
  };

  const startEditing = (group: BookGroupWithCount) => {
    setEditingRecentDays(false);
    setEditingId(group.id);
    setEditDraft(group.name);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setEditDraft("");
  };

  const commitRename = async (group: BookGroupWithCount) => {
    const clean = editDraft.trim();
    if (!clean || clean === group.name) {
      cancelEditing();
      return;
    }
    if (groups.some((g) => g.id !== group.id && g.name.toLowerCase() === clean.toLowerCase())) {
      notify.info(`分组「${clean}」已存在`);
      return;
    }
    setSavingId(group.id);
    try {
      await booksApi.saveGroup({ id: group.id, name: clean });
      await invalidate();
      notify.success(`分组已重命名为「${clean}」`);
      cancelEditing();
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "重命名分组失败");
    } finally {
      setSavingId(null);
    }
  };

  const handleToggleVisibility = async (group: BookGroupWithCount) => {
    const nextShow = group.show === false;
    setTogglingId(group.id);
    try {
      await booksApi.saveGroup({ id: group.id, name: group.name, show: nextShow });
      await invalidate();
      notify.success(
        nextShow
          ? `分组「${group.name}」已恢复公开显示`
          : `分组「${group.name}」已设为私密隐藏`,
      );
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "切换分组可见性失败");
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (group: BookGroupWithCount) => {
    setDeletingId(group.id);
    try {
      await booksApi.deleteGroup(group.id);
      await invalidate();
      notify.success(`已删除分组「${group.name}」`);
    } catch (err) {
      notify.error(err instanceof Error ? err.message : "删除分组失败");
    } finally {
      setDeletingId(null);
    }
  };

  const handleDragStart = (groupId: number) => {
    dragCancelledRef.current = false;
    dragSnapshotRef.current = orderedGroupsRef.current;
    setDraggingId(groupId);
  };

  const handleReorder = (nextOrder: BookGroupWithCount[]) => {
    if (dragCancelledRef.current) return;
    setOrderedGroups(nextOrder);
  };

  const handleDragEnd = async () => {
    const wasCancelled = dragCancelledRef.current;
    const previous = dragSnapshotRef.current;
    const current = orderedGroupsRef.current;
    setDraggingId(null);
    dragCancelledRef.current = false;

    if (wasCancelled || previous.length === 0) {
      if (wasCancelled && previous.length > 0) {
        setOrderedGroups(previous);
      }
      return;
    }

    if (haveSameOrder(previous, current)) {
      return;
    }

    setReordering(true);
    try {
      const ids = current.map((g) => g.id);
      await booksApi.reorderGroups(ids);
      queryClient.setQueryData<BookGroupWithCount[]>(["groups"], (old) => {
        if (!old) return old;
        const system = old.filter((g) => g.id <= 0);
        const updatedCustom = current.map((g, idx) => ({
          ...g,
          order: idx + 1,
          orderNum: idx + 1,
        }));
        return [...system, ...updatedCustom];
      });
      await queryClient.invalidateQueries({ queryKey: ["groups"] });
    } catch (err) {
      setOrderedGroups(previous);
      notify.error(err instanceof Error ? err.message : "保存分组顺序失败，已恢复原顺序");
    } finally {
      setReordering(false);
    }
  };

  const duplicateNew =
    newName.trim().length > 0 &&
    groups.some((g) => g.name.toLowerCase() === newName.trim().toLowerCase());

  const parsedDraftDays = parseRecentDaysInput(recentDaysDraft);

  return (
    <Sheet
      open={open}
      onClose={onClose}
      size="sm"
      scrim={false}
      title="书房分组管理"
      subtitle="按住自定义分组左侧图标拖动排序，点击名称原地重命名"
    >
      <div className="space-y-5">
        {/* Create group form */}
        <form onSubmit={handleCreate} className="space-y-2">
          <div className="flex items-center gap-2">
            <Input
              size="sm"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="输入新分组名称…"
              leftIcon={<FolderPlus className="size-3.5" />}
              clearable
              onClear={() => setNewName("")}
              className="flex-1"
            />
            <Button
              type="submit"
              size="sm"
              variant="primary"
              loading={creating}
              disabled={!newName.trim() || duplicateNew}
            >
              <Plus className="size-3.5" />
              新建
            </Button>
          </div>
          {duplicateNew ? (
            <p className="px-1 text-[11px] text-warn">已有同名分组，请换一个名称</p>
          ) : null}
        </form>

        {/* Summary bar */}
        {!isLoading && groups.length > 0 ? (
          <div className="flex items-center justify-between px-1 text-[11px] text-ink-muted tabular-nums">
            <span>共 {groups.length} 个自定义分组</span>
            <span>已归类 {totalGroupedBooks} 本次</span>
          </div>
        ) : null}

        {/* Unified Group List: 2 fixed groups + draggable custom groups */}
        {isLoading ? (
          <div className="flex justify-center py-12">
            <Spinner label="加载分组…" />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="divide-y divide-line/70 sm:space-y-2 sm:divide-y-0">
              {/* 固定分组 1：新加入 */}
              <div
                data-fixed-group="recent"
                className={cn(
                  ROW_CLASS,
                  editingRecentDays &&
                    "sm:border-accent/55 sm:bg-elevated sm:shadow-[var(--shadow-sm)]",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span
                      className={cn(
                        "flex size-7 shrink-0 items-center justify-center rounded-xl",
                        !showRecentGroup
                          ? "bg-subtle text-ink-muted"
                          : "bg-accent-soft/75 text-accent",
                      )}
                    >
                      {!showRecentGroup ? (
                        <EyeOff className="size-3.5" />
                      ) : (
                        <Folder className="size-3.5" />
                      )}
                    </span>
                    <span className="truncate text-[13.5px] font-medium text-ink">新加入</span>
                    <Badge className="shrink-0">{recentCount} 本</Badge>
                    {!showRecentGroup ? (
                      <Badge tone="warn" className="shrink-0">
                        已隐藏
                      </Badge>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconButton
                      size="sm"
                      active={!showRecentGroup}
                      aria-label={showRecentGroup ? "隐藏 新加入" : "显示 新加入"}
                      title={
                        showRecentGroup
                          ? "从书架顶栏隐藏「新加入」标签（不影响书籍）"
                          : "在书架顶栏显示「新加入」标签"
                      }
                      onClick={() => {
                        const next = !showRecentGroup;
                        setShowRecentGroup(next);
                        notify.success(
                          next
                            ? "已在书架顶栏显示「新加入」"
                            : "已在书架顶栏隐藏「新加入」",
                        );
                      }}
                      className="opacity-80 transition-opacity group-hover:opacity-100"
                    >
                      {!showRecentGroup ? (
                        <EyeOff className="size-3.5" />
                      ) : (
                        <Eye className="size-3.5" />
                      )}
                    </IconButton>
                    <IconButton
                      size="sm"
                      active={editingRecentDays}
                      aria-label="设置 新加入统计天数"
                      title={`设置统计时间（当前最近 ${recentGroupDays} 天）`}
                      onClick={() =>
                        editingRecentDays ? cancelEditingRecentDays() : startEditingRecentDays()
                      }
                      className="opacity-70 transition-opacity group-hover:opacity-100"
                    >
                      <Pencil className="size-3.5" />
                    </IconButton>
                    <IconButton
                      size="sm"
                      disabled
                      aria-label="新加入不可删除"
                      title="固定分组不可删除"
                      className="cursor-not-allowed opacity-30"
                    >
                      <Trash2 className="size-3.5" />
                    </IconButton>
                  </div>
                </div>

                {editingRecentDays ? (
                  <div className="mt-2.5 flex items-center gap-1.5 pl-9.5">
                    <span className="shrink-0 text-xs text-ink-muted">最近</span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={RECENT_DAYS_MIN}
                      max={RECENT_DAYS_MAX}
                      step={1}
                      autoFocus
                      aria-label="新加入统计天数"
                      value={recentDaysDraft}
                      onChange={(e) => setRecentDaysDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitRecentDays();
                        } else if (e.key === "Escape") {
                          e.stopPropagation();
                          cancelEditingRecentDays();
                        }
                      }}
                      className="h-8 w-20 rounded-lg border border-accent/60 bg-bg px-2 text-center text-[13px] text-ink tabular-nums outline-none ring-2 ring-accent/15"
                    />
                    <span className="shrink-0 text-xs text-ink-muted">天（1～365）</span>
                    <div className="ml-auto flex items-center gap-1">
                      <Button
                        type="button"
                        size="xs"
                        variant="primary"
                        disabled={parsedDraftDays === null}
                        onClick={commitRecentDays}
                      >
                        保存
                      </Button>
                      <IconButton
                        size="sm"
                        aria-label="取消设置统计天数"
                        onClick={cancelEditingRecentDays}
                      >
                        <X className="size-3.5" />
                      </IconButton>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* 固定分组 2：未分组 */}
              <div data-fixed-group="ungrouped" className={ROW_CLASS}>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span
                      className={cn(
                        "flex size-7 shrink-0 items-center justify-center rounded-xl",
                        !showUngroupedGroup
                          ? "bg-subtle text-ink-muted"
                          : "bg-accent-soft/75 text-accent",
                      )}
                    >
                      {!showUngroupedGroup ? (
                        <EyeOff className="size-3.5" />
                      ) : (
                        <Folder className="size-3.5" />
                      )}
                    </span>
                    <span className="truncate text-[13.5px] font-medium text-ink">未分组</span>
                    <Badge className="shrink-0">{ungroupedCount} 本</Badge>
                    {!showUngroupedGroup ? (
                      <Badge tone="warn" className="shrink-0">
                        已隐藏
                      </Badge>
                    ) : null}
                  </div>

                  <div className="flex shrink-0 items-center gap-0.5">
                    <IconButton
                      size="sm"
                      active={!showUngroupedGroup}
                      aria-label={showUngroupedGroup ? "隐藏 未分组" : "显示 未分组"}
                      title={
                        showUngroupedGroup
                          ? "从书架顶栏隐藏「未分组」标签（不影响书籍）"
                          : "在书架顶栏显示「未分组」标签"
                      }
                      onClick={() => {
                        const next = !showUngroupedGroup;
                        setShowUngroupedGroup(next);
                        notify.success(
                          next
                            ? "已在书架顶栏显示「未分组」"
                            : "已在书架顶栏隐藏「未分组」",
                        );
                      }}
                      className="opacity-80 transition-opacity group-hover:opacity-100"
                    >
                      {!showUngroupedGroup ? (
                        <EyeOff className="size-3.5" />
                      ) : (
                        <Eye className="size-3.5" />
                      )}
                    </IconButton>
                    <IconButton
                      size="sm"
                      disabled
                      aria-label="未分组不可编辑"
                      title="固定分组不可编辑"
                      className="cursor-not-allowed opacity-30"
                    >
                      <Pencil className="size-3.5" />
                    </IconButton>
                    <IconButton
                      size="sm"
                      disabled
                      aria-label="未分组不可删除"
                      title="固定分组不可删除"
                      className="cursor-not-allowed opacity-30"
                    >
                      <Trash2 className="size-3.5" />
                    </IconButton>
                  </div>
                </div>
              </div>

              {/* 自定义分组（紧随其后，支持拖动左侧图标排序，无法挤占上方固定分组） */}
              {orderedGroups.length > 0 ? (
                <div ref={customListRef} className="relative">
                  <Reorder.Group
                    as="div"
                    axis="y"
                    values={orderedGroups}
                    onReorder={handleReorder}
                    className="divide-y divide-line/70 sm:space-y-2 sm:divide-y-0"
                  >
                    {orderedGroups.map((group) => (
                      <SortableGroupRow
                        key={group.id}
                        group={group}
                        isEditing={editingId === group.id}
                        editDraft={editDraft}
                        isSaving={savingId === group.id}
                        isToggling={togglingId === group.id}
                        isDeleting={deletingId === group.id}
                        isDragging={draggingId === group.id}
                        reordering={reordering}
                        reduced={Boolean(reduced)}
                        constraintsRef={customListRef}
                        onEditDraftChange={setEditDraft}
                        onStartEditing={startEditing}
                        onCancelEditing={cancelEditing}
                        onCommitRename={(g) => void commitRename(g)}
                        onToggleVisibility={(g) => void handleToggleVisibility(g)}
                        onDelete={handleDelete}
                        onDragStart={handleDragStart}
                        onDragEnd={() => void handleDragEnd()}
                      />
                    ))}
                  </Reorder.Group>
                </div>
              ) : null}
            </div>

            {groups.length === 0 ? (
              <div className="space-y-2.5 pt-1">
                <p className="text-center text-xs text-ink-muted">
                  暂无自定义分组，可点选常用分组快速创建
                </p>
                <div className="flex flex-wrap items-center justify-center gap-1.5">
                  {PRESET_GROUPS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      disabled={creating}
                      onClick={() => void createGroupByName(preset)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-line bg-elevated px-3 py-1 text-xs text-ink-secondary transition-colors hover:border-accent/45 hover:bg-accent-soft hover:text-accent disabled:opacity-50"
                    >
                      <Sparkles className="size-3 text-accent/80" />
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </Sheet>
  );
}
