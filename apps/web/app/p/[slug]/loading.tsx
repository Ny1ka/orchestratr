import { PageSkeleton } from "@/components/loading/PageSkeleton";

/** Shown at once when switching between a project's tabs, while the next one loads. */
export default function ProjectLoading() {
  return <PageSkeleton />;
}
