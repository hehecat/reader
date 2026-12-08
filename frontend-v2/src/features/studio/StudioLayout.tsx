import { BookText, Sparkles, Terminal } from "lucide-react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { cn } from "@/lib/cn";
import { motion, PageEnter, SPRING_SNAPPY, useReducedMotion } from "@/ui/motion";

const STUDIO_TABS = [
  { to: "/studio/sources", label: "书源管理", icon: BookText, wide: false },
  { to: "/studio/workbench", label: "规则调试台", icon: Terminal, wide: true },
  { to: "/studio/purify", label: "正文净化", icon: Sparkles, wide: false },
] as const;

export default function StudioLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const reduced = useReducedMotion();

  const currentTab =
    STUDIO_TABS.find((t) => location.pathname.startsWith(t.to)) ?? STUDIO_TABS[0];

  return (
    <PageEnter
      className={cn(
        "mx-auto flex w-full flex-col px-4 pt-3 pb-12 transition-[max-width] duration-200 sm:px-6 md:px-8 md:pt-5",
        currentTab.wide ? "max-w-[1440px] gap-4" : "max-w-7xl gap-4",
      )}
    >
      {/* Mobile-only sub-navigation; desktop uses the single-source left sidebar */}
      <nav
        aria-label="源与规则子导航"
        className="no-scrollbar inline-flex w-full shrink-0 items-center gap-5 overflow-x-auto border-b border-line/70 pb-1 md:hidden"
      >
        {STUDIO_TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = currentTab.to === tab.to;
          return (
            <button
              key={tab.to}
              type="button"
              onClick={() => navigate(tab.to)}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "relative z-10 inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 py-2 text-[13px] whitespace-nowrap outline-none transition-colors select-none focus-visible:ring-2 focus-visible:ring-accent/60",
                isActive ? "font-semibold text-accent" : "text-ink-muted hover:text-ink-secondary",
              )}
            >
              {isActive ? (
                <motion.span
                  layoutId="v2-studio-tab"
                  transition={reduced ? { duration: 0 } : SPRING_SNAPPY}
                  className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full bg-accent"
                />
              ) : null}
              <Icon
                className={cn(
                  "size-3.5 shrink-0 transition-colors",
                  isActive ? "text-accent" : "opacity-80",
                )}
              />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="min-h-0 flex-1">
        <Outlet />
      </div>
    </PageEnter>
  );
}
