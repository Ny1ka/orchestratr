import { cookies } from "next/headers";
import { ProjectShell } from "@/components/ProjectShell";
import { RealtimeRefresh } from "@/components/RealtimeRefresh";
import { getMyProjects, getProjectBySlug, requireUser } from "@/lib/data";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";

export default async function ProjectLayout({ children, params }: { children: React.ReactNode; params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [user, project, projects] = await Promise.all([requireUser(), getProjectBySlug(slug), getMyProjects()]);
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  return (
    <ProjectShell user={user} project={project} projects={projects} theme={theme} basePath={`/p/${project.slug}`}>
      <RealtimeRefresh projectId={project.id} />
      {children}
    </ProjectShell>
  );
}
