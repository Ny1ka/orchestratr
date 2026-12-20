import type { Metadata } from "next";
import { Versions } from "@/components/history/Versions";
import { getProjectBySlug, getReleases } from "@/lib/data";
import { buildVersionsView } from "@/lib/history-views";

export const metadata: Metadata = { title: "Versions" };

export default async function VersionsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = await getProjectBySlug(slug);
  return <Versions view={buildVersionsView(project, await getReleases(project.id))} />;
}
