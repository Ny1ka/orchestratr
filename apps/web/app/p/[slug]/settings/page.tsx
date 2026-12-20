import type { Metadata } from "next";
import { MEMBER_ROLE_LABELS } from "@orchestratr/core";
import { getInvites, getMyRole, getProjectBySlug } from "@/lib/data";
import { formatRelativeExpiry } from "@/lib/format";
import { revokeInvite } from "./actions";
import { InviteForm } from "./InviteForm";
import { ProjectDetailsForm } from "./ProjectDetailsForm";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const project = await getProjectBySlug(slug);
  const myRole = await getMyRole(project.id);
  const isOwner = myRole === "owner";
  const invites = isOwner ? await getInvites(project.id) : [];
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

      {isOwner ? (
        <section id="invites" className="flex flex-col gap-4 border-t border-border pt-6" aria-labelledby="invites-heading">
          <div className="flex flex-col gap-1">
            <h2 id="invites-heading" className="label m-0">
              Invite links
            </h2>
            <p className="caption m-0 text-muted">Anyone with a link can join with its role until it expires or runs out of uses.</p>
          </div>
          <InviteForm projectId={project.id} slug={project.slug} />
          {invites.length > 0 ? (
            <ul className="orx-card m-0 list-none px-4 py-0">
              {invites.map((invite) => {
                const expired = new Date(invite.expires_at) <= now;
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
    </div>
  );
}
