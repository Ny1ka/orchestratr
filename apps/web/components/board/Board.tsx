"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import Link from "next/link";
import {
  adjacentStatus,
  DONE_COLUMN_LIMIT,
  moveBoardFocus,
  orderBetween,
  TASK_STATUS_LABELS,
  TASK_STATUSES,
  type BoardDirection,
  type TaskStatus,
} from "@orchestratr/core";
import { BoardColumn, Button, cx, Kbd, TaskCard } from "@orchestratr/ui";
import { CopyButton } from "@/components/CopyButton";
import type { MoveTaskAction, SaveTaskAction } from "@/lib/board-actions";
import type { BoardTaskView, BoardView } from "@/lib/views";
import { TaskDrawer, type DrawerTarget } from "./TaskDrawer";

const EMPTY_COLUMN_TEXT: Record<TaskStatus, string> = {
  backlog: "Nothing in the backlog",
  ready: "Nothing ready",
  in_progress: "Nothing in progress",
  in_review: "Nothing in review",
  done: "Nothing done yet",
};

const ARROW_DIRECTIONS: Record<string, BoardDirection> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
};

interface MoveSession {
  taskId: string;
  originStatus: TaskStatus;
  originOrder: number;
}

function sortColumn(status: TaskStatus, tasks: BoardTaskView[]): BoardTaskView[] {
  if (status === "done") return [...tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return [...tasks].sort((a, b) => a.order - b.order || a.number - b.number);
}

export interface BoardProps {
  view: BoardView;
  basePath: string;
  moveTask: MoveTaskAction;
  saveTask: SaveTaskAction;
}

export function Board({ view, basePath, moveTask, saveTask }: BoardProps) {
  const [tasks, setTasks] = useState(view.tasks);
  const [showAllDone, setShowAllDone] = useState(false);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [moveSession, setMoveSession] = useState<MoveSession | null>(null);
  const [drawer, setDrawer] = useState<DrawerTarget | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [dragTarget, setDragTarget] = useState<TaskStatus | null>(null);
  const cardRefs = useRef(new Map<string, HTMLButtonElement>());
  const draggedId = useRef<string | null>(null);

  const moveSessionRef = useRef(moveSession);
  moveSessionRef.current = moveSession;

  useEffect(() => {
    if (!moveSessionRef.current) setTasks(view.tasks);
  }, [view.tasks]);

  const columns = useMemo(() => {
    const byStatus = new Map<TaskStatus, BoardTaskView[]>(TASK_STATUSES.map((status) => [status, []]));
    for (const task of tasks) byStatus.get(task.status)!.push(task);
    return TASK_STATUSES.map((status) => {
      const sorted = sortColumn(status, byStatus.get(status)!);
      const visible = status === "done" && !showAllDone ? sorted.slice(0, DONE_COLUMN_LIMIT) : sorted;
      return { status, all: sorted, visible };
    });
  }, [tasks, showAllDone]);

  const positionOf = useCallback(
    (taskId: string) => {
      for (const [column, entry] of columns.entries()) {
        const row = entry.visible.findIndex((task) => task.id === taskId);
        if (row >= 0) return { column, row };
      }
      return null;
    },
    [columns],
  );

  const focusTask = useCallback((taskId: string) => {
    setFocusedId(taskId);
    requestAnimationFrame(() => cardRefs.current.get(taskId)?.focus());
  }, []);

  const commitMove = useCallback(
    async (taskId: string, status: TaskStatus, order: number, previous: { status: TaskStatus; order: number }) => {
      setError(null);
      const result = await moveTask(taskId, status, order);
      if (result.error) {
        setTasks((current) => current.map((task) => (task.id === taskId ? { ...task, ...previous } : task)));
        setError(result.error);
      }
    },
    [moveTask],
  );

  const placeTask = useCallback((taskId: string, status: TaskStatus, order: number) => {
    setTasks((current) =>
      current.map((task) => (task.id === taskId ? { ...task, status, order, updatedAt: status !== task.status ? new Date().toISOString() : task.updatedAt } : task)),
    );
  }, []);

  function orderAtEnd(status: TaskStatus, excludeId: string): number {
    const column = columns.find((entry) => entry.status === status)!.all.filter((task) => task.id !== excludeId);
    const last = column.at(-1);
    return orderBetween(last ? last.order : null, null);
  }

  function handleMoveKey(event: { key: string; preventDefault: () => void }, session: MoveSession, task: BoardTaskView) {
    const key = event.key;
    if (key === "Escape") {
      event.preventDefault();
      placeTask(task.id, session.originStatus, session.originOrder);
      setMoveSession(null);
      setAnnouncement(`Move cancelled. ${task.title} stays in ${TASK_STATUS_LABELS[session.originStatus]}.`);
      focusTask(task.id);
      return;
    }
    if (key === "Enter" || key === "m" || key === "M") {
      event.preventDefault();
      setMoveSession(null);
      setAnnouncement(`${task.title} moved to ${TASK_STATUS_LABELS[task.status]}.`);
      if (task.status !== session.originStatus || task.order !== session.originOrder) {
        void commitMove(task.id, task.status, task.order, { status: session.originStatus, order: session.originOrder });
      }
      focusTask(task.id);
      return;
    }
    if (key === "ArrowLeft" || key === "ArrowRight") {
      event.preventDefault();
      const status = adjacentStatus(task.status, key === "ArrowLeft" ? -1 : 1);
      if (status === task.status) return;
      placeTask(task.id, status, orderAtEnd(status, task.id));
      setAnnouncement(`${TASK_STATUS_LABELS[status]}. Enter to drop, Escape to cancel.`);
      focusTask(task.id);
      return;
    }
    if ((key === "ArrowUp" || key === "ArrowDown") && task.status !== "done") {
      event.preventDefault();
      const column = columns.find((entry) => entry.status === task.status)!.all;
      const index = column.findIndex((entry) => entry.id === task.id);
      const target = key === "ArrowUp" ? index - 1 : index + 1;
      if (target < 0 || target >= column.length) return;
      const neighbour = column[target]!;
      const beyond = column[key === "ArrowUp" ? target - 1 : target + 1];
      const order =
        key === "ArrowUp" ? orderBetween(beyond ? beyond.order : null, neighbour.order) : orderBetween(neighbour.order, beyond ? beyond.order : null);
      placeTask(task.id, task.status, order);
      setAnnouncement(`Position ${target + 1} of ${column.length} in ${TASK_STATUS_LABELS[task.status]}.`);
      focusTask(task.id);
    }
  }

  const moveStartEvent = useRef<Event | null>(null);
  const moveKeyHandler = useRef<(event: globalThis.KeyboardEvent) => void>(() => {});
  moveKeyHandler.current = (event) => {
    if (!moveSession || event === moveStartEvent.current) return;
    const task = tasks.find((entry) => entry.id === moveSession.taskId);
    if (task) handleMoveKey(event, moveSession, task);
  };

  // While moving, keys are read on the window: the card remounts when it changes column and must not drop keys.
  useEffect(() => {
    if (!moveSession) return;
    const listener = (event: globalThis.KeyboardEvent) => moveKeyHandler.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [moveSession]);

  function handleCardKey(event: KeyboardEvent, task: BoardTaskView) {
    if (moveSession) return;
    const direction = ARROW_DIRECTIONS[event.key];
    if (direction) {
      event.preventDefault();
      const from = positionOf(task.id);
      if (!from) return;
      const lengths = columns.map((entry) => entry.visible.length);
      const to = moveBoardFocus(lengths, from, direction);
      const target = columns[to.column]?.visible[to.row];
      if (target) focusTask(target.id);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      setDrawer({ kind: "edit", task });
      return;
    }
    if ((event.key === "m" || event.key === "M") && view.canEdit) {
      event.preventDefault();
      moveStartEvent.current = event.nativeEvent;
      setMoveSession({ taskId: task.id, originStatus: task.status, originOrder: task.order });
      setAnnouncement(`Moving ${task.title}. Left and right change the column, up and down the position. Enter to drop, Escape to cancel.`);
    }
  }

  function handleDragStart(event: DragEvent, task: BoardTaskView) {
    draggedId.current = task.id;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", task.id);
  }

  function handleDrop(event: DragEvent, status: TaskStatus) {
    event.preventDefault();
    setDragTarget(null);
    const taskId = draggedId.current;
    draggedId.current = null;
    if (!taskId) return;
    const task = tasks.find((entry) => entry.id === taskId);
    if (!task) return;

    const column = columns.find((entry) => entry.status === status)!;
    const others = column.visible.filter((entry) => entry.id !== taskId);
    let insertAt = others.length;
    for (const [index, other] of others.entries()) {
      const rect = cardRefs.current.get(other.id)?.getBoundingClientRect();
      if (rect && event.clientY < rect.top + rect.height / 2) {
        insertAt = index;
        break;
      }
    }
    const before = others[insertAt - 1];
    const after = others[insertAt];
    const order = status === "done" ? orderAtEnd(status, taskId) : orderBetween(before ? before.order : null, after ? after.order : null);
    if (task.status === status && task.order === order) return;

    const previous = { status: task.status, order: task.order };
    placeTask(taskId, status, order);
    setAnnouncement(`${task.title} moved to ${TASK_STATUS_LABELS[status]}.`);
    void commitMove(taskId, status, order, previous);
  }

  const totalTasks = tasks.length;
  const firstFocusable = columns.find((entry) => entry.visible.length > 0)?.visible[0]?.id ?? null;
  const tabStopId = focusedId && tasks.some((task) => task.id === focusedId) ? focusedId : firstFocusable;
  const filterHref = (phaseId: string | null) => (phaseId ? `${basePath}/board?phase=${phaseId}` : `${basePath}/board`);

  return (
    <div className="flex min-w-0 flex-col gap-5">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className="heading m-0">Board</h1>
        <nav aria-label="Filter by phase" className="flex flex-wrap items-center gap-1">
          <Link href={filterHref(null)} className={cx("orx-btn orx-btn--ghost", !view.phaseFilter && "board-filter--active")} aria-current={!view.phaseFilter ? "true" : undefined}>
            All phases
          </Link>
          {view.phases.map((phase) => (
            <Link
              key={phase.id}
              href={filterHref(phase.id)}
              className={cx("orx-btn orx-btn--ghost", view.phaseFilter === phase.id && "board-filter--active")}
              aria-current={view.phaseFilter === phase.id ? "true" : undefined}
            >
              {phase.name}
            </Link>
          ))}
        </nav>
        <span className="flex-1" />
        <span className="caption hidden text-muted xl:inline">
          <Kbd>↑↓←→</Kbd> focus · <Kbd>Enter</Kbd> open · <Kbd>M</Kbd> move
        </span>
        <Button
          variant="primary"
          disabled={!view.canEdit}
          title={view.canEdit ? undefined : "Viewers can't add tasks"}
          onClick={() => setDrawer({ kind: "new", status: "backlog", phaseId: view.phaseFilter })}
        >
          New task
        </Button>
      </header>

      <p className="sr-only" aria-live="assertive">
        {announcement}
      </p>
      {error ? (
        <p className="field-error m-0" role="alert">
          {error}
        </p>
      ) : null}

      {totalTasks === 0 ? (
        <div className="orx-card flex items-center justify-between gap-4 p-4">
          <p className="body m-0 text-muted">
            No tasks yet. Run <code className="code text-text">orx claim</code> from your agent to start one, or add one with New task.
          </p>
          <CopyButton value="orx claim" />
        </div>
      ) : (
        <div className="board-grid" role="group" aria-label="Task board">
          {columns.map(({ status, all, visible }) => (
            <div
              key={status}
              className={cx("board-drop", dragTarget === status && "board-drop--over")}
              onDragOver={(event) => {
                if (!view.canEdit || !draggedId.current) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                if (dragTarget !== status) setDragTarget(status);
              }}
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragTarget(null);
              }}
              onDrop={(event) => handleDrop(event, status)}
            >
              <BoardColumn
                title={TASK_STATUS_LABELS[status]}
                count={all.length}
                emptyText={EMPTY_COLUMN_TEXT[status]}
                footer={
                  status === "done" && all.length > DONE_COLUMN_LIMIT ? (
                    <button type="button" className="orx-btn orx-btn--ghost self-start" onClick={() => setShowAllDone((value) => !value)}>
                      {showAllDone ? "Show recent" : `Show all ${all.length}`}
                    </button>
                  ) : null
                }
              >
                {visible.map((task) => (
                  <button
                    key={task.id}
                    ref={(element) => {
                      if (element) cardRefs.current.set(task.id, element);
                      else cardRefs.current.delete(task.id);
                    }}
                    type="button"
                    className="board-card"
                    tabIndex={task.id === tabStopId ? 0 : -1}
                    draggable={view.canEdit && !moveSession}
                    aria-roledescription="task card"
                    aria-label={`#${task.number} ${task.title}, ${TASK_STATUS_LABELS[task.status]}${task.claim ? `, claimed by ${task.claim.ownerName}` : ""}`}
                    onFocus={() => setFocusedId(task.id)}
                    onClick={() => !moveSession && setDrawer({ kind: "edit", task })}
                    onKeyDown={(event) => handleCardKey(event, task)}
                    onDragStart={(event) => handleDragStart(event, task)}
                    onDragEnd={() => {
                      draggedId.current = null;
                      setDragTarget(null);
                    }}
                  >
                    <TaskCard
                      number={task.number}
                      title={task.title}
                      areaNames={task.areaNames}
                      phaseName={view.phaseFilter ? null : task.phaseName}
                      assigneeName={task.assigneeName}
                      claim={task.claim}
                      selected={focusedId === task.id && !moveSession}
                      moving={moveSession?.taskId === task.id}
                    />
                  </button>
                ))}
              </BoardColumn>
            </div>
          ))}
        </div>
      )}

      {drawer ? (
        <TaskDrawer
          target={drawer}
          canEdit={view.canEdit}
          phases={view.phases}
          areas={view.areas}
          members={view.members}
          orderForNew={(status) => orderAtEnd(status, "")}
          saveTask={saveTask}
          onClose={() => {
            const focusBack = drawer.kind === "edit" ? drawer.task.id : null;
            setDrawer(null);
            if (focusBack) focusTask(focusBack);
          }}
        />
      ) : null}
    </div>
  );
}
