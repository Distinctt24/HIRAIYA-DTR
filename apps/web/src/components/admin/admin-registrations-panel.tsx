"use client";

import { useState } from "react";
import type { RegistrationRequest } from "@hiraiya/core";
import { Button } from "@/components/ui/button";

export interface AdminRegistrationsPanelProps {
  readonly initialRequests: readonly RegistrationRequest[];
  readonly eligibleSupervisors: ReadonlyArray<{ readonly internId: string; readonly fullName: string }>;
  readonly defaultStartDate: string;
}

/**
 * Administrator & ONBOARDING_REVIEW web panel for reviewing Discord-submitted
 * registration requests and activating approved interns only after all
 * mandatory profile fields are completed.
 */
export function AdminRegistrationsPanel({
  initialRequests,
  eligibleSupervisors,
  defaultStartDate,
}: AdminRegistrationsPanelProps) {
  const [requests, setRequests] = useState<RegistrationRequest[]>([...initialRequests]);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: "ok" | "err"; text: string } | null>(null);

  const [internId, setInternId] = useState("");
  const [fullName, setFullName] = useState("");
  const [school, setSchool] = useState("");
  const [course, setCourse] = useState("");
  const [team, setTeam] = useState("Takumi");
  const [supervisorId, setSupervisorId] = useState(eligibleSupervisors[0]?.internId ?? "");
  const [requiredMinutes, setRequiredMinutes] = useState("29160");
  const [startDate, setStartDate] = useState(defaultStartDate);

  async function refreshRequests() {
    const res = await fetch("/api/admin/registrations", { credentials: "same-origin" });
    if (res.ok) {
      const json = (await res.json()) as { ok?: boolean; data?: { requests?: RegistrationRequest[] } };
      if (json.ok && Array.isArray(json.data?.requests)) {
        setRequests(json.data.requests);
      }
    }
  }

  async function handleReview(requestId: string, decision: "APPROVED" | "DENIED") {
    setBusyId(requestId);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/registrations", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "REVIEW",
          requestId,
          decision,
          reviewNotes: `Reviewed via Admin Portal (${decision})`,
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: { message?: string } };
      if (!res.ok || !json.ok) {
        setFeedback({ kind: "err", text: json.error?.message ?? "Failed to record decision." });
      } else {
        setFeedback({ kind: "ok", text: `Request ${requestId} marked ${decision}.` });
        await refreshRequests();
      }
    } catch {
      setFeedback({ kind: "err", text: "Network error while submitting registration decision." });
    } finally {
      setBusyId(null);
    }
  }

  async function handleActivate(requestId: string) {
    setBusyId(requestId);
    setFeedback(null);
    try {
      const res = await fetch("/api/admin/registrations", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "ACTIVATE",
          requestId,
          profile: {
            internId: internId.trim(),
            fullName: fullName.trim(),
            school: school.trim(),
            course: course.trim(),
            team: team.trim(),
            supervisorId: supervisorId.trim(),
            requiredMinutes: Number(requiredMinutes) || 29160,
            startDate: startDate.trim(),
          },
        }),
      });
      const json = (await res.json()) as { ok?: boolean; error?: { message?: string } };
      if (!res.ok || !json.ok) {
        setFeedback({
          kind: "err",
          text: json.error?.message ?? "Activation failed. Verify all required profile fields.",
        });
      } else {
        setFeedback({ kind: "ok", text: `Activated intern ${internId.trim()} from ${requestId}.` });
        setActivatingId(null);
        await refreshRequests();
      }
    } catch {
      setFeedback({ kind: "err", text: "Network error while activating intern profile." });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section
      aria-label="Discord Intern Registration Requests"
      className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-[#354d5c]">
            Pending &amp; Reviewed Discord Registration Requests
          </h2>
          <p className="text-xs text-slate-500">
            Review eligible guild sign-ins from <code>#intern-approval-requests</code> or web.
            Approved requests require complete verified profile fields before activation.
          </p>
        </div>
        <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
          {requests.length} total
        </span>
      </div>

      {feedback && (
        <div
          role="status"
          className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
            feedback.kind === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {requests.length === 0 ? (
        <p className="mt-4 text-xs text-slate-500">
          No Discord registration requests recorded yet.
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2">Request ID</th>
                <th className="px-3 py-2">Server Nickname</th>
                <th className="px-3 py-2">Discord ID</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Notification</th>
                <th className="px-3 py-2">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {requests.map((r) => (
                <tr key={r.requestId}>
                  <td className="px-3 py-2 font-mono">{r.requestId}</td>
                  <td className="px-3 py-2 font-medium text-slate-800">
                    {r.guildNickname || r.discordUsername}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-600">{r.discordUserId}</td>
                  <td className="px-3 py-2 font-semibold">{r.status}</td>
                  <td className="px-3 py-2 text-slate-600">{r.notificationState}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1.5">
                      {r.status === "PENDING" && (
                        <>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={busyId === r.requestId}
                            onClick={() => void handleReview(r.requestId, "APPROVED")}
                          >
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busyId === r.requestId}
                            onClick={() => void handleReview(r.requestId, "DENIED")}
                          >
                            Deny
                          </Button>
                        </>
                      )}
                      {r.status === "APPROVED" && !r.proposedFullName && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === r.requestId}
                          onClick={() => setActivatingId(r.requestId)}
                        >
                          Complete Profile &amp; Activate
                        </Button>
                      )}
                      {r.status === "APPROVED" && r.proposedFullName && (
                        <span className="text-emerald-700 font-medium">
                          Activated ({r.proposedFullName})
                        </span>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {activatingId && (
        <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4">
          <h3 className="text-xs font-bold uppercase tracking-wide text-[#354d5c]">
            Complete Verified Profile to Activate ({activatingId})
          </h3>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              placeholder="Intern ID (e.g. INT-021)"
              value={internId}
              onChange={(e) => setInternId(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              placeholder="Verified Legal Full Name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              placeholder="School / University"
              value={school}
              onChange={(e) => setSchool(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              placeholder="Course / Program"
              value={course}
              onChange={(e) => setCourse(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              placeholder="Team (e.g. Takumi)"
              value={team}
              onChange={(e) => setTeam(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <select
              value={supervisorId}
              onChange={(e) => setSupervisorId(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              {eligibleSupervisors.map((s) => (
                <option key={s.internId} value={s.internId}>
                  {s.fullName} ({s.internId})
                </option>
              ))}
            </select>
            <input
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <input
              type="number"
              placeholder="Required Minutes (29160 = 486h)"
              value={requiredMinutes}
              onChange={(e) => setRequiredMinutes(e.target.value)}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
          </div>
          <div className="mt-3 flex gap-2">
            <Button
              size="sm"
              variant="primary"
              disabled={busyId === activatingId}
              onClick={() => void handleActivate(activatingId)}
            >
              Confirm Activation
            </Button>
            <Button size="sm" variant="outline" onClick={() => setActivatingId(null)}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
