import { VersionTag } from "@orchestratr/ui";
import type { VersionsView } from "@/lib/history-views";

export function Versions({ view }: { view: VersionsView }) {
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="heading m-0">Versions</h1>
        <p className="caption m-0 text-muted">
          Every version tag on {view.project.default_branch}, newest first. Changelogs come from the tasks merged since the tag before.
        </p>
      </header>

      {view.versions.length === 0 ? (
        <section className="orx-card flex flex-col gap-2 p-5">
          <h2 className="title m-0">No releases yet</h2>
          <p className="body m-0 text-muted">
            Tag a commit on {view.project.default_branch} and push the tag, for example{" "}
            <code className="code text-text">git tag v0.1.0 &amp;&amp; git push origin v0.1.0</code>. It appears here with a changelog of the tasks it
            includes.
          </p>
        </section>
      ) : (
        <ol className="orx-card m-0 list-none p-0" aria-label="Versions">
          {view.versions.map((version) => (
            <li key={version.id} className="version-row">
              <div className="flex flex-col items-start gap-2">
                <VersionTag variant={version.latest ? "latest" : "older"}>{version.tag}</VersionTag>
                <time className="mono-meta text-muted" dateTime={version.dateTime}>
                  {version.dateLabel}
                </time>
              </div>
              <div className="flex min-w-0 flex-col gap-2">
                {version.changes.length > 0 ? (
                  <ul className="version-row__changes">
                    {version.changes.map((change, index) => (
                      <li key={index}>{change}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="body m-0 text-muted">No changelog.</p>
                )}
                <div className="mono-meta text-muted">
                  {version.summary}
                  {version.previousTag ? ` · since ${version.previousTag}` : ""}
                </div>
              </div>
              <code className="mono-meta text-muted" title="Tagged commit">
                {version.shortSha}
              </code>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
