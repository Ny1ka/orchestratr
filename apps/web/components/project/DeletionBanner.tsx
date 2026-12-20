import { deletionProgress, TRASH_DAYS } from "@orchestratr/core";
import { cancelDeletion, voteDeletion } from "@/lib/project-actions";
import type { MemberRow, ProjectRow } from "@/lib/types";

const DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });

function names(list: { name: string }[]): string {
  if (list.length <= 2) return list.map((item) => item.name).join(" and ");
  return `${list.slice(0, -1).map((item) => item.name).join(", ")} and ${list.at(-1)!.name}`;
}

/** On every page of a project while a request to delete it waits: who asked, who's agreed, and what's left. */
export function DeletionBanner({ project, members, approvals, me }: { project: ProjectRow; members: MemberRow[]; approvals: Set<string>; me: string }) {
  if (!project.deletion_requested_at) return null;
  const progress = deletionProgress({
    requestedAt: new Date(project.deletion_requested_at),
    requestedBy: project.deletion_requested_by,
    members: members.map((member) => ({ id: member.user.id, name: member.user.display_name, role: member.role })),
    approvals,
    me,
  });
  const asker = members.find((member) => member.user.id === project.deletion_requested_by)?.user.display_name ?? "An owner";
  const myRole = members.find((member) => member.user.id === me)?.role;
  const canCallOff = myRole === "owner" || project.deletion_requested_by === me;

  const waitingOn: string[] = [];
  if (progress.ownersWaiting.length) waitingOn.push(`${names(progress.ownersWaiting)} ${progress.ownersWaiting.length === 1 ? "approves" : "approve"}`);
  if (progress.buildersWaiting.length) {
    waitingOn.push(`${names(progress.buildersWaiting)} ${progress.buildersWaiting.length === 1 ? "agrees" : "agree"} (or ${DATE.format(progress.deadline)} passes without an answer)`);
  }

  return (
    <section className="orx-card deletion-banner" aria-label="Deleting this project">
      <div className="flex flex-col gap-1">
        <span className="title">
          {asker} asked to delete {project.name}
        </span>
        <span className="body text-muted">
          Nothing is deleted yet, and new claims are paused.{" "}
          {waitingOn.length ? `It moves to the trash once ${waitingOn.join(", and ")}.` : "It moves to the trash shortly."} Owners can restore it for{" "}
          {TRASH_DAYS} days. The GitHub repository and its code aren&rsquo;t touched. Anyone who chooses to keep the project calls this off.
        </span>
      </div>
      <ul className="deletion-voters" aria-label="Who has a say">
        {progress.voters.map((voter) => (
          <li key={voter.id} className={`orx-pill ${voter.approved ? "orx-pill--conflict" : "orx-pill--neutral"}`}>
            {voter.name}: {voter.approved ? "agreed" : "hasn't answered"}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        {progress.canVote ? (
          <>
            <form action={voteDeletion.bind(null, project.id, project.slug, false)}>
              <button type="submit" className="orx-btn orx-btn--primary">
                Keep the project
              </button>
            </form>
            <form action={voteDeletion.bind(null, project.id, project.slug, true)}>
              <button type="submit" className="orx-btn orx-btn--danger">
                Agree to delete
              </button>
            </form>
          </>
        ) : null}
        {canCallOff && !progress.canVote ? (
          <form action={cancelDeletion.bind(null, project.id, project.slug)}>
            <button type="submit" className="orx-btn">
              Call it off
            </button>
          </form>
        ) : null}
      </div>
    </section>
  );
}
