import { LogOut, Moon, Sun } from "lucide-react";
import { Avatar } from "@orchestratr/ui";
import { toggleTheme } from "@/app/actions/theme";
import { ProjectSwitcher } from "@/components/ProjectSwitcher";
import { RailNav } from "@/components/RailNav";
import { Wordmark } from "@/components/Wordmark";
import type { Theme } from "@/lib/theme";
import type { ProjectRow, UserRow } from "@/lib/types";

export interface ProjectShellProps {
  user: UserRow;
  project: ProjectRow;
  projects: ProjectRow[];
  theme: Theme;
  basePath: string;
  children: React.ReactNode;
}

export function ProjectShell({ user, project, projects, theme, basePath, children }: ProjectShellProps) {
  const nextTheme = theme === "dark" ? "light" : "dark";
  return (
    <div className="grid min-h-dvh grid-cols-[var(--size-rail)_1fr]">
      <aside className="sticky top-0 flex h-dvh flex-col gap-4 border-r border-border px-3 py-5">
        <div className="px-2">
          <Wordmark />
        </div>
        <ProjectSwitcher key={project.id} current={project} projects={projects} />
        <RailNav basePath={basePath} />
        <div className="mt-auto flex flex-col gap-1">
          <form action={toggleTheme}>
            <button type="submit" className="rail-link w-full cursor-pointer border-0 bg-transparent" aria-label={`Switch to ${nextTheme} theme`}>
              {theme === "dark" ? <Sun size={16} strokeWidth={1.75} aria-hidden /> : <Moon size={16} strokeWidth={1.75} aria-hidden />}
              {theme === "dark" ? "Light theme" : "Dark theme"}
            </button>
          </form>
          <div className="flex items-center gap-2 px-2 py-2">
            <Avatar person={{ id: user.id, displayName: user.display_name, avatarUrl: user.avatar_url }} />
            <span className="caption min-w-0 flex-1 truncate">{user.display_name}</span>
            <form action="/auth/signout" method="post">
              <button type="submit" className="orx-btn orx-btn--ghost px-2" aria-label="Sign out" title="Sign out">
                <LogOut size={16} strokeWidth={1.75} aria-hidden />
              </button>
            </form>
          </div>
        </div>
      </aside>
      <main className="w-full min-w-0 max-w-content px-7 py-6">{children}</main>
    </div>
  );
}
