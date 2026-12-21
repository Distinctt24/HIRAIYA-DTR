"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, RotateCcw, Search, Users } from "lucide-react";
import { formatMinutesAsHours, type AccountStatus } from "@hiraiya/core";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { ProgressBar } from "@/components/ui/progress-bar";
import { Select } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  DEFAULT_SUPERVISOR_DIRECTORY_FILTERS,
  filterSupervisorDirectory,
  type SupervisorAttendanceState,
  type SupervisorAttentionFilter,
  type SupervisorDirectoryFilters,
  type SupervisorDirectoryItem,
} from "@/lib/dashboard/supervisor-directory-filter";

export interface AssignedInternDirectoryProps {
  interns: readonly SupervisorDirectoryItem[];
  availableTeams: readonly string[];
}

function AttendanceStateBadge({ state }: { state: SupervisorAttendanceState }) {
  switch (state) {
    case "TIMED_IN":
      return <Badge variant="success">Timed In</Badge>;
    case "FLAGGED":
      return <Badge variant="danger">Missing Time Out</Badge>;
    case "PENDING_APPROVAL":
      return <Badge variant="warning">Pending Approval</Badge>;
    case "NO_ACTIVE_SESSION":
      return <Badge variant="neutral">Not Timed In</Badge>;
  }
}

export function AssignedInternDirectory({
  interns,
  availableTeams,
}: AssignedInternDirectoryProps) {
  const [filters, setFilters] = React.useState<SupervisorDirectoryFilters>(
    DEFAULT_SUPERVISOR_DIRECTORY_FILTERS,
  );

  const filtered = React.useMemo(
    () => filterSupervisorDirectory(interns, filters),
    [interns, filters],
  );

  const hasActiveFilters =
    filters.search.trim().length > 0 ||
    filters.team !== "ALL" ||
    filters.accountStatus !== "ALL" ||
    filters.attention !== "ALL";

  const resetFilters = () => setFilters(DEFAULT_SUPERVISOR_DIRECTORY_FILTERS);

  if (interns.length === 0) {
    return (
      <EmptyState
        icon={<Users className="h-5 w-5" aria-hidden="true" />}
        title="No interns currently assigned"
        description="You do not have any interns assigned to your supervisor account yet. When an administrator assigns interns to you, their attendance progress will appear here."
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Search & Filter Controls */}
      <div className="rounded-lg border border-surface-border bg-surface-card p-4 shadow-xs">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1">
            <label
              htmlFor="sup-filter-search"
              className="block text-xs font-semibold text-ink-secondary"
            >
              Search Assigned Interns
            </label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted"
                aria-hidden="true"
              />
              <Input
                id="sup-filter-search"
                type="search"
                value={filters.search}
                onChange={(e) => setFilters((prev) => ({ ...prev, search: e.target.value }))}
                placeholder="Name, team, or school..."
                className="pl-8"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="sup-filter-team"
              className="block text-xs font-semibold text-ink-secondary"
            >
              Team
            </label>
            <Select
              id="sup-filter-team"
              value={filters.team}
              onChange={(e) => setFilters((prev) => ({ ...prev, team: e.target.value }))}
            >
              <option value="ALL">All Assigned Teams</option>
              {availableTeams.map((team) => (
                <option key={team} value={team}>
                  {team}
                </option>
              ))}
            </Select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="sup-filter-status"
              className="block text-xs font-semibold text-ink-secondary"
            >
              Account Status
            </label>
            <Select
              id="sup-filter-status"
              value={filters.accountStatus}
              onChange={(e) =>
                setFilters((prev) => ({
                  ...prev,
                  accountStatus: e.target.value as "ALL" | AccountStatus,
                }))
              }
            >
              <option value="ALL">All Account Statuses</option>
              <option value="ACTIVE">Active Accounts</option>
              <option value="INACTIVE">Inactive Accounts</option>
            </Select>
          </div>

          <div className="space-y-1">
            <label
              htmlFor="sup-filter-attention"
              className="block text-xs font-semibold text-ink-secondary"
            >
              Attendance &amp; Attention
            </label>
            <Select
              id="sup-filter-attention"
              value={filters.attention}
              onChange={(e) =>
                setFilters((prev) => ({
                  ...prev,
                  attention: e.target.value as SupervisorAttentionFilter,
                }))
              }
            >
              <option value="ALL">All Attendance States</option>
              <option value="NEEDS_ATTENTION">Needs Attention (Flagged / Pending)</option>
              <option value="TIMED_IN">Currently Timed In</option>
              <option value="FLAGGED">Missing Time Out (Flagged)</option>
              <option value="PENDING_NON_WORKING">Pending Non-Working Day</option>
              <option value="PENDING_CORRECTIONS">Pending Correction Requests</option>
              <option value="COMPLETED_REQ">Requirement Completed (100%)</option>
            </Select>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-surface-divider pt-3 text-xs text-ink-secondary">
          <p className="tabular-nums">
            Showing <strong className="text-ink-primary">{filtered.length}</strong> of{" "}
            <strong className="text-ink-primary">{interns.length}</strong> assigned intern
            {interns.length === 1 ? "" : "s"}
          </p>
          {hasActiveFilters && (
            <Button type="button" variant="outline" size="sm" onClick={resetFilters}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset Filters</span>
            </Button>
          )}
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Search className="h-5 w-5" aria-hidden="true" />}
          title="No assigned interns match your filters"
          description="Try clearing or adjusting your search query, team, account status, or attention filter."
          action={
            <Button type="button" variant="outline" size="sm" onClick={resetFilters}>
              Reset Filters
            </Button>
          }
        />
      ) : (
        <>
          {/* Desktop / Tablet Responsive Table */}
          <div className="hidden md:block">
            <TableContainer aria-label="Assigned interns directory">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Intern</TableHead>
                    <TableHead>Account</TableHead>
                    <TableHead>Attendance</TableHead>
                    <TableHead>Credited / Required</TableHead>
                    <TableHead>Remaining</TableHead>
                    <TableHead>Completion</TableHead>
                    <TableHead>Attention Indicators</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((intern) => (
                    <TableRow key={intern.internId}>
                      <TableCell>
                        <div className="space-y-0.5">
                          <p className="font-semibold text-ink-primary">{intern.fullName}</p>
                          <p className="text-xs text-ink-muted">
                            Team {intern.team} · {intern.school}
                          </p>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={intern.accountStatus === "ACTIVE" ? "info" : "neutral"}>
                          {intern.accountStatus === "ACTIVE" ? "Active" : "Inactive"}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <AttendanceStateBadge state={intern.attendanceState} />
                      </TableCell>
                      <TableCell className="tabular-nums font-medium">
                        {formatMinutesAsHours(intern.creditedMinutes)} h /{" "}
                        {formatMinutesAsHours(intern.requiredMinutes)} h
                      </TableCell>
                      <TableCell className="tabular-nums text-ink-secondary">
                        {formatMinutesAsHours(intern.remainingMinutes)} h
                      </TableCell>
                      <TableCell className="min-w-[140px]">
                        <div className="space-y-1">
                          <span className="text-xs font-semibold tabular-nums text-ink-primary">
                            {intern.completionPercent.toFixed(1)}%
                          </span>
                          <ProgressBar
                            percent={intern.completionPercent}
                            label={`${intern.fullName} internship completion`}
                          />
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {intern.flaggedSessionsCount > 0 && (
                            <Badge variant="danger">
                              {intern.flaggedSessionsCount} Flagged
                            </Badge>
                          )}
                          {intern.pendingNonWorkingSessionsCount > 0 && (
                            <Badge variant="warning">
                              {intern.pendingNonWorkingSessionsCount} Non-Working
                            </Badge>
                          )}
                          {intern.pendingCorrectionRequestsCount > 0 && (
                            <Badge variant="warning">
                              {intern.pendingCorrectionRequestsCount} Pending Corr.
                            </Badge>
                          )}
                          {intern.flaggedSessionsCount === 0 &&
                            intern.pendingNonWorkingSessionsCount === 0 &&
                            intern.pendingCorrectionRequestsCount === 0 && (
                              <span className="text-xs text-ink-muted">None</span>
                            )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/supervisor/interns/${intern.internId}`}>
                            <span>View Details</span>
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </div>

          {/* Mobile Card Layout (< 768px) */}
          <div className="space-y-3 md:hidden">
            {filtered.map((intern) => (
              <div
                key={intern.internId}
                className="rounded-lg border border-surface-border bg-surface-card p-4 shadow-xs space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-ink-primary">{intern.fullName}</p>
                    <p className="text-xs text-ink-muted">
                      Team {intern.team} · {intern.school}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant={intern.accountStatus === "ACTIVE" ? "info" : "neutral"}>
                      {intern.accountStatus === "ACTIVE" ? "Active" : "Inactive"}
                    </Badge>
                    <AttendanceStateBadge state={intern.attendanceState} />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-ink-secondary">Progress</span>
                    <span className="font-semibold tabular-nums text-ink-primary">
                      {intern.completionPercent.toFixed(1)}% (
                      {formatMinutesAsHours(intern.creditedMinutes)} /{" "}
                      {formatMinutesAsHours(intern.requiredMinutes)} h)
                    </span>
                  </div>
                  <ProgressBar
                    percent={intern.completionPercent}
                    label={`${intern.fullName} internship completion`}
                  />
                  <p className="text-xs text-ink-muted tabular-nums">
                    Remaining: {formatMinutesAsHours(intern.remainingMinutes)} h
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-surface-divider pt-2.5">
                  <div className="flex flex-wrap gap-1">
                    {intern.flaggedSessionsCount > 0 && (
                      <Badge variant="danger">{intern.flaggedSessionsCount} Flagged</Badge>
                    )}
                    {intern.pendingNonWorkingSessionsCount > 0 && (
                      <Badge variant="warning">
                        {intern.pendingNonWorkingSessionsCount} Non-Working
                      </Badge>
                    )}
                    {intern.pendingCorrectionRequestsCount > 0 && (
                      <Badge variant="warning">
                        {intern.pendingCorrectionRequestsCount} Pending Corr.
                      </Badge>
                    )}
                  </div>
                  <Button asChild variant="outline" size="sm">
                    <Link href={`/supervisor/interns/${intern.internId}`}>
                      <span>View Details</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
