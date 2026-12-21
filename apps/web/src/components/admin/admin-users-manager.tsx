"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Users,
  X,
} from "lucide-react";
import { formatMinutesAsHours, type AccountStatus, type UserRole } from "@hiraiya/core";
import { AlertBanner } from "@/components/ui/alert-banner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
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
  DEFAULT_ADMIN_USER_FILTERS,
  canEditAdminUserForm,
  createInitialAdminUserUiState,
  filterAdminUsers,
  submitAdminUserMutation,
  transitionAdminUserCancelDiscard,
  transitionAdminUserConfirmDiscard,
  transitionAdminUserDirectoryRefreshed,
  transitionAdminUserOutcome,
  transitionAdminUserRequestDiscard,
  transitionAdminUserStart,
  validateAdminUserDraft,
  type AdminUserFilterState,
  type AdminUserFormDraft,
  type AdminUserItem,
  type AdminUserMutationMode,
  type AdminUserOperationUiState,
  type EligibleSupervisorOption,
} from "@/lib/admin/users";

export interface AdminUsersManagerProps {
  readonly currentAdminId: string;
  readonly users: readonly AdminUserItem[];
  readonly eligibleSupervisors: readonly EligibleSupervisorOption[];
  readonly availableTeams: readonly string[];
  readonly defaultStartDate: string;
}

function createEmptyDraft(defaultStartDate: string): AdminUserFormDraft {
  return {
    internId: "",
    discordUserId: "",
    fullName: "",
    email: "",
    school: "",
    course: "",
    team: "Takumi",
    role: "INTERN",
    canEditAttendance: false,
    supervisorId: "",
    requiredHours: "486",
    startDate: defaultStartDate,
    status: "ACTIVE",
  };
}

function createDraftFromUser(user: AdminUserItem): AdminUserFormDraft {
  return {
    internId: user.internId,
    discordUserId: user.discordUserId,
    fullName: user.fullName,
    email: user.email ?? "",
    school: user.school,
    course: user.course,
    team: user.team,
    role: user.role,
    canEditAttendance: user.canEditAttendance,
    supervisorId: user.supervisorId ?? "",
    requiredHours: String(Number((user.requiredMinutes / 60).toFixed(2))),
    startDate: user.startDate,
    status: user.status,
  };
}

function roleBadgeVariant(role: UserRole): "info" | "warning" | "slate" {
  if (role === "ADMIN") return "warning";
  if (role === "SUPERVISOR") return "slate";
  return "info";
}

export function AdminUsersManager({
  currentAdminId,
  users,
  eligibleSupervisors,
  availableTeams,
  defaultStartDate,
}: AdminUsersManagerProps) {
  const router = useRouter();
  const inFlightRef = useRef(false);

  const [filters, setFilters] = useState<AdminUserFilterState>(DEFAULT_ADMIN_USER_FILTERS);
  const [uiState, setUiState] = useState<AdminUserOperationUiState>(createInitialAdminUserUiState);

  const [formMode, setFormMode] = useState<AdminUserMutationMode | null>(null);
  const [editingOriginal, setEditingOriginal] = useState<AdminUserItem | null>(null);
  const [draft, setDraft] = useState<AdminUserFormDraft>(() => createEmptyDraft(defaultStartDate));
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [confirmStep, setConfirmStep] = useState(false);

  const filtered = useMemo(() => filterAdminUsers(users, filters), [users, filters]);
  const isLocked = !canEditAdminUserForm(uiState);
  const isSelfEdit = formMode === "edit" && editingOriginal?.internId === currentAdminId;

  const hasActiveFilters =
    filters.query.trim().length > 0 ||
    filters.role !== "ALL" ||
    filters.status !== "ALL" ||
    filters.team !== "ALL" ||
    filters.assignment !== "ALL" ||
    filters.supervisorId !== "ALL";

  function openCreateForm() {
    if (isLocked) return;
    setFormMode("create");
    setEditingOriginal(null);
    setDraft(createEmptyDraft(defaultStartDate));
    setFieldError(null);
    setConfirmStep(false);
    if (uiState.phase !== "idle") setUiState(createInitialAdminUserUiState());
  }

  function openEditForm(user: AdminUserItem) {
    if (isLocked) return;
    setFormMode("edit");
    setEditingOriginal(user);
    setDraft(createDraftFromUser(user));
    setFieldError(null);
    setConfirmStep(false);
    if (uiState.phase !== "idle") setUiState(createInitialAdminUserUiState());
  }

  function handleValidateForConfirm() {
    if (!formMode) return;
    setFieldError(null);

    if (formMode === "create") {
      const idTrimmed = draft.internId.trim();
      if (users.some((u) => u.internId === idTrimmed)) {
        setFieldError(`Internal ID "${idTrimmed}" already exists. Edit the existing account instead.`);
        return;
      }
    }

    const validated = validateAdminUserDraft(draft, formMode, editingOriginal?.discordUserId);
    if (!validated.ok) {
      setFieldError(validated.error);
      return;
    }

    setConfirmStep(true);
  }

  async function handleConfirmSubmit() {
    if (!formMode || inFlightRef.current) return;
    const validated = validateAdminUserDraft(draft, formMode, editingOriginal?.discordUserId);
    if (!validated.ok) {
      setFieldError(validated.error);
      setConfirmStep(false);
      return;
    }

    const payloadWithConcurrency =
      formMode === "edit" && editingOriginal
        ? {
            ...validated.payload,
            ...(editingOriginal.revision
              ? { expectedRevision: editingOriginal.revision }
              : { expectedUpdatedAt: editingOriginal.updatedAt }),
          }
        : validated.payload;

    const attempt = {
      mode: formMode,
      targetInternId: payloadWithConcurrency.internId,
      payload: payloadWithConcurrency,
    };

    inFlightRef.current = true;
    setUiState((prev) => transitionAdminUserStart(prev, attempt));

    try {
      const outcome = await submitAdminUserMutation({
        mode: formMode,
        payload: payloadWithConcurrency,
        idempotencyKey:
          typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
            ? `adm-user-${crypto.randomUUID()}`
            : undefined,
      });
      setUiState(transitionAdminUserOutcome(attempt, outcome));

      if (outcome.kind === "confirmed") {
        setFormMode(null);
        setEditingOriginal(null);
        setConfirmStep(false);
        router.refresh();
      }
    } finally {
      inFlightRef.current = false;
    }
  }

  const privilegeChanged =
    formMode === "edit" &&
    editingOriginal !== null &&
    (draft.role !== editingOriginal.role ||
      draft.canEditAttendance !== editingOriginal.canEditAttendance ||
      draft.status !== editingOriginal.status);

  return (
    <div className="space-y-5">
      {/* Feedback & Uncertain-Outcome Recovery Banners */}
      <div aria-live="polite" className="space-y-3">
        {uiState.phase === "confirmed_success" && (
          <AlertBanner
            variant="success"
            title={uiState.mode === "create" ? "Application account created" : "Account updated"}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>
                Saved <strong>{uiState.fullName}</strong> (
                <span className="font-mono">{uiState.internId}</span> · {uiState.role} ·{" "}
                {uiState.status}). Directory refreshed from authoritative storage.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setUiState(createInitialAdminUserUiState())}
              >
                Dismiss
              </Button>
            </div>
          </AlertBanner>
        )}

        {uiState.phase === "definitive_rejection" && (
          <AlertBanner variant="danger" title="Account change rejected">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p>{uiState.message}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setUiState(createInitialAdminUserUiState())}
              >
                Dismiss
              </Button>
            </div>
          </AlertBanner>
        )}

        {uiState.phase === "uncertain_outcome" && (
          <AlertBanner
            variant="warning"
            title="Account mutation outcome unconfirmed — reconcile before retrying"
          >
            <div className="space-y-3">
              <p>{uiState.message}</p>
              <p className="text-xs text-ink-secondary">
                Target account:{" "}
                <span className="font-mono font-semibold">
                  {uiState.pendingAttempt.targetInternId}
                </span>{" "}
                ({uiState.pendingAttempt.mode}). Because account upserts do not use persistent
                idempotency keys, automatic retry is disabled. Refresh the directory first to verify
                whether the change persisted.
              </p>
              {uiState.directoryRefreshed && (
                <p className="text-xs font-medium text-brand-slate">
                  Directory refreshed from server. Inspect the account row below before acknowledging
                  discard.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    router.refresh();
                    setUiState((prev) => transitionAdminUserDirectoryRefreshed(prev));
                  }}
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Refresh Directory</span>
                </Button>
                {!uiState.discardAcknowledgmentOpen ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setUiState((prev) => transitionAdminUserRequestDiscard(prev))}
                  >
                    Discard Unresolved Notice
                  </Button>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 rounded-md border border-status-warning-border bg-surface-card px-3 py-1.5 text-xs">
                    <span className="font-medium text-ink-primary">
                      Confirm you have verified the refreshed directory?
                    </span>
                    <Button
                      type="button"
                      variant="danger"
                      size="sm"
                      onClick={() => setUiState((prev) => transitionAdminUserConfirmDiscard(prev))}
                    >
                      Confirm Discard
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setUiState((prev) => transitionAdminUserCancelDiscard(prev))}
                    >
                      Keep Open
                    </Button>
                  </div>
                )}
              </div>
            </div>
          </AlertBanner>
        )}
      </div>

      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-ink-secondary">
          Application roles are independent of Discord server roles. Raw Discord User IDs and emails
          are omitted from the general directory and shown only in the edit form.
        </p>
        <Button type="button" variant="primary" size="sm" disabled={isLocked} onClick={openCreateForm}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Create Account</span>
        </Button>
      </div>

      {/* Controlled Create / Edit Account Form */}
      {formMode !== null && (
        <Card className="border-brand-slate/40">
          <CardHeader className="pb-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <CardTitle className="text-base">
                  {formMode === "create"
                    ? "Create Application Account"
                    : `Edit Account · ${editingOriginal?.fullName} (${editingOriginal?.internId})`}
                </CardTitle>
                <CardDescription>
                  {formMode === "create"
                    ? "Registers an application profile in Interns without creating or inviting Discord users."
                    : "Internal ID and original created timestamp are preserved; historical attendance and audit records remain intact."}
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label="Close account form"
                disabled={isLocked}
                onClick={() => {
                  setFormMode(null);
                  setEditingOriginal(null);
                  setConfirmStep(false);
                }}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <FormField
                id="adm-user-id"
                label="Internal Account ID"
                required
                description={
                  formMode === "edit"
                    ? "Immutable after creation."
                    : "Letters, numbers, hyphens, underscores (e.g. INT-2026-01)."
                }
              >
                <Input
                  id="adm-user-id"
                  type="text"
                  value={draft.internId}
                  disabled={formMode === "edit" || confirmStep || isLocked}
                  onChange={(e) => setDraft((d) => ({ ...d, internId: e.target.value }))}
                  placeholder="INT-2026-01"
                />
              </FormField>

              <FormField
                id="adm-user-discord"
                label="Discord User ID (Snowflake String)"
                required
                description="17–20 digit numeric string. Syntax validation does not verify Discord server membership."
              >
                <Input
                  id="adm-user-discord"
                  type="text"
                  inputMode="numeric"
                  value={draft.discordUserId}
                  disabled={confirmStep || isLocked}
                  onChange={(e) => setDraft((d) => ({ ...d, discordUserId: e.target.value }))}
                  placeholder="123456789012345678"
                />
              </FormField>

              <FormField id="adm-user-name" label="Full Name" required>
                <Input
                  id="adm-user-name"
                  type="text"
                  value={draft.fullName}
                  disabled={confirmStep || isLocked}
                  onChange={(e) => setDraft((d) => ({ ...d, fullName: e.target.value }))}
                />
              </FormField>

              <FormField id="adm-user-email" label="Email (Optional)">
                <Input
                  id="adm-user-email"
                  type="email"
                  value={draft.email}
                  disabled={confirmStep || isLocked}
                  onChange={(e) => setDraft((d) => ({ ...d, email: e.target.value }))}
                />
              </FormField>

              <FormField id="adm-user-school" label="School" required>
                <Input
                  id="adm-user-school"
                  type="text"
                  value={draft.school}
                  disabled={confirmStep || isLocked}
                  onChange={(e) => setDraft((d) => ({ ...d, school: e.target.value }))}
                />
              </FormField>

              <FormField id="adm-user-course" label="Course" required>
                <Input
                  id="adm-user-course"
                  type="text"
                  value={draft.course}
                  disabled={confirmStep || isLocked}
                  onChange={(e) => setDraft((d) => ({ ...d, course: e.target.value }))}
                />
              </FormField>

              <FormField id="adm-user-team" label="Team" required>
                <Input
                  id="adm-user-team"
                  type="text"
                  value={draft.team}
                  disabled={confirmStep || isLocked}
                  onChange={(e) => setDraft((d) => ({ ...d, team: e.target.value }))}
                />
              </FormField>

              <FormField
                id="adm-user-role"
                label="Application Role"
                required
                description={
                  isSelfEdit
                    ? "Self-demotion is prohibited to prevent administrator lockout."
                    : "Independent of Discord server roles."
                }
              >
                <Select
                  id="adm-user-role"
                  value={draft.role}
                  disabled={isSelfEdit || confirmStep || isLocked}
                  onChange={(e) => {
                    const nextRole = e.target.value as UserRole;
                    // Never automatically enable canEditAttendance when switching to ADMIN
                    setDraft((d) => ({
                      ...d,
                      role: nextRole,
                      canEditAttendance: nextRole === "INTERN" ? false : d.canEditAttendance,
                    }));
                  }}
                >
                  <option value="INTERN">INTERN</option>
                  <option value="SUPERVISOR">SUPERVISOR</option>
                  <option value="ADMIN">ADMIN</option>
                </Select>
              </FormField>

              <FormField
                id="adm-user-status"
                label="Account Status"
                required
                description={
                  isSelfEdit
                    ? "Self-deactivation is prohibited."
                    : "Deactivation blocks login without deleting historical records."
                }
              >
                <Select
                  id="adm-user-status"
                  value={draft.status}
                  disabled={isSelfEdit || confirmStep || isLocked}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, status: e.target.value as AccountStatus }))
                  }
                >
                  <option value="ACTIVE">ACTIVE</option>
                  <option value="INACTIVE">INACTIVE</option>
                </Select>
              </FormField>

              <FormField
                id="adm-user-supervisor"
                label="Assigned Supervisor"
                description="Populated from active eligible supervisors. Supervisor name is derived server-side."
              >
                <Select
                  id="adm-user-supervisor"
                  value={draft.supervisorId}
                  disabled={confirmStep || isLocked}
                  onChange={(e) => setDraft((d) => ({ ...d, supervisorId: e.target.value }))}
                >
                  <option value="">Unassigned</option>
                  {eligibleSupervisors
                    .filter((s) => s.internId !== draft.internId.trim())
                    .map((s) => (
                      <option key={s.internId} value={s.internId}>
                        {s.fullName} ({s.internId} · {s.role})
                      </option>
                    ))}
                </Select>
              </FormField>

              <FormField
                id="adm-user-hours"
                label="Required Hours (stored as integer minutes)"
                required
                description="Default: 486 h (29,160 min). Changing an intern's required hours recalculates progress server-side."
              >
                <Input
                  id="adm-user-hours"
                  type="number"
                  step="1"
                  min="1"
                  max="1666"
                  value={draft.requiredHours}
                  disabled={confirmStep || isLocked}
                  onChange={(e) => setDraft((d) => ({ ...d, requiredHours: e.target.value }))}
                />
              </FormField>

              <FormField id="adm-user-start" label="Internship Start Date (YYYY-MM-DD)" required>
                <Input
                  id="adm-user-start"
                  type="date"
                  value={draft.startDate}
                  disabled={confirmStep || isLocked}
                  onChange={(e) => setDraft((d) => ({ ...d, startDate: e.target.value }))}
                />
              </FormField>
            </div>

            {/* Explicit Attendance Editing Authority Checkbox */}
            <div className="rounded-md border border-surface-border bg-surface-secondary p-3 text-xs">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  id="adm-user-can-edit"
                  type="checkbox"
                  className="mt-0.5 h-4 w-4 rounded border-surface-border text-brand-slate focus:ring-brand-slate"
                  checked={draft.canEditAttendance}
                  disabled={draft.role === "INTERN" || confirmStep || isLocked}
                  onChange={(e) =>
                    setDraft((d) => ({ ...d, canEditAttendance: e.target.checked }))
                  }
                />
                <span className="space-y-0.5">
                  <span className="block font-semibold text-ink-primary">
                    Grant Attendance Editing Authority (`canEditAttendance`)
                  </span>
                  <span className="block text-ink-secondary">
                    ADMIN status alone does NOT grant attendance editing authority. Even when
                    enabled, attendance adjustments remain restricted to explicitly assigned interns
                    via server-side RBAC.
                  </span>
                </span>
              </label>
            </div>

            {fieldError && (
              <p role="alert" className="text-xs font-medium text-status-danger-text">
                {fieldError}
              </p>
            )}

            {!confirmStep ? (
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isLocked}
                  onClick={() => {
                    setFormMode(null);
                    setEditingOriginal(null);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={isLocked}
                  onClick={handleValidateForConfirm}
                >
                  Review &amp; Confirm
                </Button>
              </div>
            ) : (
              <div className="space-y-3 rounded-lg border border-brand-slate/40 bg-surface-secondary p-3.5 text-xs">
                <div className="flex items-start gap-2">
                  {privilegeChanged ? (
                    <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-status-danger-text" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-brand-slate" aria-hidden="true" />
                  )}
                  <div className="space-y-1">
                    <p className="font-semibold text-ink-primary">
                      Confirm {formMode === "create" ? "Account Creation" : "Account Update"}:{" "}
                      {draft.fullName.trim()} ({draft.internId.trim()})
                    </p>
                    <p className="text-ink-secondary">
                      Role: <strong>{draft.role}</strong> · Status: <strong>{draft.status}</strong>{" "}
                      · Attendance Editing:{" "}
                      <strong>{draft.canEditAttendance ? "Enabled" : "Disabled"}</strong> ·
                      Supervisor: <strong>{draft.supervisorId || "Unassigned"}</strong>
                    </p>
                    {privilegeChanged && (
                      <p className="font-medium text-status-danger-text">
                        Privilege or status change detected: access permissions take effect
                        immediately on the user&apos;s next request.
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap justify-end gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={uiState.phase === "submitting"}
                    onClick={() => setConfirmStep(false)}
                  >
                    Back to Edit
                  </Button>
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={uiState.phase === "submitting"}
                    onClick={() => void handleConfirmSubmit()}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {uiState.phase === "submitting" ? "Saving…" : "Confirm & Save Account"}
                    </span>
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* In-Memory Directory Filter Bar (Zero Google Sheets requests per keystroke) */}
      <Card>
        <CardContent className="space-y-3 py-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <FormField id="adm-filter-q" label="Search Name / ID" className="lg:col-span-2">
              <Input
                id="adm-filter-q"
                type="search"
                value={filters.query}
                onChange={(e) => setFilters((f) => ({ ...f, query: e.target.value }))}
                placeholder="Name, intern ID, team…"
              />
            </FormField>

            <FormField id="adm-filter-role" label="Role">
              <Select
                id="adm-filter-role"
                value={filters.role}
                onChange={(e) =>
                  setFilters((f) => ({ ...f, role: e.target.value as AdminUserFilterState["role"] }))
                }
              >
                <option value="ALL">All Roles</option>
                <option value="INTERN">Intern</option>
                <option value="SUPERVISOR">Supervisor</option>
                <option value="ADMIN">Admin</option>
              </Select>
            </FormField>

            <FormField id="adm-filter-status" label="Status">
              <Select
                id="adm-filter-status"
                value={filters.status}
                onChange={(e) =>
                  setFilters((f) => ({
                    ...f,
                    status: e.target.value as AdminUserFilterState["status"],
                  }))
                }
              >
                <option value="ALL">All Statuses</option>
                <option value="ACTIVE">Active</option>
                <option value="INACTIVE">Inactive</option>
              </Select>
            </FormField>

            <FormField id="adm-filter-team" label="Team">
              <Select
                id="adm-filter-team"
                value={filters.team}
                onChange={(e) => setFilters((f) => ({ ...f, team: e.target.value }))}
              >
                <option value="ALL">All Teams</option>
                {availableTeams.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </Select>
            </FormField>

            <FormField id="adm-filter-assign" label="Intern Assignment">
              <Select
                id="adm-filter-assign"
                value={filters.assignment}
                onChange={(e) =>
                  setFilters((f) => ({
                    ...f,
                    assignment: e.target.value as AdminUserFilterState["assignment"],
                  }))
                }
              >
                <option value="ALL">All Accounts</option>
                <option value="ASSIGNED">Assigned Interns</option>
                <option value="UNASSIGNED">Unassigned Interns</option>
              </Select>
            </FormField>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-secondary">
            <span>
              Showing <strong className="text-ink-primary">{filtered.length}</strong> of{" "}
              <strong className="text-ink-primary">{users.length}</strong> account(s)
            </span>
            {hasActiveFilters && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setFilters(DEFAULT_ADMIN_USER_FILTERS)}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Reset Filters</span>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Responsive User Directory Table (No raw Discord IDs or emails in general table) */}
      {filtered.length === 0 ? (
        <EmptyState
          icon={<Users className="h-5 w-5" aria-hidden="true" />}
          title={users.length === 0 ? "No accounts registered" : "No matching accounts"}
          description={
            users.length === 0
              ? "Use Create Account above to register the first application profile."
              : "Adjust or reset your directory filters to view other accounts."
          }
        />
      ) : (
        <TableContainer aria-label="Registered application user directory">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Account</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Team</TableHead>
                <TableHead>Supervisor</TableHead>
                <TableHead>Req. Hours / Start</TableHead>
                <TableHead>Edit Auth</TableHead>
                <TableHead>Updated</TableHead>
                <TableHead className="text-right">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((u) => (
                <TableRow key={u.internId}>
                  <TableCell>
                    <div className="font-medium text-ink-primary">
                      {u.fullName}
                      {u.internId === currentAdminId && (
                        <span className="ml-1.5 text-[10px] font-semibold uppercase text-brand-orange">
                          (You)
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[11px] text-ink-muted">{u.internId}</div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={roleBadgeVariant(u.role)}>{u.role}</Badge>
                  </TableCell>
                  <TableCell>
                    <Badge variant={u.status === "ACTIVE" ? "success" : "neutral"}>
                      {u.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs text-ink-secondary">{u.team}</TableCell>
                  <TableCell className="text-xs text-ink-secondary">
                    {u.supervisorName || (u.role === "INTERN" ? "Unassigned" : "—")}
                  </TableCell>
                  <TableCell className="text-xs tabular-nums text-ink-secondary">
                    {u.role === "INTERN" ? (
                      <>
                        <div>{formatMinutesAsHours(u.requiredMinutes)} h</div>
                        <div className="text-[11px] text-ink-muted">{u.startDate}</div>
                      </>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell>
                    <Badge variant={u.canEditAttendance ? "warning" : "neutral"}>
                      {u.canEditAttendance ? "Enabled" : "No"}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-[11px] tabular-nums text-ink-muted whitespace-nowrap">
                    {u.updatedAtManila}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isLocked}
                      onClick={() => openEditForm(u)}
                    >
                      <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Edit</span>
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </div>
  );
}
