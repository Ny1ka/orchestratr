import { cx } from "./cx";
import { Icon } from "./Icon";

export interface QueueStackEntry {
  taskTitle: string;
  taskNumber: number | null;
  position: number;
  branch: string;
  ownerInitials: string;
  ownerName: string;
  /** Rebase, Checks, Merge: how many steps this entry has reached (0 to 3). */
  stepsDone: number;
  status: string;
  bounced: boolean;
  waiting: number;
}

const STEPS = ["Rebase", "Checks", "Merge"] as const;

/** The merge queue as a stack: the entry moving now on top, ghost cards for the ones waiting behind it. */
export function QueueStack({ entry }: { entry: QueueStackEntry | null }) {
  const ghosts = entry ? Math.min(2, entry.waiting) : 0;
  const reached = entry ? Math.max(0, Math.min(STEPS.length, entry.stepsDone)) : 0;
  const stepText = entry?.bounced ? "Bounced" : reached === 0 ? "Waiting" : `Step ${reached} of ${STEPS.length}: ${STEPS[reached - 1]}`;
  return (
    <div className={cx("orx-queue", !entry && "orx-queue--empty", entry?.bounced && "orx-queue--bounced")}>
      {Array.from({ length: ghosts }, (_, index) => (
        <div key={index} className="orx-queue__ghost" aria-hidden />
      ))}
      <section className="orx-card orx-queue__top" aria-label="Merge queue">
        <div className="orx-queue__label">
          <span>Merge queue</span>
          <span className="orx-stat__icon">
            <Icon name="merge" />
          </span>
        </div>
        {entry ? (
          <>
            <div>
              <div className="orx-queue__task">{entry.taskTitle}</div>
              <div className="orx-queue__branch">
                #{entry.position} · {entry.branch} · <span title={entry.ownerName}>{entry.ownerInitials}</span>
              </div>
            </div>
            <div className="orx-queue__steps" role="img" aria-label={stepText}>
              {STEPS.map((step, index) => (
                <span key={step} data-done={index < reached ? "" : undefined} />
              ))}
            </div>
            <div className="orx-queue__foot">
              <span>{entry.status}</span>
              <span>{entry.waiting > 0 ? `${entry.waiting} more waiting` : "Nothing waiting"}</span>
            </div>
          </>
        ) : (
          <>
            <div className="orx-queue__task">Queue is empty</div>
            <div className="orx-queue__foot">
              <span>Agents call request_merge when a task is ready.</span>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
