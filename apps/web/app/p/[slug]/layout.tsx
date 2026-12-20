import { cookies } from "next/headers";
import { ProjectShell } from "@/components/ProjectShell";
import { RealtimeRefresh } from "@/components/RealtimeRefresh";
import { getMyProjects, getMyRole, getProjectSnapshot, requireUser } from "@/lib/data";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import { buildShellView } from "@/lib/views";

export default async function ProjectLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [user, snapshot, projects] = await Promise.all([requireUser(), getProjectSnapshot(slug), getMyProjects()]);
  const myRole = await getMyRole(snapshot.project.id);
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <ProjectShell user={user} project={snapshot.project} projects={projects} theme={theme} basePath={`/p/${snapshot.project.slug}`} {...buildShellView(snapshot, myRole)}>
      <RealtimeRefresh projectId={snapshot.project.id} />
      {children}
    </ProjectShell>
  );
}
