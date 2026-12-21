import Link from "next/link";
import { ExternalLink, GitPullRequest, MessageSquare, Plus } from "lucide-react";
import { Avatar, cx } from "@orchestratr/ui";
import { SyncNowButton } from "@/components/issues/SyncNowButton";
import type { IssueCardView, IssuesView } from "@/lib/issues-view";

/**
 * The repository's GitHub issues, in the columns GitHub puts them in. Read-only: each card opens the issue on GitHub,
 * where the work is discussed and changed. Orchestratr is the overview.
 */
export function IssuesBoard({ view, projectId, slug, basePath }: { view: IssuesView; projectId: string; slug: string; basePath: string }) {
  if (!view.repo || !view.repoUrl) {
    return (
      <div className="flex flex-col gap-5">
        <h1 className="heading m-0">Issues</h1>
        <div className="orx-card flex flex-wrap items-center justify-between gap-4 p-4">
          <p className="body m-0 text-muted">Connect the project&rsquo;s GitHub repository and its issues show up here, in the columns GitHub puts them in.</p>
          <Link href={`${basePath}/setup`} className="orx-btn">
            Connect GitHub
          </Link>
        </div>
      </div>
    );
  }
  const filterHref = (milestone: number | "none" | null) => (milestone === null ? `${basePath}/issues` : `${basePath}/issues?milestone=${milestone}`);
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="heading m-0">Issues</h1>
        <span className="caption text-muted orx-num">
          {view.waiting ? "From " : `${view.openCount} open · ${view.closedCount} closed in `}
          <a href={view.repoUrl} target="_blank" rel="noreferrer" className="issues-link">
            {view.repo}
          </a>
          {view.syncedLabel ? ` · synced ${view.syncedLabel}` : ""}
        </span>
        <span className="flex-1" />
        {view.waiting ? null : <SyncNowButton projectId={projectId} slug={slug} />}
        <a href={`${view.repoUrl}/issues/new`} target="_blank" rel="noreferrer" className="orx-btn">
          <Plus size={14} aria-hidden /> New issue <ExternalLink size={12} aria-hidden />
        </a>
      </header>

      {view.syncNote ? (
        <p role="alert" className="issues-note caption m-0">
          {view.syncNote}
        </p>
      ) : null}

      {view.waiting ? (
        <div className="orx-card flex flex-wrap items-center justify-between gap-4 p-4">
          <p className="body m-0 text-muted">Bringing in the issues from {view.repo}. This takes a few seconds the first time.</p>
          <SyncNowButton projectId={projectId} slug={slug} label="Bring them in" />
        </div>
      ) : (
        <>
          {view.milestones.length > 0 ? (
            <nav aria-label="Filter by milestone" className="flex flex-wrap items-center gap-1">
              <Link href={filterHref(null)} className={cx("orx-btn orx-btn--ghost", view.milestoneFilter === null && "board-filter--active")} aria-current={view.milestoneFilter === null ? "true" : undefined}>
                All
              </Link>
              {view.milestones.map((milestone) => (
                <Link
                  key={milestone.number}
                  href={filterHref(milestone.number)}
                  className={cx("orx-btn orx-btn--ghost", view.milestoneFilter === milestone.number && "board-filter--active")}
                  aria-current={view.milestoneFilter === milestone.number ? "true" : undefined}
                >
                  {milestone.title}
                  <span className="caption text-muted orx-num">
                    {milestone.closed}/{milestone.open + milestone.closed}
                  </span>
                </Link>
              ))}
              <Link href={filterHref("none")} className={cx("orx-btn orx-btn--ghost", view.milestoneFilter === "none" && "board-filter--active")} aria-current={view.milestoneFilter === "none" ? "true" : undefined}>
                No milestone
              </Link>
            </nav>
          ) : null}

          <div className="issues-grid" role="group" aria-label="Issues by column">
            {view.columns.map((column) => (
              <section key={column.column} className="orx-column" aria-label={`${column.label}, ${column.total} ${column.total === 1 ? "issue" : "issues"}`}>
                <div className="orx-column__head">
                  <span>{column.label}</span>
                  <span className="orx-num">{column.total}</span>
                </div>
                {column.total === 0 ? <p className="caption m-0 px-1 text-muted">{EMPTY[column.column]}</p> : null}
                {column.issues.map((issue) => (
                  <IssueCard key={issue.number} issue={issue} />
                ))}
                {column.moreUrl ? (
                  <a href={column.moreUrl} target="_blank" rel="noreferrer" className="orx-btn orx-btn--ghost self-start">
                    All {column.total} on GitHub <ExternalLink size={12} aria-hidden />
                  </a>
                ) : null}
              </section>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

const EMPTY: Record<IssuesView["columns"][number]["column"], string> = {
  todo: "Nothing waiting.",
  in_progress: "Nobody's on anything. Assign an issue on GitHub, or have an agent claim one.",
  in_review: "No open pull requests that close an issue.",
  done: "Nothing closed yet.",
};

function IssueCard({ issue }: { issue: IssueCardView }) {
  return (
    <a href={issue.url} target="_blank" rel="noreferrer" className="board-card" aria-label={`#${issue.number} ${issue.title}, open on GitHub`}>
      <div className={cx("orx-card orx-task issues-card", issue.notPlanned && "issues-card--dropped")}>
        <div className="orx-task__title orx-task__title--clamp">{issue.title}</div>
        {issue.labels.length > 0 || issue.milestone || issue.pull ? (
          <div className="orx-task__status">
            {issue.pull ? (
              <span className="issues-chip">
                <GitPullRequest size={12} aria-hidden /> #{issue.pull.number}
                {issue.pull.draft ? " draft" : ""}
              </span>
            ) : null}
            {issue.labels.map((label) => (
              <span key={label.name} className="issues-chip">
                <i className="issues-chip__dot" style={{ background: `#${/^[0-9a-f]{6}$/i.test(label.color) ? label.color : "888888"}` }} aria-hidden />
                {label.name}
              </span>
            ))}
            {issue.milestone ? <span className="issues-chip issues-chip--milestone">{issue.milestone}</span> : null}
          </div>
        ) : null}
        <div className="orx-task__meta">
          <span className="orx-task__branch">
            #{issue.number} · {issue.updatedLabel}
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {issue.comments > 0 ? (
              <span className="flex items-center gap-1" title={`${issue.comments} comments`}>
                <MessageSquare size={12} aria-hidden /> <span className="orx-num">{issue.comments}</span>
              </span>
            ) : null}
            {issue.assignees.slice(0, 2).map((person) => (
              <Avatar key={person.id} person={person} />
            ))}
          </span>
        </div>
      </div>
    </a>
  );
}
