import Link from "next/link";
import type { SetupProgress } from "@orchestratr/core";
import { ProgressBar } from "@orchestratr/ui";

/** A slim card on the project home until setup is finished. */
export function SetupBanner({ progress, href }: { progress: SetupProgress; href: string }) {
  return (
    <section className="orx-card setup-banner" aria-label="Project setup">
      <div className="min-w-0 flex-1">
        <div className="title">Finish setting up</div>
        <div className="caption text-muted">
          {progress.done} of {progress.total} steps done. The guide walks through each one.
        </div>
      </div>
      <div className="setup-banner__bar">
        <ProgressBar fraction={progress.total === 0 ? 1 : progress.done / progress.total} label="Setup progress" />
      </div>
      <Link href={href} className="orx-btn orx-btn--primary">
        Continue setup
      </Link>
    </section>
  );
}
