import Link from "next/link";
import { ChevronsUpDown, Plus } from "lucide-react";
import type { ProjectRow } from "@/lib/types";

export function ProjectSwitcher({ current, projects }: { current: ProjectRow; projects: ProjectRow[] }) {
  return (
    <details className="project-switcher">
      <summary className="rail-link justify-between text-text" aria-label={`Project: ${current.name}. Switch project`}>
        <span className="title truncate">{current.name}</span>
        <ChevronsUpDown size={16} strokeWidth={1.75} aria-hidden />
      </summary>
      <div className="project-switcher__menu orx-card">
        {projects.map((project) => (
          <Link
            key={project.id}
            href={`/p/${project.slug}`}
            className="rail-link"
            aria-current={project.id === current.id ? "page" : undefined}
          >
            <span className="truncate">{project.name}</span>
          </Link>
        ))}
        <Link href="/new" className="rail-link">
          <Plus size={16} strokeWidth={1.75} aria-hidden />
          New project
        </Link>
      </div>
    </details>
  );
}
