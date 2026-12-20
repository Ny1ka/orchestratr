import { ProjectHome } from "@/components/home/ProjectHome";
import { getMyRole, getProjectSnapshot } from "@/lib/data";
import { buildHomeView } from "@/lib/views";

export default async function ProjectHomePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const snapshot = await getProjectSnapshot(slug);
  const myRole = await getMyRole(snapshot.project.id);
  return <ProjectHome view={buildHomeView(snapshot, myRole)} basePath={`/p/${slug}`} />;
}
