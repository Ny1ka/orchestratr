import { redirect } from "next/navigation";
import { getMyProjects, requireUser } from "@/lib/data";

export default async function IndexPage() {
  await requireUser();
  const projects = await getMyProjects();
  redirect(projects[0] ? `/p/${projects[0].slug}` : "/new");
}
