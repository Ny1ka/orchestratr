import { TopBar } from "@/components/TopBar";
import type { Theme } from "@/lib/theme";
import type { ProjectRow, UserRow } from "@/lib/types";
import type { PersonView } from "@/lib/views";

export interface ProjectShellProps {
  user: UserRow;
  project: ProjectRow;
  projects: ProjectRow[];
  theme: Theme;
  basePath: string;
  people: PersonView[];
  counts: { issues: number | null; board: number; people: number };
  canInvite: boolean;
  /** Shown above every page while a request to delete the project waits. */
  notice?: React.ReactNode;
  children: React.ReactNode;
}

/** Every project page: the top bar (logo, project menu, view tabs, people) over content capped at size-content. */
export function ProjectShell({ user, project, projects, theme, basePath, people, counts, canInvite, notice, children }: ProjectShellProps) {
  return (
    <div className="app-shell">
      <TopBar
        user={{ id: user.id, displayName: user.display_name, avatarUrl: user.avatar_url }}
        project={{ id: project.id, name: project.name, slug: project.slug }}
        projects={projects.map(({ id, name, slug }) => ({ id, name, slug }))}
        basePath={basePath}
        theme={theme}
        people={people}
        counts={counts}
        canInvite={canInvite}
      />
      <main className="app-main">
        {notice}
        {children}
      </main>
    </div>
  );
}
