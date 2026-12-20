import type { CSSProperties } from "react";
import { VersionTag } from "@orchestratr/ui";
import type { TimelineMarkerView, TimelineView } from "@/lib/history-views";

const PHASE_STATUS_LABEL = { done: "Done", current: "Current phase", upcoming: "Upcoming" } as const;

function position(at: number): CSSProperties {
  return { left: `${at}%` };
}

/** Lines that cross every lane sit on the grid, so they skip the label column. */
function chartLeft(at: number): CSSProperties {
  return { left: `calc(var(--timeline-label) + (100% - var(--timeline-label)) * ${at / 100})` };
}

function markerClass(base: string, marker: TimelineMarkerView): string {
  return `${base} timeline-marker--${marker.align}`;
}

export function Timeline({ view }: { view: TimelineView }) {
  const hasHistory = view.releases.length > 0 || view.merges.length > 0;
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-1">
        <h1 className="heading m-0">Timeline</h1>
        <p className="caption m-0 text-muted">
          Phases, releases and merges to scale. Hover or focus a release to read its changelog.
        </p>
      </header>

      <section className="orx-card timeline" aria-label="Project timeline">
        <div className="timeline__grid">
          <div className="timeline__lane-label label" aria-hidden />
          <div className="timeline__axis" aria-hidden>
            {view.ticks.map((tick) => (
              <span key={tick.label} className="timeline__tick mono-meta" style={position(tick.at)}>
                {tick.label}
              </span>
            ))}
          </div>

          <div className="timeline__lane-label label">Phases</div>
          <div className="timeline__lane timeline__lane--phases">
            {view.phases.length === 0 ? <span className="caption text-muted timeline__empty">No phases yet. Add them in Settings.</span> : null}
            <ol className="timeline__phases" aria-label="Phases">
              {view.phases.map((phase) => (
                <li
                  key={phase.id}
                  className={`timeline-phase timeline-phase--${phase.status}${phase.open ? " timeline-phase--open" : ""}`}
                  style={{ left: `${phase.left}%`, width: `${phase.width}%` }}
                  title={`${phase.name} · ${PHASE_STATUS_LABEL[phase.status]}${phase.dateLabel ? ` · ends ${phase.dateLabel}` : " · no target date"}`}
                >
                  <span className="timeline-phase__name">{phase.name}</span>
                  {phase.dateLabel ? <span className="timeline-phase__date mono-meta">{phase.dateLabel}</span> : null}
                </li>
              ))}
            </ol>
          </div>

          <div className="timeline__lane-label label">Releases</div>
          <div className="timeline__lane">
            {view.releases.length === 0 ? <span className="caption text-muted timeline__empty">No releases yet. Push a version tag such as v0.1.0.</span> : null}
            <ul className="timeline__markers" aria-label="Releases">
              {view.releases.map((release, index) => (
                <li
                  key={release.id}
                  className={`${markerClass("timeline-marker timeline-marker--release", release)}${index % 2 === 1 ? " timeline-marker--below" : ""}`} style={position(release.at)}>
                  <button type="button" className="timeline-marker__hit" aria-describedby={`release-${release.id}`}>
                    <span className="timeline-marker__dot" aria-hidden />
                    <span className="sr-only">
                      Release {release.tag}, {release.dateLabel}
                    </span>
                  </button>
                  <span className="timeline-marker__tag" aria-hidden>
                    <VersionTag variant={release.latest ? "latest" : "older"}>{release.tag}</VersionTag>
                  </span>
                  <div id={`release-${release.id}`} role="tooltip" className="timeline-popover">
                    <div className="flex items-center gap-2">
                      <VersionTag variant={release.latest ? "latest" : "older"}>{release.tag}</VersionTag>
                      <time className="mono-meta text-muted" dateTime={release.dateTime}>
                        {release.dateLabel}
                      </time>
                    </div>
                    {release.changes.length > 0 ? (
                      <ul className="timeline-popover__changes">
                        {release.changes.map((change, index) => (
                          <li key={index}>{change}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="caption m-0 text-muted">No changelog.</p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="timeline__lane-label label">Merges</div>
          <div className="timeline__lane timeline__lane--merges">
            {view.merges.length === 0 ? <span className="caption text-muted timeline__empty">Nothing merged through Orchestratr yet.</span> : null}
            <ul className="timeline__markers" aria-label="Merges">
              {view.merges.map((merge) => (
                <li key={merge.id} className={markerClass("timeline-marker timeline-marker--merge", merge)} style={position(merge.at)}>
                  <button type="button" className="timeline-marker__hit" aria-describedby={`merge-${merge.id}`}>
                    <span className="timeline-marker__dot" aria-hidden />
                    <span className="sr-only">
                      Merged {merge.number !== null ? `#${merge.number} ` : ""}
                      {merge.title}, {merge.dateLabel}
                    </span>
                  </button>
                  <div id={`merge-${merge.id}`} role="tooltip" className="timeline-popover timeline-popover--compact">
                    <div className="title">
                      {merge.number !== null ? <span className="orx-num text-muted">#{merge.number} </span> : null}
                      {merge.title}
                    </div>
                    <div className="mono-meta text-muted">
                      {merge.by ? `${merge.by} · ` : ""}
                      <time dateTime={merge.dateTime}>{merge.dateLabel}</time>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </div>

          {view.ticks.map((tick) => (
            <span key={tick.label} className="timeline__gridline" style={chartLeft(tick.at)} aria-hidden />
          ))}
          <div className="timeline__today" style={chartLeft(view.today)} aria-hidden>
            <span className="timeline__today-label mono-meta">Today · {view.todayLabel}</span>
          </div>
        </div>
      </section>

      <div className="flex items-center gap-5 caption text-muted" aria-label="Legend">
        <span className="flex items-center gap-2">
          <span className="timeline-legend timeline-legend--current" aria-hidden /> Current phase
        </span>
        <span className="flex items-center gap-2">
          <span className="timeline-legend timeline-legend--release" aria-hidden /> Release
        </span>
        <span className="flex items-center gap-2">
          <span className="timeline-legend timeline-legend--merge" aria-hidden /> Merge
        </span>
        {!hasHistory ? <span>Merges and releases appear here once the GitHub App is installed.</span> : null}
      </div>
    </div>
  );
}
