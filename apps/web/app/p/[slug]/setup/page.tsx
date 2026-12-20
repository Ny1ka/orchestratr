import type { Metadata } from "next";
import { setupProgress } from "@orchestratr/core";
import { SetupGuide } from "@/components/setup/SetupGuide";
import { getMyRole, getProjectSnapshot, getSetupFacts, requireUser } from "@/lib/data";
import { desktopDownloadUrl } from "@/lib/env";

export const metadata: Metadata = { title: "Setup" };

export default async function SetupPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const [user, snapshot] = await Promise.all([requireUser(), getProjectSnapshot(slug)]);
  const [role, facts] = await Promise.all([getMyRole(snapshot.project.id), getSetupFacts(snapshot, user.id)]);
  const myRole = role ?? "viewer";
  return (
    <SetupGuide project={snapshot.project} role={myRole} progress={setupProgress(myRole, facts)} basePath={`/p/${slug}`} downloadUrl={desktopDownloadUrl()} />
  );
}
