import type { Metadata } from "next";
import { INVITE_EXPIRY_CHOICES, INVITE_EXPIRY_LABELS, inviteNeverExpires, leaveBlocker, MEMBER_ROLE_LABELS } from "@orchestratr/core";
import { AreaEditor } from "@/components/settings/AreaEditor";
import { DeleteProjectSection } from "@/components/settings/DeleteProjectSection";
import { LeaveProjectButton } from "@/components/settings/LeaveProjectButton";
import { GitHubSection } from "@/components/settings/GitHubSection";
import { listMyRepos } from "@/lib/github-actions";
import { parseLinkResult } from "@/lib/github-link";
import { PhaseEditor } from "@/components/settings/PhaseEditor";
import { SeenMarker } from "@/components/setup/SeenMarker";
import { SpecImport } from "@/components/spec/SpecImport";
import { worksFromGitHub } from "@/lib/github-work";
import { getInvites, getMyRole, getMySetupMarks, getProjectSnapshot, getSpecState, requireUser } from "@/lib/data";
import { formatRelativeExpiry } from "@/lib/format";
import { extendInvite, revokeInvite } from "./actions";
import { addArea, addAsset, deleteArea, updateArea } from "./area-actions";
import { addPhase, deletePhase, reorderPhases, updatePhase } from "./phase-actions";
import { InviteForm } from "./InviteForm";
import { ProjectDetailsForm } from "./ProjectDetailsForm";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ github?: string | string[] }>;
}) {
  const [{ slug }, { github }] = await Promise.all([params, searchParams]);
  const [snapshot, user] = await Promise.all([getProjectSnapshot(slug), requireUser()]);
  const { project } = snapshot;
  const [myRole, specState, marks] = await Promise.all([getMyRole(project.id), getSpecState(project.id), getMySetupMarks(project.id)]);
  const taskCounts: Record<string, number> = {};
  for (const task of snapshot.tasks) if (task.phase_id) taskCounts[task.phase_id] = (taskCounts[task.phase_id] ?? 0) + 1;
  const areaTaskCounts: Record<string, number> = {};
  for (const task of snapshot.tasks) for (const areaId of task.area_ids) areaTaskCounts[areaId] = (areaTaskCounts[areaId] ?? 0) + 1;
  const isOwner = myRole === "owner";
  const [invites, repos] = isOwner ? await Promise.all([getInvites(project.id), listMyRepos()]) : [[], null];
  const now = new Date();

  return (
    <div className="flex flex-col gap-7">
      <h1 className="heading m-0">Settings</h1>

      <section className="flex flex-col gap-4" aria-labelledby="details-heading">
        <h2 id="details-heading" className="label m-0">
          Project
        </h2>
        <ProjectDetailsForm project={project} canEdit={isOwner} />
      </section>

      <GitHubSection project={project} canEdit={isOwner} result={parseLinkResult(github)} repos={repos} />

      <section id="spec" className="flex flex-col gap-4 border-t border-border pt-6" aria-labelledby="spec-heading">
        <div className="flex flex-col gap-1">
          <h2 id="spec-heading" className="label m-0">
            Spec
          </h2>
          <p className="caption m-0 text-muted">The phases and tasks come from the spec you&rsquo;re building to. Import it again whenever it changes.</p>
        </div>
        <SpecImport
          projectId={project.id}
          slug={project.slug}
          basePath={`/p/${project.slug}`}
          repo={isOwner && project.repo_setup_at ? project.repo_full_name : null}
          canImport={myRole === "owner" || myRole === "builder"}
          spec={specState.spec}
          board={specState.board}
        />
      </section>

      <section className="flex flex-col gap-4 border-t border-border pt-6" aria-labelledby="phases-heading">
        <div className="flex flex-col gap-1">
          <h2 id="phases-heading" className="label m-0">
            Phases
          </h2>
          {worksFromGitHub(snapshot) ? (
            <p className="caption m-0 text-muted">
              This project&rsquo;s phases are its{" "}
              <a href={`https://github.com/${project.repo_full_name}/milestones`} target="_blank" rel="noreferrer" className="issues-link">
                GitHub milestones
              </a>
              : add, rename and date them there. The phases below only hold Orchestratr tasks that haven&rsquo;t moved to GitHub yet.
            </p>
          ) : (
            <p className="caption m-0 text-muted">Overall progress is the weighted average of phases. One phase is current at a time.</p>
          )}
        </div>
        <PhaseEditor
          phases={snapshot.phases}
          taskCounts={taskCounts}
          canEdit={isOwner}
          actions={{
            addPhase: addPhase.bind(null, project.slug, project.id),
            updatePhase: updatePhase.bind(null, project.slug),
            reorderPhases: reorderPhases.bind(null, project.slug, project.id),
            deletePhase: deletePhase.bind(null, project.slug),
          }}
        />
      </section>

      <section id="areas" className="flex flex-col gap-4 border-t border-border pt-6" aria-labelledby="areas-heading">
        <div className="flex flex-col gap-1">
          <h2 id="areas-heading" className="label m-0">
            File areas
          </h2>
          <p className="caption m-0 text-muted">
            A claim leases its task's areas. Two claims on overlapping areas warn each other; an exclusive area allows one claim at a time.
          </p>
        </div>
        <AreaEditor
          areas={snapshot.areas}
          taskCounts={areaTaskCounts}
          canEdit={isOwner}
          showAssets={project.template === "roblox"}
          actions={{
            addArea: addArea.bind(null, project.slug, project.id),
            addAsset: addAsset.bind(null, project.slug, project.id),
            updateArea: updateArea.bind(null, project.slug),
            deleteArea: deleteArea.bind(null, project.slug),
          }}
        />
      </section>

      {isOwner ? (
        <section id="invites" className="flex flex-col gap-4 border-t border-border pt-6" aria-labelledby="invites-heading">
          <SeenMarker projectId={project.id} slug={project.slug} which="invites" already={marks.has("invites")} whenVisible />
          <div className="flex flex-col gap-1">
            <h2 id="invites-heading" className="label m-0">
              Invites
            </h2>
            <p className="caption m-0 text-muted">
              Anyone with an invite can join with its role until it expires or runs out of uses. Expiry is only for the link: people who join stay until they leave
              or are removed. Extend an invite (or make it never expire) any time.
            </p>
          </div>
          <InviteForm projectId={project.id} slug={project.slug} projectName={project.name} />
          {invites.length > 0 ? (
            <ul className="orx-card m-0 list-none px-4 py-0">
              {invites.map((invite) => {
                const expired = !inviteNeverExpires(invite.expires_at) && new Date(invite.expires_at) <= now;
                const usedUp = invite.max_uses !== null && invite.uses >= invite.max_uses;
                const status = invite.revoked_at ? "Revoked" : expired ? "Expired" : usedUp ? "Used up" : formatRelativeExpiry(invite.expires_at, now);
                const active = !invite.revoked_at && !expired && !usedUp;
                return (
                  <li key={invite.id} className="flex items-center gap-3 border-b border-border py-3 last:border-b-0">
                    <span className="title">{MEMBER_ROLE_LABELS[invite.role]}</span>
                    <span className="mono-meta text-muted">
                      {invite.uses}
                      {invite.max_uses !== null ? ` of ${invite.max_uses}` : ""} used
                    </span>
                    <span className="flex-1" />
                    <span className={active ? "orx-pill orx-pill--sync" : "orx-pill orx-pill--neutral"}>{status}</span>
                    {!invite.revoked_at && !usedUp && !inviteNeverExpires(invite.expires_at) ? (
                      <form action={extendInvite.bind(null, invite.id, project.slug)} className="flex items-center gap-2">
                        <label className="sr-only" htmlFor={`extend-${invite.id}`}>
                          New expiry
                        </label>
                        <select id={`extend-${invite.id}`} name="expires" className="input invite-extend" defaultValue="never">
                          {INVITE_EXPIRY_CHOICES.filter((choice) => choice !== "1").map((choice) => (
                            <option key={choice} value={choice}>
                              {choice === "never" ? "Never expire" : `${INVITE_EXPIRY_LABELS[choice].replace("In ", "")} from now`}
                            </option>
                          ))}
                        </select>
                        <button type="submit" className="orx-btn orx-btn--ghost">
                          {expired ? "Reopen" : "Extend"}
                        </button>
                      </form>
                    ) : null}
                    {active ? (
                      <form action={revokeInvite.bind(null, invite.id, project.slug)}>
                        <button type="submit" className="orx-btn orx-btn--ghost">
                          Revoke
                        </button>
                      </form>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          ) : null}
        </section>
      ) : null}

      {myRole ? (
        <section id="leave" className="settings-section" aria-labelledby="leave-heading">
          <div className="flex flex-col gap-1">
            <h2 id="leave-heading" className="label m-0">
              Leave project
            </h2>
            <p className="caption m-0 text-muted">You stop seeing {project.name} and your claims are released. Someone can invite you back.</p>
          </div>
          <LeaveProjectButton
            projectId={project.id}
            slug={project.slug}
            name={project.name}
            blocker={leaveBlocker(myRole, snapshot.members.length, snapshot.members.filter((member) => member.role === "owner").length)}
            others={snapshot.members.filter((member) => member.user.id !== user.id).map((member) => ({ id: member.user.id, name: member.user.display_name }))}
          />
        </section>
      ) : null}

      {isOwner ? (
        <DeleteProjectSection
          projectId={project.id}
          slug={project.slug}
          name={project.name}
          othersToAsk={snapshot.members.filter((member) => member.user.id !== user.id && member.role !== "viewer").length}
          pending={project.deletion_requested_at !== null}
        />
      ) : null}
    </div>
  );
}
