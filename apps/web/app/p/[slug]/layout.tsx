import { cookies } from "next/headers";
import { ProjectShell } from "@/components/ProjectShell";
import { RealtimeRefresh } from "@/components/RealtimeRefresh";
import { GitHubAutoSync } from "@/components/issues/GitHubAutoSync";
import { DeletionBanner } from "@/components/project/DeletionBanner";
import { getDeletionApprovals, getMyProjects, getMyRole, getProjectSnapshot, requireUser } from "@/lib/data";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import { buildShellView } from "@/lib/views";

export default async function ProjectLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [user, snapshot, projects] = await Promise.all([requireUser(), getProjectSnapshot(slug), getMyProjects()]);
  const myRole = await getMyRole(snapshot.project.id);
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  const approvals = snapshot.project.deletion_requested_at ? await getDeletionApprovals(snapshot.project.id) : null;
  const notice = approvals ? <DeletionBanner project={snapshot.project} members={snapshot.members} approvals={approvals} me={user.id} /> : null;
  return (
    <ProjectShell
      user={user}
      project={snapshot.project}
      projects={projects}
      theme={theme}
      basePath={`/p/${snapshot.project.slug}`}
      notice={notice}
      {...buildShellView(snapshot, myRole)}
    >
      <RealtimeRefresh projectId={snapshot.project.id} />
      {snapshot.project.repo_full_name ? <GitHubAutoSync projectId={snapshot.project.id} slug={snapshot.project.slug} syncedAt={snapshot.project.github_synced_at ?? null} /> : null}
      {children}
    </ProjectShell>
  );
}
