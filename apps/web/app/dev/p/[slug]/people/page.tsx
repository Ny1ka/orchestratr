import { People } from "@/components/people/People";
import { assertDevPreview } from "@/lib/dev";
import { demoPeopleActivity, demoSnapshot } from "@/lib/fixtures";
import { buildPeopleView } from "@/lib/people-views";

export default function DevPeoplePage() {
  assertDevPreview();
  const now = new Date();
  const snapshot = demoSnapshot(now);
  return <People view={buildPeopleView(snapshot, demoPeopleActivity(now), "owner", now)} basePath={`/dev/p/${snapshot.project.slug}`} />;
}
