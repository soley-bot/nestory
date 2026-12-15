"use client";

import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import Link from "next/link";
import { useState } from "react";
import { Columns3, Eye, GripVertical, ListChecks } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type {
  MaintenanceActor,
  MaintenanceCase,
  MaintenanceStatus,
} from "@/features/maintenance/maintenance.types";
import { canTransitionMaintenanceStatus } from "@/features/maintenance/maintenance.workflow";
import { cn } from "@/lib/utils";

export type BoardSurfaceProps = {
  actorMode: MaintenanceActor["workflowMode"];
  cases: MaintenanceCase[];
  emptyLabel: string;
  onStatusChange?: (
    maintenanceCase: MaintenanceCase,
    status: MaintenanceStatus,
  ) => void;
  onSelect: (taskId: string) => void;
  parentOwnsViewSelection?: boolean;
  selectedTaskId: string;
  statusChangePending?: boolean;
  waitingForReviewLabel?: boolean;
};

const BOARD_COLUMNS: Array<{
  detail: string;
  status: MaintenanceStatus;
  title: string;
}> = [
  { detail: "New", status: "pending", title: "Pending" },
  { detail: "Ready for a visit", status: "scheduled", title: "Scheduled" },
  { detail: "Work is moving", status: "in_progress", title: "In progress" },
  { detail: "On hold", status: "blocked", title: "On hold" },
  { detail: "Waiting for manager check", status: "ready_for_review", title: "Waiting for manager check" },
  { detail: "Done", status: "completed", title: "Completed" },
  { detail: "Cancelled", status: "cancelled", title: "Cancelled" },
];

export function BoardSurface({
  actorMode,
  cases,
  emptyLabel,
  onStatusChange,
  onSelect,
  parentOwnsViewSelection = false,
  selectedTaskId,
  statusChangePending = false,
  waitingForReviewLabel = false,
}: BoardSurfaceProps) {
  const [presentation, setPresentation] = useState<"board" | "list">(
    actorMode === "assigned" ? "list" : "board",
  );
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { delay: 120, tolerance: 6 },
    }),
    useSensor(KeyboardSensor),
  );

  function handleDragEnd(event: DragEndEvent) {
    const taskId = String(event.active.id);
    const nextStatus = String(event.over?.id ?? "");
    const maintenanceCase = cases.find((candidate) => candidate.id === taskId);

    if (
      !maintenanceCase ||
      !onStatusChange ||
      !isMaintenanceStatus(nextStatus) ||
      maintenanceCase.status === nextStatus ||
      !canTransitionMaintenanceStatus(
        maintenanceCase.status,
        nextStatus,
        { actorMode, executionMode: maintenanceCase.executionMode },
      )
    ) {
      return;
    }

    onStatusChange(maintenanceCase, nextStatus);
  }

  if (cases.length === 0) {
    return (
      <div className="rounded-md border border-dashed border-border bg-card px-4 py-8 text-center text-sm text-muted-foreground">
        {emptyLabel}
      </div>
    );
  }

  if (actorMode === "assigned") {
    return (
      <BoardListSurface
        cases={cases}
        onSelect={onSelect}
        selectedTaskId={selectedTaskId}
      />
    );
  }

  const board = (
    <DndContext
      id="maintenance-status-board"
      onDragEnd={handleDragEnd}
      sensors={sensors}
    >
      <div className="overflow-x-auto pb-1">
        <div className="grid min-h-[calc(100vh-310px)] min-w-[1540px] grid-cols-7 gap-3">
          {BOARD_COLUMNS.map((column) => (
            <BoardColumn
              canDrop={
                Boolean(onStatusChange) &&
                !statusChangePending &&
                cases.some((maintenanceCase) =>
                  canTransitionMaintenanceStatus(
                    maintenanceCase.status,
                    column.status,
                    { actorMode, executionMode: maintenanceCase.executionMode },
                  ),
                )
              }
              actorMode={actorMode}
              canManageState={Boolean(onStatusChange) && !statusChangePending}
              column={
                waitingForReviewLabel && column.status === "ready_for_review"
                  ? { ...column, title: "Waiting for manager check" }
                  : column
              }
              key={column.status}
              onSelect={onSelect}
              selectedTaskId={selectedTaskId}
              tasks={cases.filter(
                (maintenanceCase) => maintenanceCase.status === column.status,
              )}
            />
          ))}
        </div>
      </div>
    </DndContext>
  );

  if (parentOwnsViewSelection) {
    return board;
  }

  return (
    <div className="space-y-2">
      <div
        aria-label="Job display"
        className="flex items-center justify-end gap-1"
        role="group"
      >
        <button
          aria-pressed={presentation === "board"}
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
            presentation === "board"
              ? "border-primary/40 bg-accent text-foreground"
              : "border-border bg-card text-muted-foreground hover:bg-muted",
          )}
          onClick={() => setPresentation("board")}
          type="button"
        >
          <Columns3 size={14} />
          Board
        </button>
        <button
          aria-pressed={presentation === "list"}
          className={cn(
            "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
            presentation === "list"
              ? "border-primary/40 bg-accent text-foreground"
              : "border-border bg-card text-muted-foreground hover:bg-muted",
          )}
          onClick={() => setPresentation("list")}
          type="button"
        >
          <ListChecks size={14} />
          List
        </button>
      </div>
      {presentation === "list" ? (
        <BoardListSurface
          cases={cases}
          onSelect={onSelect}
          selectedTaskId={selectedTaskId}
        />
      ) : board}
    </div>
  );
}

function BoardListSurface({
  cases,
  onSelect,
  selectedTaskId,
}: {
  cases: MaintenanceCase[];
  onSelect: (taskId: string) => void;
  selectedTaskId: string;
}) {
  return (
    <div
      className="overflow-x-auto"
      data-maintenance-surface="board-list"
    >
      <table
        aria-label="Job list"
        className="w-full min-w-[760px] table-fixed border-collapse text-left text-sm"
      >
        <thead className="bg-[var(--table-header-bg)] text-xs uppercase text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-semibold">Job</th>
            <th className="px-3 py-2 font-semibold">Status / Priority</th>
            <th className="px-3 py-2 font-semibold">Property / Unit</th>
            <th className="px-3 py-2 font-semibold">Assignee / Vendor</th>
          </tr>
        </thead>
        <tbody>
          {cases.map((maintenanceCase) => (
            <tr
              aria-selected={selectedTaskId === maintenanceCase.id}
              className={cn(
                "cursor-pointer border-t border-border outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                selectedTaskId === maintenanceCase.id &&
                  "bg-accent shadow-[inset_3px_0_0_var(--primary)]",
              )}
              data-maintenance-record-trigger={maintenanceCase.id}
              key={maintenanceCase.id}
              onClick={(event) => {
                event.currentTarget.focus();
                onSelect(maintenanceCase.id);
              }}
              onKeyDown={(event) => {
                if (event.currentTarget !== event.target) {
                  return;
                }

                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(maintenanceCase.id);
                }
              }}
              tabIndex={0}
            >
              <td className="px-3 py-2 font-medium">
                <Link
                  className="block whitespace-normal [overflow-wrap:anywhere] outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  href={maintenanceCase.hrefs.task}
                  onClick={(event) => event.stopPropagation()}
                  prefetch={false}
                  title={maintenanceCase.title}
                >
                  {maintenanceCase.title}
                </Link>
              </td>
              <td className="px-3 py-2">
                <div className="flex flex-wrap gap-1.5">
                  <Badge tone={maintenanceCase.statusTone}>
                    {maintenanceCase.statusLabel}
                  </Badge>
                  <Badge tone={maintenanceCase.priorityTone}>
                    {maintenanceCase.priorityLabel}
                  </Badge>
                </div>
              </td>
              <td className="px-3 py-2 whitespace-normal [overflow-wrap:anywhere]">
                <p>{maintenanceCase.propertyLabel}</p>
                <p className="text-xs text-muted-foreground">
                  {maintenanceCase.unitLabel}
                </p>
              </td>
              <td className="px-3 py-2 whitespace-normal [overflow-wrap:anywhere]">
                <p>{maintenanceCase.assigneeLabel}</p>
                <p className="text-xs text-muted-foreground">
                  {maintenanceCase.vendorLabel}
                </p>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BoardColumn({
  actorMode,
  canDrop,
  canManageState,
  column,
  onSelect,
  selectedTaskId,
  tasks,
}: {
  actorMode: MaintenanceActor["workflowMode"];
  canDrop: boolean;
  canManageState: boolean;
  column: (typeof BOARD_COLUMNS)[number];
  onSelect: (taskId: string) => void;
  selectedTaskId: string;
  tasks: MaintenanceCase[];
}) {
  const { isOver, setNodeRef } = useDroppable({
    disabled: !canDrop,
    id: column.status,
  });

  return (
    <section
      className={cn(
        "flex min-h-[calc(100vh-310px)] flex-col rounded-md border border-border bg-card transition-colors",
        isOver && "border-primary/40 bg-accent/40",
      )}
      data-status-column={column.status}
      ref={setNodeRef}
    >
      <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2">
        <div>
          <p className="text-sm font-semibold">{column.title}</p>
          {column.detail !== column.title ? <p className="text-xs text-muted-foreground">{column.detail}</p> : null}
        </div>
        <Badge tone={tasks.length > 0 ? "accent" : "neutral"}>
          {tasks.length}
        </Badge>
      </div>
      <div className="flex-1 space-y-2 p-2">
        {tasks.length === 0 ? (
          <p className="px-1 py-4 text-sm text-muted-foreground">No work here.</p>
        ) : (
          tasks.map((maintenanceCase) => (
            <DraggableMaintenanceCard
              canMove={
                canManageState &&
                canTransitionMaintenanceStatus(
                  maintenanceCase.status,
                  maintenanceCase.status === "cancelled" ? "pending" : "cancelled",
                  { actorMode, executionMode: maintenanceCase.executionMode },
                )
              }
              key={maintenanceCase.id}
              maintenanceCase={maintenanceCase}
              onSelect={onSelect}
              selected={selectedTaskId === maintenanceCase.id}
            />
          ))
        )}
      </div>
    </section>
  );
}

function DraggableMaintenanceCard({
  canMove,
  maintenanceCase,
  onSelect,
  selected,
}: {
  canMove: boolean;
  maintenanceCase: MaintenanceCase;
  onSelect: (taskId: string) => void;
  selected: boolean;
}) {
  const { attributes, isDragging, listeners, setNodeRef, transform } =
    useDraggable({
      data: { status: maintenanceCase.status },
      disabled: !canMove,
      id: maintenanceCase.id,
    });
  const style = transform
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
    : undefined;

  return (
    <div
      className={cn("relative", isDragging && "z-20 opacity-70")}
      data-task-card={maintenanceCase.id}
      ref={setNodeRef}
      style={style}
    >
      <MaintenanceCard
        dragAttributes={canMove ? attributes : undefined}
        dragListeners={canMove ? listeners : undefined}
        isDragging={isDragging}
        maintenanceCase={maintenanceCase}
        movable={canMove}
        onSelect={onSelect}
        selected={selected}
      />
    </div>
  );
}

function MaintenanceCard({
  dragAttributes,
  dragListeners,
  isDragging,
  maintenanceCase,
  movable,
  onSelect,
  selected,
}: {
  dragAttributes?: ReturnType<typeof useDraggable>["attributes"];
  dragListeners?: ReturnType<typeof useDraggable>["listeners"];
  isDragging: boolean;
  maintenanceCase: MaintenanceCase;
  movable: boolean;
  onSelect: (taskId: string) => void;
  selected: boolean;
}) {
  return (
    <article
      className={cn(
        "w-full rounded-md border bg-card p-3 text-left text-sm shadow-sm transition-colors hover:bg-muted",
        isDragging && "shadow-lg ring-2 ring-primary",
        selected
          ? "border-accent ring-2 ring-primary"
          : "border-border",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <Link
            className="block whitespace-normal [overflow-wrap:anywhere] font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            href={maintenanceCase.hrefs.task}
            prefetch={false}
            title={maintenanceCase.title}
          >
            {maintenanceCase.title}
          </Link>
          <p className="mt-1 whitespace-normal [overflow-wrap:anywhere] text-xs text-muted-foreground">
            {maintenanceCase.propertyLabel} / {maintenanceCase.unitLabel}
          </p>
        </div>
        {movable ? (
          <button
            aria-label={`Move ${maintenanceCase.title}`}
            className="inline-flex size-7 shrink-0 touch-none items-center justify-center rounded text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
            type="button"
            {...dragAttributes}
            {...dragListeners}
          >
            <GripVertical size={15} />
          </button>
        ) : (
          <GripVertical
            aria-hidden="true"
            className="mt-0.5 shrink-0 text-muted-foreground"
            size={15}
          />
        )}
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere] font-medium text-foreground">
          {maintenanceCase.dueLabel}
        </span>
        <div className="flex gap-1.5">
          <Badge tone={maintenanceCase.statusTone}>
            {maintenanceCase.statusLabel}
          </Badge>
          <Badge tone={maintenanceCase.priorityTone}>
            {maintenanceCase.priorityLabel}
          </Badge>
        </div>
      </div>
      <div className="mt-2 grid gap-1 text-xs text-muted-foreground">
        <span className="min-w-0 [overflow-wrap:anywhere]">Assignee: {maintenanceCase.assigneeLabel}</span>
        <span className="min-w-0 [overflow-wrap:anywhere]">Vendor: {maintenanceCase.vendorLabel}</span>
      </div>
      <button
        aria-label={`Preview ${maintenanceCase.title}`}
        aria-pressed={selected}
        className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-xs font-medium outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        data-maintenance-record-trigger={maintenanceCase.id}
        onClick={() => onSelect(maintenanceCase.id)}
        type="button"
      >
        <Eye size={14} />
        Preview
      </button>
    </article>
  );
}

function isMaintenanceStatus(value: string): value is MaintenanceStatus {
  return (
    value === "pending" ||
    value === "scheduled" ||
    value === "in_progress" ||
    value === "blocked" ||
    value === "ready_for_review" ||
    value === "completed" ||
    value === "cancelled"
  );
}
