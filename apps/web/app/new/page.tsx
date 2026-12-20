import type { Metadata } from "next";
import Link from "next/link";
import { Logo } from "@/components/Logo";
import { getMyProjects, requireUser } from "@/lib/data";
import { listMyRepos } from "@/lib/github-actions";
import { linkResultMessage, parseLinkResult } from "@/lib/github-link";
import { CreateProjectForm } from "./CreateProjectForm";

export const metadata: Metadata = { title: "New project" };

export default async function NewProjectPage({ searchParams }: { searchParams: Promise<{ github?: string | string[] }> }) {
  await requireUser();
  const [projects, repos, { github }] = await Promise.all([getMyProjects(), listMyRepos(), searchParams]);
  const result = parseLinkResult(github);
  const message = result && result !== "connected" ? linkResultMessage(result) : null;

  return (
    <main className="mx-auto flex w-full max-w-form flex-col gap-6 px-6 py-8">
      <div className="flex items-center justify-between">
        <Logo />
        {projects[0] ? (
          <Link href={`/p/${projects[0].slug}`} className="caption text-muted">
            Back to {projects[0].name}
          </Link>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        <h1 className="heading m-0">New project</h1>
        <p className="body m-0 text-muted">Name it, pick its repository, and choose a template. Orchestratr sets up the rest.</p>
      </div>
      {message ? (
        <p role="status" className={`caption m-0 ${message.tone === "conflict" ? "text-danger" : "text-muted"}`}>
          {message.text}
        </p>
      ) : null}
      <CreateProjectForm repos={repos} />
      <p className="caption m-0 text-muted">
        Were you invited to someone else&rsquo;s project?{" "}
        <Link href="/join" className="text-text underline">
          Join it with your invite code
        </Link>
        .
      </p>
    </main>
  );
}
