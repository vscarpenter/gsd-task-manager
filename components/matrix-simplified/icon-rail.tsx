"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import {
  BarChart3Icon,
  BookmarkIcon,
  CircleHelpIcon,
  InfoIcon,
  LayoutGridIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  SettingsIcon,
  type LucideIcon,
} from "lucide-react";
import { GsdLogo } from "@/components/gsd-logo";
import { ROUTES, isRouteActive, type RouteKey } from "@/lib/routes";
import { useViewTransition } from "@/lib/use-view-transition";
import { readRailCollapsed, writeRailCollapsed } from "@/lib/preferences/icon-rail";
import { cn } from "@/lib/utils";

interface IconRailProps {
  onHelp: () => void;
}

interface RailItem {
  routeKey: RouteKey;
  label: string;
  icon: LucideIcon;
}

const PRIMARY: RailItem[] = [
  { routeKey: "HOME", label: "Matrix", icon: LayoutGridIcon },
  { routeKey: "SAVED", label: "Saved", icon: BookmarkIcon },
  { routeKey: "DASHBOARD", label: "Review", icon: BarChart3Icon },
  { routeKey: "SETTINGS", label: "Settings", icon: SettingsIcon },
  { routeKey: "ABOUT", label: "About", icon: InfoIcon },
];

const ROUTE_TEST_IDS: Partial<Record<RouteKey, string>> = {
  HOME: "nav-matrix",
  SAVED: "nav-saved",
  DASHBOARD: "nav-dashboard",
  SETTINGS: "nav-settings",
  ABOUT: "nav-about",
};

export function IconRail({ onHelp }: IconRailProps) {
  return (
    <>
      <DesktopIconRail onHelp={onHelp} />
      <MobileIconRail onHelp={onHelp} />
    </>
  );
}

export function DesktopIconRail({ onHelp }: IconRailProps) {
  const pathname = usePathname();
  const { navigateWithTransition, isPending } = useViewTransition();
  const [collapsed, setCollapsed] = useState<boolean>(readRailCollapsed);

  useEffect(() => {
    writeRailCollapsed(collapsed);
  }, [collapsed]);

  const toggleLabel = collapsed ? "Expand sidebar" : "Collapse sidebar";

  return (
    <nav
      className={cn(
        // overflow-clip, not hidden: hidden would make the nav the sticky column's
        // scroll container, and the column would scroll off with the page.
        "vt-rail hidden md:flex md:shrink-0 md:flex-col md:items-stretch md:overflow-clip md:border-r md:border-border/70 md:bg-rail md:transition-[width] md:duration-150 md:ease-out",
        // Expanded, the rail fits its widest label (never under 180px by default),
        // so large text in a wide system font cannot clip it. interpolate-size keeps
        // the width animation to and from max-content where browsers support it.
        "[interpolate-size:allow-keywords]",
        collapsed ? "md:w-15" : "md:w-max md:min-w-45"
      )}
      aria-label="Primary navigation"
    >
      <div className="sticky top-0 flex h-screen flex-col gap-1 px-2 py-3.5">
        <div className="mb-2.5 flex h-8 items-center gap-2.5 px-1.5" title="GSD">
          <GsdLogo size={28} />
          <span
            className={cn(
              "whitespace-nowrap text-h3 leading-none tracking-tight text-foreground transition-opacity duration-150",
              collapsed ? "opacity-0" : "opacity-100"
            )}
          >
            GSD
          </span>
        </div>
        <div className="my-1 h-px w-6 bg-border/70" aria-hidden />
        {PRIMARY.map((item) => (
          <RailButton
            key={item.routeKey}
            label={item.label}
            icon={item.icon}
            active={isRouteActive(pathname, item.routeKey)}
            disabled={isPending}
            collapsed={collapsed}
            testId={ROUTE_TEST_IDS[item.routeKey]}
            onClick={() => navigateWithTransition(ROUTES[item.routeKey])}
          />
        ))}
        <div className="flex-1" />
        <RailButton
          label="Help"
          icon={CircleHelpIcon}
          collapsed={collapsed}
          onClick={onHelp}
        />
        <RailButton
          label={toggleLabel}
          icon={collapsed ? PanelLeftOpenIcon : PanelLeftCloseIcon}
          collapsed={collapsed}
          onClick={() => setCollapsed((prev) => !prev)}
        />
      </div>
    </nav>
  );
}

export function MobileIconRail({ onHelp }: IconRailProps) {
  const pathname = usePathname();
  const { navigateWithTransition } = useViewTransition();
  // The tapped tab reads as selected at once; the route can take a couple of
  // seconds to land. The tap stops counting once the pathname changes.
  const [tapped, setTapped] = useState<{ key: RouteKey; from: string } | null>(null);
  const tappedKey = tapped?.from === pathname ? tapped.key : null;

  return (
    <nav
      className="vt-mobile-rail fixed bottom-0 left-0 right-0 z-30 grid grid-cols-6 items-center gap-1 border-t border-border/70 bg-rail pt-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))] pl-[max(0.5rem,env(safe-area-inset-left))] pr-[max(0.5rem,env(safe-area-inset-right))] md:hidden"
      aria-label="Primary navigation (mobile)"
    >
      {PRIMARY.map((item) => (
        <RailButton
          key={item.routeKey}
          label={item.label}
          icon={item.icon}
          active={tappedKey ? tappedKey === item.routeKey : isRouteActive(pathname, item.routeKey)}
          onClick={() => {
            setTapped({ key: item.routeKey, from: pathname });
            navigateWithTransition(ROUTES[item.routeKey]);
          }}
          mobile
        />
      ))}
      <RailButton label="Help" icon={CircleHelpIcon} onClick={onHelp} mobile />
    </nav>
  );
}

function RailButton({
  label,
  icon: Icon,
  active = false,
  disabled = false,
  collapsed = false,
  testId,
  onClick,
  mobile = false,
}: {
  label: string;
  icon: LucideIcon;
  active?: boolean;
  disabled?: boolean;
  collapsed?: boolean;
  testId?: string;
  onClick: () => void;
  mobile?: boolean;
}) {
  if (mobile) {
    return (
      <button
        data-testid={testId}
        type="button"
        onClick={onClick}
        disabled={disabled}
        title={label}
        aria-label={label}
        aria-current={active ? "page" : undefined}
        className={cn(
          "touch-target group relative flex h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1",
          active
            ? "bg-background-muted text-foreground after:absolute after:bottom-0.5 after:left-1/2 after:h-0.5 after:w-5 after:-translate-x-1/2 after:rounded-full after:bg-accent"
            : "text-foreground-muted hover:bg-background-muted/60 hover:text-foreground",
          disabled && "cursor-wait opacity-60"
        )}
      >
        <Icon className={cn("h-5 w-5", active && "text-accent")} aria-hidden />
        <span className="max-w-full truncate text-caption leading-none">{label}</span>
      </button>
    );
  }

  return (
    <button
      data-testid={testId}
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      aria-current={active ? "page" : undefined}
      className={cn(
        "touch-target relative flex h-10 w-full items-center gap-3 rounded-xl pl-2.5 pr-3 text-body transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1",
        active
          ? "bg-background-muted text-foreground before:absolute before:bottom-2 before:left-0 before:top-2 before:w-0.5 before:rounded-full before:bg-accent"
          : "text-foreground-muted hover:bg-background-muted/60 hover:text-foreground",
        disabled && "cursor-wait opacity-60"
      )}
    >
      <Icon className={cn("h-5 w-5 shrink-0", active && "text-accent")} aria-hidden />
      <span
        className={cn(
          "whitespace-nowrap transition-opacity duration-150",
          collapsed ? "opacity-0" : "opacity-100"
        )}
      >
        {label}
      </span>
    </button>
  );
}
