"use client";

import { useMemo, useState } from "react";
import { ChevronDown, FileSearch, RotateCcw, ShieldCheck } from "lucide-react";
import type { AuditActionType } from "@hiraiya/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  DEFAULT_SUPERVISOR_AUDIT_FILTERS,
  filterSupervisorAuditLogs,
  type SupervisorAuditFilterState,
  type SupervisorAuditInternOption,
  type SupervisorAuditItem,
} from "@/lib/dashboard/supervisor-audit-filter";

export interface SupervisorAuditViewerProps {
  readonly logs: readonly SupervisorAuditItem[];
  readonly assignedInterns: readonly SupervisorAuditInternOption[];
  readonly availableMonths: readonly string[];
}

const ACTION_OPTIONS: ReadonlyArray<{ value: "ALL" | AuditActionType; label: string }> = [
  { value: "ALL", label: "All Adjustment Actions" },
  { value: "ADD_SESSION", label: "Add Missing Session" },
  { value: "EDIT_SESSION", label: "Edit Attendance Session" },
  { value: "RESOLVE_FLAGGED", label: "Resolve Flagged Session" },
  { value: "APPROVE_NON_WORKING_DAY", label: "Approve Non-Working Day" },
  { value: "REJECT_NON_WORKING_DAY", label: "Reject Non-Working Day" },
  { value: "VOID_SESSION", label: "Void Attendance Session" },
];

function badgeVariantForAction(
  actionType: AuditActionType,
): "info" | "success" | "warning" | "danger" | "neutral" {
  switch (actionType) {
    case "ADD_SESSION":
    case "APPROVE_NON_WORKING_DAY":
      return "success";
    case "RESOLVE_FLAGGED":
    case "EDIT_SESSION":
      return "info";
    case "REJECT_NON_WORKING_DAY":
      return "warning";
    case "VOID_SESSION":
      return "danger";
  }
}

export function SupervisorAuditViewer({
  logs,
  assignedInterns,
  availableMonths,
}: SupervisorAuditViewerProps) {
  const [filters, setFilters] = useState<SupervisorAuditFilterState>(
    DEFAULT_SUPERVISOR_AUDIT_FILTERS,
  );

  const filtered = useMemo(() => filterSupervisorAuditLogs(logs, filters), [logs, filters]);

  const hasActiveFilters =
    filters.internId !== "ALL" ||
    filters.actionType !== "ALL" ||
    filters.month !== "ALL" ||
    filters.query.trim().length > 0;

  return (
    <div className="space-y-4">
      {/* In-Memory Read-Only Filter Bar (Zero Google Sheets requests while filtering) */}
      <Card>
        <CardContent className="space-y-3 py-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <FormField label="Assigned Intern" id="audit-filter-intern">
              <Select
                id="audit-filter-intern"
                value={filters.internId}
                onChange={(e) => setFilters((f) => ({ ...f, internId: e.target.value }))}
              >
                <option value="ALL">All Scoped Interns ({assignedInterns.length})</option>
                {assignedInterns.map((intern) => (
                  <option key={intern.internId} value={intern.internId}>
                    {intern.fullName} ({intern.internId})
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField label="Adjustment Action" id="audit-filter-action">
              <Select
                id="audit-filter-action"
                value={filters.actionType}
                onChange={(e) =>
                  setFilters((f) => ({
                    ...f,
                    actionType: e.target.value as SupervisorAuditFilterState["actionType"],
                  }))
                }
              >
                {ACTION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField label="Month (Asia/Manila)" id="audit-filter-month">
              <Select
                id="audit-filter-month"
                value={filters.month}
                onChange={(e) => setFilters((f) => ({ ...f, month: e.target.value }))}
              >
                <option value="ALL">All Months</option>
                {availableMonths.map((month) => (
                  <option key={month} value={month}>
                    {month}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField label="Search Logs" id="audit-filter-search">
              <Input
                id="audit-filter-search"
                type="search"
                value={filters.query}
                onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
                placeholder="Reason, session ID, actor…"
              />
            </FormField>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
            <span>
              Showing <strong className="text-ink-primary">{filtered.length}</strong> of{" "}
              <strong className="text-ink-primary">{logs.length}</strong> immutable audit record
              {logs.length === 1 ? "" : "s"}
            </span>
            {hasActiveFilters && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setFilters(DEFAULT_SUPERVISOR_AUDIT_FILTERS)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset Filters</span>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Audit Entries List */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<FileSearch className="h-5 w-5" aria-hidden="true" />}
          title={logs.length === 0 ? "No adjustment audit logs recorded yet" : "No matching audit records"}
          description={
            logs.length === 0
              ? "Approved correction requests and manual supervisor attendance adjustments will appear here permanently."
              : "Adjust or reset your filters to inspect other adjustment audit entries."
          }
        />
      ) : (
        <div className="space-y-3">
          {filtered.map((item) => (
            <Card key={item.auditId}>
              <CardHeader className="pb-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <CardTitle className="text-sm">
                      {item.internName}{" "}
                      <span className="font-mono text-xs font-normal text-ink-muted">
                        ({item.internId})
                      </span>
                    </CardTitle>
                    <CardDescription className="tabular-nums">
                      {item.createdAtManila} (Asia/Manila) · Session:{" "}
                      <span className="font-mono">{item.targetSessionId}</span> · Audit:{" "}
                      <span className="font-mono">{item.auditId}</span>
                    </CardDescription>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={badgeVariantForAction(item.actionType)}>
                      {item.actionLabel}
                    </Badge>
                    {item.relatedRequestId && (
                      <Badge variant="cream">Correction: {item.relatedRequestId}</Badge>
                    )}
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-3 text-xs text-ink-secondary">
                <p className="break-words">
                  <strong className="text-ink-primary">Mandatory Reason:</strong> {item.reason}
                </p>
                <p>
                  <strong className="text-ink-primary">Authorized Actor:</strong> {item.actorName} (
                  <span className="font-mono">{item.actorUserId}</span> · {item.actorRole})
                </p>

                {/* Readable Expandable Before-and-After Comparison (never raw JSON primary UI) */}
                <details className="group rounded-md border border-surface-border bg-surface-secondary">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 font-semibold text-ink-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-slate">
                    <span className="inline-flex items-center gap-1.5">
                      <ShieldCheck className="h-3.5 w-3.5 text-brand-slate" aria-hidden="true" />
                      <span>Before &amp; After Attendance Snapshot</span>
                    </span>
                    <ChevronDown
                      className="h-4 w-4 transition-transform group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </summary>
                  <div className="border-t border-surface-divider px-3 py-2.5">
                    <div className="grid gap-2 sm:grid-cols-3 font-semibold text-[11px] uppercase tracking-wide text-ink-muted pb-1.5 border-b border-surface-divider">
                      <span>Field</span>
                      <span>Original (Before)</span>
                      <span>Updated (After)</span>
                    </div>
                    <div className="divide-y divide-surface-divider">
                      {item.diffFields.map((diff) => (
                        <div
                          key={`${item.auditId}-${diff.field}`}
                          className={`grid gap-2 py-1.5 sm:grid-cols-3 ${
                            diff.changed ? "bg-surface-card/70 font-medium text-ink-primary" : ""
                          }`}
                        >
                          <span className="text-ink-secondary">{diff.field}</span>
                          <span className="break-words tabular-nums">{diff.beforeValue}</span>
                          <span className="break-words tabular-nums">
                            {diff.afterValue}
                            {diff.changed && (
                              <span className="ml-1.5 text-[10px] font-semibold uppercase text-brand-orange">
                                Changed
                              </span>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </details>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
