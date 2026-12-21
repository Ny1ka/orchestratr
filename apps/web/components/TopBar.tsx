"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { BookOpen, ChevronDown, LogIn, LogOut, Moon, Plus, Settings, Sun, UserCog } from "lucide-react";
import { Avatar, AvatarStack, type AvatarPerson } from "@orchestratr/ui";
import { toggleTheme } from "@/app/actions/theme";
import { Logo } from "@/components/Logo";
import type { Theme } from "@/lib/theme";

export interface TopBarProps {
  user: AvatarPerson;
  project: { id: string; name: string; slug: string };
  projects: { id: string; name: string; slug: string }[];
  basePath: string;
  theme: Theme;
  people: AvatarPerson[];
  /**
   * Open GitHub issues for the Issues tab (null when the project has no repository), open Orchestratr tasks for the
   * Board tab, members for the People tab.
   */
  counts: { issues: number | null; board: number; people: number };
  canInvite: boolean;
}

type Tab = { label: string; segment: string; count?: "issues" | "board" | "people" };

/**
 * A project on GitHub works from its issues, so it has an Issues tab; Board (Orchestratr's own tasks) stays only while
 * it still has open tasks, until they're moved to GitHub. A project without a repository keeps the Board.
 */
export function projectTabs(counts: TopBarProps["counts"]): Tab[] {
  const onGitHub = counts.issues !== null;
  return [
    { label: "Home", segment: "" },
    ...(onGitHub ? [{ label: "Issues", segment: "issues", count: "issues" as const }] : []),
    ...(!onGitHub || counts.board > 0 ? [{ label: "Board", segment: "board", count: "board" as const }] : []),
    { label: "Timeline", segment: "timeline" },
    { label: "Versions", segment: "versions" },
    { label: "People", segment: "people", count: "people" },
  ];
}

/** Wide views scroll under a sticky bar; the home scrolls it away (the design system's rule). */
const STICKY_SEGMENTS = new Set(["board", "issues", "timeline"]);

/** A <details> menu that closes on Escape, on a click outside, and after choosing an item. */
function Menu({ label, summary, children, align = "start" }: { label: string; summary: React.ReactNode; children: React.ReactNode; align?: "start" | "end" }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (event: Event) => {
      const menu = ref.current;
      if (!menu?.open) return;
      if (event instanceof KeyboardEvent) {
        if (event.key !== "Escape") return;
        menu.open = false;
        menu.querySelector("summary")?.focus();
        return;
      }
      if (!menu.contains(event.target as Node)) menu.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);
  return (
    <details ref={ref} className="orx-topbar__menu">
      <summary aria-label={label}>{summary}</summary>
      <div
        className={`topbar-menu topbar-menu--${align}`}
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("a")) ref.current?.removeAttribute("open");
        }}
      >
        {children}
      </div>
    </details>
  );
}

export function TopBar({ user, project, projects, basePath, theme, people, counts, canInvite }: TopBarProps) {
  const pathname = usePathname();
  const segment = pathname.startsWith(basePath) ? (pathname.slice(basePath.length).split("/")[1] ?? "") : "";
  const nextTheme = theme === "dark" ? "light" : "dark";

  return (
    <header className="app-topbar" data-sticky={STICKY_SEGMENTS.has(segment) ? "" : undefined}>
      <div className="orx-topbar app-topbar__inner">
        <div className="app-topbar__left">
          <Link href="/" className="orx-topbar__logo" aria-label="Orchestratr: all projects">
            <Logo />
          </Link>
          <Menu
            label={`Project: ${project.name}. Open the project menu`}
            summary={
              <span className="orx-btn orx-btn--ghost topbar-project">
                <span className="truncate">{project.name}</span>
                <ChevronDown size={16} strokeWidth={1.75} aria-hidden />
              </span>
            }
          >
            <div className="topbar-menu__label">Projects</div>
            {projects.map((item) => (
              <Link key={item.id} href={`/p/${item.slug}`} className="topbar-menu__item" aria-current={item.id === project.id ? "page" : undefined}>
                <span className="truncate">{item.name}</span>
              </Link>
            ))}
            <Link href="/new" className="topbar-menu__item">
              <Plus size={16} strokeWidth={1.75} aria-hidden />
              New project
            </Link>
            <Link href="/join" className="topbar-menu__item">
              <LogIn size={16} strokeWidth={1.75} aria-hidden />
              Join a project
            </Link>
            <hr className="topbar-menu__rule" />
            <Link href={`${basePath}/setup`} className="topbar-menu__item" aria-current={segment === "setup" ? "page" : undefined}>
              <BookOpen size={16} strokeWidth={1.75} aria-hidden />
              Setup guide
            </Link>
            <Link href={`${basePath}/settings`} className="topbar-menu__item" aria-current={segment === "settings" ? "page" : undefined}>
              <Settings size={16} strokeWidth={1.75} aria-hidden />
              Settings
            </Link>
          </Menu>
        </div>

        <nav aria-label="Project views" className="orx-tabs app-topbar__tabs">
          {projectTabs(counts).map((tab) => {
            const href = tab.segment ? `${basePath}/${tab.segment}` : basePath;
            const count = tab.count ? counts[tab.count] : null;
            return (
              <Link key={tab.label} href={href} className="orx-tab" aria-current={segment === tab.segment ? "page" : undefined}>
                {tab.label}
                {count ? <span className="count">{count}</span> : null}
              </Link>
            );
          })}
        </nav>

        <div className="app-topbar__right">
          <AvatarStack people={people} />
          {canInvite ? (
            <Link href={`${basePath}/settings#invites`} className="orx-btn">
              Invite
            </Link>
          ) : null}
          <Menu label={`Signed in as ${user.displayName}. Open the account menu`} align="end" summary={<Avatar person={user} />}>
            <div className="topbar-menu__label truncate">{user.displayName}</div>
            <Link href="/settings" className="topbar-menu__item">
              <UserCog size={16} strokeWidth={1.75} aria-hidden />
              Settings
            </Link>
            <form action={toggleTheme}>
              <button type="submit" className="topbar-menu__item">
                {theme === "dark" ? <Sun size={16} strokeWidth={1.75} aria-hidden /> : <Moon size={16} strokeWidth={1.75} aria-hidden />}
                {theme === "dark" ? "Light theme" : "Dark theme"}
                <span className="sr-only">(switch to {nextTheme})</span>
              </button>
            </form>
            <form action="/auth/signout" method="post">
              <button type="submit" className="topbar-menu__item">
                <LogOut size={16} strokeWidth={1.75} aria-hidden />
                Sign out
              </button>
            </form>
          </Menu>
        </div>
      </div>
    </header>
  );
}
