import type { Metadata } from "next";
import Link from "next/link";
import { Wordmark } from "@/components/Wordmark";
import { getMyProjects, requireUser } from "@/lib/data";
import { CreateProjectForm } from "./CreateProjectForm";

export const metadata: Metadata = { title: "New project" };

export default async function NewProjectPage() {
  await requireUser();
  const projects = await getMyProjects();

  return (
    <main className="mx-auto flex w-full max-w-form flex-col gap-6 px-6 py-8">
      <div className="flex items-center justify-between">
        <Wordmark />
        {projects[0] ? (
          <Link href={`/p/${projects[0].slug}`} className="caption text-muted">
            Back to {projects[0].name}
          </Link>
        ) : null}
      </div>
      <div className="flex flex-col gap-2">
        <h1 className="heading m-0">New project</h1>
        <p className="body m-0 text-muted">Link a repo, pick a template, then invite people with a link.</p>
      </div>
      <CreateProjectForm />
    </main>
  );
}
