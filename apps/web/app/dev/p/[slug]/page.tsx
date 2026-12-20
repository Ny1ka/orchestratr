import { ProjectHome } from "@/components/home/ProjectHome";
import { assertDevPreview } from "@/lib/dev";
import { demoSnapshot } from "@/lib/fixtures";
import { buildHomeView } from "@/lib/views";

export default function DevProjectHomePage() {
  assertDevPreview();
  const snapshot = demoSnapshot();
  return <ProjectHome view={buildHomeView(snapshot, "owner")} basePath={`/dev/p/${snapshot.project.slug}`} />;
}
