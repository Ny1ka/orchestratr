import Link from "next/link";
import { AgentChip, Avatar, SyncPill } from "@orchestratr/ui";
import type { PeopleView } from "@/lib/people-views";

export function People({ view, basePath }: { view: PeopleView; basePath: string }) {
  const alone = view.people.length <= 1;
  return (
    <div className="flex flex-col gap-6">
      <header className="flex items-center gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="heading m-0">People</h1>
          <p className="caption m-0 text-muted">
            {view.people.length} {view.people.length === 1 ? "person" : "people"} on {view.project.name}. Who is working on what, what they finished this week, and which agents they use.
          </p>
        </div>
        <span className="flex-1" />
        {view.canInvite ? (
          <Link href={`${basePath}/settings#invites`} className="orx-btn">
            Invite
          </Link>
        ) : null}
      </header>

      <ul className="people-grid m-0 list-none p-0" aria-label="People">
        {view.people.map((person) => (
          <li key={person.id} className="orx-card person-card">
            <div className="flex items-center gap-3">
              <Avatar person={{ id: person.id, displayName: person.displayName, avatarUrl: person.avatarUrl, live: person.live }} />
              <div className="flex min-w-0 flex-col">
                <span className="title truncate">{person.displayName}</span>
                {person.login ? <span className="mono-meta truncate text-muted">@{person.login}</span> : null}
              </div>
              <span className="flex-1" />
              {person.live ? <span className="caption text-success">Live</span> : null}
              <span className="orx-pill orx-pill--neutral">{person.roleLabel}</span>
            </div>

            <div className="flex flex-col gap-2">
              <span className="label">Working on</span>
              {person.claims.length > 0 ? (
                <ul className="m-0 flex list-none flex-col gap-2 p-0">
                  {person.claims.map((claim) => (
                    <li key={claim.id} className="person-card__claim">
                      <div className="flex min-w-0 flex-col gap-1">
                        <span className="body truncate">
                          {claim.number !== null ? <span className="orx-num text-muted">#{claim.number} </span> : null}
                          {claim.title}
                        </span>
                        <span className="mono-meta truncate text-muted">
                          {claim.branch} · {claim.durationLabel}
                        </span>
                      </div>
                      <AgentChip agent={claim.agent} compact />
                      {claim.queueLabel && (claim.queueTone === "conflict" || claim.health === "clean" || claim.health === "unknown") ? (
                        <span className={`orx-pill ${claim.queueTone === "conflict" ? "orx-pill--conflict" : "orx-pill--review"}`}>{claim.queueLabel}</span>
                      ) : (
                        <SyncPill health={claim.health} />
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="caption text-muted">{person.role === "viewer" ? "Viewers follow along without claiming tasks." : "Not working on a task right now."}</span>
              )}
            </div>

            <div className="person-card__stats">
              <div className="flex items-baseline gap-2">
                <span className="metric-sm">{person.doneThisWeek}</span>
                <span className="caption text-muted">{person.doneThisWeek === 1 ? "task" : "tasks"} done this week</span>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2" aria-label="Agents used">
                {person.agents.length > 0 ? (
                  person.agents.map((agent) => <AgentChip key={agent} agent={agent} />)
                ) : (
                  <span className="caption text-muted">No agent work yet</span>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>

      {alone ? (
        <section className="orx-card flex flex-col gap-2 p-5">
          <h2 className="title m-0">It's just you so far</h2>
          <p className="body m-0 text-muted">
            {view.canInvite ? (
              <>
                Create an invite link in <Link href={`${basePath}/settings#invites`}>Settings</Link> and send it to whoever is building with you. They join with
                one click.
              </>
            ) : (
              "Ask a project owner for an invite link to bring more people in."
            )}
          </p>
        </section>
      ) : null}
    </div>
  );
}
