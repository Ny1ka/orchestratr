import type { Metadata } from "next";
import { People } from "@/components/people/People";
import { getMyRole, getPeopleActivity, getProjectSnapshot } from "@/lib/data";
import { buildPeopleView } from "@/lib/people-views";

export const metadata: Metadata = { title: "People" };

export default async function PeoplePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const snapshot = await getProjectSnapshot(slug);
  const [activity, myRole] = await Promise.all([getPeopleActivity(snapshot.project.id), getMyRole(snapshot.project.id)]);
  return <People view={buildPeopleView(snapshot, activity, myRole)} basePath={`/p/${slug}`} />;
}
