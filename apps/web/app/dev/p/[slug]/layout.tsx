import { cookies } from "next/headers";
import { ProjectShell } from "@/components/ProjectShell";
import { assertDevPreview } from "@/lib/dev";
import { demoSnapshot } from "@/lib/fixtures";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import { buildShellView } from "@/lib/views";

export default async function DevProjectLayout({ children }: { children: React.ReactNode }) {
  assertDevPreview();
  const snapshot = demoSnapshot();
  const theme = parseTheme((await cookies()).get(THEME_COOKIE)?.value);
  const user = snapshot.members[0]!.user;
  return (
    <ProjectShell user={user} project={snapshot.project} projects={[snapshot.project]} theme={theme} basePath={`/dev/p/${snapshot.project.slug}`} {...buildShellView(snapshot, "owner")}>
      {children}
    </ProjectShell>
  );
}
