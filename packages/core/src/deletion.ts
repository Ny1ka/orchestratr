/**
 * Deleting a project, as the database decides it (supabase migration 20261220000012): an owner asks; every other owner
 * must approve; builders approve or object, and a builder who hasn't answered in DELETION_WAIT_DAYS counts as
 * approving; one objection keeps the project. Agreed, it goes to the trash for TRASH_DAYS, then is gone for good.
 * This mirrors those rules for the screens that explain them.
 */

export const DELETION_WAIT_DAYS = 7;
export const TRASH_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface DeletionMember {
  id: string;
  name: string;
  role: "owner" | "builder" | "viewer";
}

export interface DeletionVoter extends DeletionMember {
  approved: boolean;
}

export interface DeletionProgress {
  /** Owners and builders, the person who asked first. Viewers have no say. */
  voters: DeletionVoter[];
  /** Owners who still have to approve: nothing happens without them. */
  ownersWaiting: DeletionVoter[];
  /** Builders who haven't answered: they count as approving at the deadline. */
  buildersWaiting: DeletionVoter[];
  /** When quiet builders stop holding it up. */
  deadline: Date;
  /** The person looking: whether they still have something to say. */
  canVote: boolean;
}

export function deletionProgress(input: {
  requestedAt: Date;
  requestedBy: string | null;
  members: DeletionMember[];
  approvals: ReadonlySet<string>;
  me: string;
}): DeletionProgress {
  const voters = input.members
    .filter((member) => member.role !== "viewer")
    .map((member) => ({ ...member, approved: input.approvals.has(member.id) }))
    .sort((a, b) => Number(b.id === input.requestedBy) - Number(a.id === input.requestedBy) || Number(b.role === "owner") - Number(a.role === "owner"));
  const mine = voters.find((voter) => voter.id === input.me);
  return {
    voters,
    ownersWaiting: voters.filter((voter) => voter.role === "owner" && !voter.approved),
    buildersWaiting: voters.filter((voter) => voter.role === "builder" && !voter.approved),
    deadline: new Date(input.requestedAt.getTime() + DELETION_WAIT_DAYS * DAY_MS),
    canVote: Boolean(mine && !mine.approved),
  };
}

/** Whether someone may leave: not the last owner, and not the only person in the project (they delete it instead). */
export function leaveBlocker(role: DeletionMember["role"], memberCount: number, ownerCount: number): "only-member" | "last-owner" | null {
  if (memberCount <= 1) return "only-member";
  if (role === "owner" && ownerCount <= 1) return "last-owner";
  return null;
}
