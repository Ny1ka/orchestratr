import { Versions } from "@/components/history/Versions";
import { assertDevPreview } from "@/lib/dev";
import { demoReleases, demoSnapshot } from "@/lib/fixtures";
import { buildVersionsView } from "@/lib/history-views";

export default function DevVersionsPage() {
  assertDevPreview();
  const snapshot = demoSnapshot();
  return <Versions view={buildVersionsView(snapshot.project, demoReleases())} />;
}
