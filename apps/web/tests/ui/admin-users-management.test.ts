import { afterEach, describe, expect, it } from "vitest";
import {
  GET as getAdminUsers,
  PATCH as patchAdminUsers,
  POST as postAdminUsers,
} from "@/app/api/admin/users/route";
import { GET as getDtr } from "@/app/api/dtr/[internId]/route";
import { setAppRuntimeForTests } from "@/lib/auth";
import {
  ADMIN_USERS_CSRF_HEADER_NAME,
  ADMIN_USERS_CSRF_HEADER_VALUE,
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
} from "@/lib/admin/users";
import { loadAdminUsersPageData } from "@/lib/dashboard/admin-users";
import { setupTestHarness } from "../helpers/test-runtime";

afterEach(() => {
  setAppRuntimeForTests(null);
});

describe("Phase 8D.2 — Functional User, Role & Supervisor Assignment Management (Offline)", () => {
  it("enforces strict ADMIN authorization, CSRF, schema validation, Discord uniqueness, and exact snowflake string preservation", async () => {
    const h = await setupTestHarness();
    const internCookie = await h.mintSessionCookie("INT-001", "D-INT-1");
    const sup1Cookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");
    const adminCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");

    const newUserBody = {
      internId: "INT-NEW-01",
      discordUserId: "756754928676110999", // 18-digit snowflake exceeding JS safe int precision if corrupted
      fullName: "New Test Intern",
      email: "new.intern@example.invalid",
      school: "State University",
      course: "BS Computer Science",
      team: "Takumi",
      role: "INTERN",
      canEditAttendance: false,
      supervisorId: "SUP-001",
      requiredMinutes: 29160,
      startDate: "2026-12-21",
      status: "ACTIVE",
    };

    // 1. Unauthenticated -> 401
    expect((await getAdminUsers(new Request("http://localhost:3000/api/admin/users"))).status).toBe(401);
    expect(
      (
        await postAdminUsers(
          new Request("http://localhost:3000/api/admin/users", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: "http://localhost:3000",
              [ADMIN_USERS_CSRF_HEADER_NAME]: ADMIN_USERS_CSRF_HEADER_VALUE,
            },
            body: JSON.stringify(newUserBody),
          }),
        )
      ).status,
    ).toBe(401);

    // 2. INTERN & SUPERVISOR -> 403
    for (const cookie of [internCookie, sup1Cookie]) {
      expect(
        (
          await getAdminUsers(
            new Request("http://localhost:3000/api/admin/users", { headers: { cookie } }),
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await postAdminUsers(
            new Request("http://localhost:3000/api/admin/users", {
              method: "POST",
              headers: h.browserHeaders(cookie),
              body: JSON.stringify(newUserBody),
            }),
          )
        ).status,
      ).toBe(403);
    }

    // 3. Missing CSRF -> 403; unexpected schema field -> 400
    expect(
      (
        await postAdminUsers(
          new Request("http://localhost:3000/api/admin/users", {
            method: "POST",
            headers: { "content-type": "application/json", cookie: adminCookie, origin: "http://localhost:3000" },
            body: JSON.stringify(newUserBody),
          }),
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await postAdminUsers(
          new Request("http://localhost:3000/api/admin/users", {
            method: "POST",
            headers: h.browserHeaders(adminCookie),
            body: JSON.stringify({ ...newUserBody, forgedField: true }),
          }),
        )
      ).status,
    ).toBe(400);

    // 4. Valid creation -> 201, exact snowflake string preserved, authoritative supervisorName derived
    const createdRes = await postAdminUsers(
      new Request("http://localhost:3000/api/admin/users", {
        method: "POST",
        headers: h.browserHeaders(adminCookie),
        body: JSON.stringify({ ...newUserBody, supervisorName: "Spoofed Browser Name" }),
      }),
    );
    expect(createdRes.status).toBe(201);
    const sup1 = (await h.runtime.users.findByInternId("SUP-001"))!;
    const createdUser = (await h.runtime.users.findByInternId("INT-NEW-01"))!;
    expect(createdUser.discordUserId).toBe("756754928676110999");
    expect(createdUser.supervisorName).toBe(sup1.fullName); // derived server-side!

    // 5. Duplicate Discord User ID mapped to a different internId -> 409 CONFLICT
    const dupDiscordRes = await postAdminUsers(
      new Request("http://localhost:3000/api/admin/users", {
        method: "POST",
        headers: h.browserHeaders(adminCookie),
        body: JSON.stringify({ ...newUserBody, internId: "INT-NEW-02" }),
      }),
    );
    expect(dupDiscordRes.status).toBe(409);

    // 6. PATCH on nonexistent internId -> 404 NOT_FOUND
    const patchMissingRes = await patchAdminUsers(
      new Request("http://localhost:3000/api/admin/users", {
        method: "PATCH",
        headers: h.browserHeaders(adminCookie),
        body: JSON.stringify({ ...newUserBody, internId: "INT-DOES-NOT-EXIST", discordUserId: "999999999999999991" }),
      }),
    );
    expect(patchMissingRes.status).toBe(404);

    // 7. Loader RBAC + in-memory filtering
    const adminProfile = (await h.runtime.users.findByInternId("ADM-001"))!;
    expect((await loadAdminUsersPageData({ ...adminProfile, status: "INACTIVE" })).ok).toBe(false);
    const loaded = await loadAdminUsersPageData(adminProfile);
    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(
        filterAdminUsers(loaded.data.users, { ...DEFAULT_ADMIN_USER_FILTERS, query: "INT-NEW-01" }),
      ).toHaveLength(1);
    }
  });

  it("enforces admin continuity (self-demotion/deactivation, last active admin), supervisor assignment integrity, requiredMinutes recalc, and formula safety", async () => {
    const h = await setupTestHarness();
    const adminCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");
    const sup1Cookie = await h.mintSessionCookie("SUP-001", "D-SUP-1");
    const adm1 = (await h.runtime.users.findByInternId("ADM-001"))!;
    const admSup = (await h.runtime.users.findByInternId("ADM-SUP"))!;
    const sup1 = (await h.runtime.users.findByInternId("SUP-001"))!;
    const sup2 = (await h.runtime.users.findByInternId("SUP-002"))!;
    const int1 = (await h.runtime.users.findByInternId("INT-001"))!;

    const toUpsertBody = (
      p: typeof adm1,
      overrides: Record<string, unknown> = {},
    ) => {
      const { createdAt: _c, updatedAt, ...rest } = p;
      void _c;
      return { ...rest, expectedUpdatedAt: updatedAt, ...overrides };
    };

    const callPatch = (body: unknown) =>
      patchAdminUsers(
        new Request("http://localhost:3000/api/admin/users", {
          method: "PATCH",
          headers: h.browserHeaders(adminCookie),
          body: JSON.stringify(body),
        }),
      );

    // 1. Self-deactivation & self-demotion blocked (400)
    expect((await callPatch(toUpsertBody(adm1, { status: "INACTIVE" }))).status).toBe(400);
    expect((await callPatch(toUpsertBody(adm1, { role: "SUPERVISOR" }))).status).toBe(400);

    // 2. Deactivate ADM-SUP first (allowed while ADM-001 remains active) -> then ADM-001 is last active admin
    const deactAdmSup = await callPatch(toUpsertBody(admSup, { status: "INACTIVE" }));
    expect(deactAdmSup.status).toBe(200);
    // Re-mint ADM-SUP cookie is now rejected on subsequent requests (401)
    const admSupCookie = await h.mintSessionCookie("ADM-SUP", "D-ADM-SUP");
    expect(
      (
        await getAdminUsers(
          new Request("http://localhost:3000/api/admin/users", { headers: { cookie: admSupCookie } }),
        )
      ).status,
    ).toBe(401);

    // 3. Supervisor assignment guards: self-assignment, nonexistent supervisor, ineligible INTERN -> 400
    expect((await callPatch(toUpsertBody(int1, { supervisorId: "INT-001" }))).status).toBe(400);
    expect((await callPatch(toUpsertBody(int1, { supervisorId: "SUP-NO-SUCH" }))).status).toBe(400);
    expect((await callPatch(toUpsertBody(int1, { supervisorId: "INT-002" }))).status).toBe(400);
    expect((await callPatch(toUpsertBody(int1, { supervisorId: "ADM-001" }))).status).toBe(400); // ADMIN without canEditAttendance

    // 4. Cannot deactivate or demote SUP-001 while INT-001 is assigned -> 409 CONFLICT
    expect((await callPatch(toUpsertBody(sup1, { status: "INACTIVE" }))).status).toBe(409);
    expect((await callPatch(toUpsertBody(sup1, { role: "INTERN" }))).status).toBe(409);

    // 5. Reassign INT-001 to SUP-002 + update requiredMinutes + formula-like fullName -> succeeds, revokes SUP-001, recalculates progress, preserves createdAt
    const originalCreatedAt = int1.createdAt;
    const updatedRes = await callPatch(
      toUpsertBody(int1, {
        fullName: "=SUM(A1:A2) Safe Intern",
        supervisorId: "SUP-002",
        requiredMinutes: 24000, // 400h
      }),
    );
    expect(updatedRes.status).toBe(200);

    const updatedInt1 = (await h.runtime.users.findByInternId("INT-001"))!;
    expect(updatedInt1.createdAt).toBe(originalCreatedAt);
    expect(updatedInt1.supervisorId).toBe("SUP-002");
    expect(updatedInt1.supervisorName).toBe(sup2.fullName);
    expect(updatedInt1.fullName).toBe("=SUM(A1:A2) Safe Intern"); // escaped on write, unescaped cleanly on read
    const recalcProgress = await h.runtime.attendance.getProgress("INT-001");
    expect(recalcProgress?.requiredMinutes).toBe(24000);

    // Former supervisor SUP-001 immediately loses access to INT-001
    expect(
      (
        await getDtr(
          new Request("http://localhost:3000/api/dtr/INT-001", { headers: { cookie: sup1Cookie } }),
          { params: Promise.resolve({ internId: "INT-001" }) },
        )
      ).status,
    ).toBe(403);
  });

  it("enforces concurrent uniqueness under lock and handles uncertain-outcome UI recovery without unsafe blind retry", async () => {
    const h = await setupTestHarness();
    const adminCookie = await h.mintSessionCookie("ADM-001", "D-ADM-1");

    // 1. Concurrent creates with same Discord User ID -> exactly one succeeds (201), one fails (409)
    const makeCreate = (internId: string) =>
      postAdminUsers(
        new Request("http://localhost:3000/api/admin/users", {
          method: "POST",
          headers: h.browserHeaders(adminCookie),
          body: JSON.stringify({
            internId,
            discordUserId: "888877776666555544",
            fullName: `Concurrent ${internId}`,
            school: "Test U",
            course: "BS CS",
            team: "Takumi",
            role: "INTERN",
            canEditAttendance: false,
            supervisorId: "SUP-001",
            requiredMinutes: 29160,
            startDate: "2026-12-21",
            status: "ACTIVE",
          }),
        }),
      );

    const [r1, r2] = await Promise.all([makeCreate("INT-CONC-1"), makeCreate("INT-CONC-2")]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);

    // 2. Client draft validation & uncertain-outcome recovery state machine
    const badDraft = validateAdminUserDraft(
      {
        internId: "INT-VALID",
        discordUserId: "not-a-snowflake",
        fullName: "Valid Name",
        email: "",
        school: "State U",
        course: "BS IT",
        team: "Takumi",
        role: "INTERN",
        canEditAttendance: false,
        supervisorId: "",
        requiredHours: "486",
        startDate: "2026-12-21",
        status: "ACTIVE",
      },
      "create",
    );
    expect(badDraft.ok).toBe(false);

    const validDraft = validateAdminUserDraft(
      {
        internId: "INT-VALID",
        discordUserId: "123456789012345678",
        fullName: "Valid Name",
        email: "",
        school: "State U",
        course: "BS IT",
        team: "Takumi",
        role: "INTERN",
        canEditAttendance: false,
        supervisorId: "",
        requiredHours: "486",
        startDate: "2026-12-21",
        status: "ACTIVE",
      },
      "create",
    );
    expect(validDraft.ok).toBe(true);
    if (!validDraft.ok) return;

    const netOutcome = await submitAdminUserMutation({
      mode: "create",
      payload: validDraft.payload,
      fetchImpl: async () => {
        throw new Error("Network drop");
      },
    });
    expect(netOutcome.kind).toBe("uncertain_network");

    const malformedOutcome = await submitAdminUserMutation({
      mode: "create",
      payload: validDraft.payload,
      fetchImpl: async () => new Response("corrupt", { status: 200 }),
    });
    expect(malformedOutcome.kind).toBe("uncertain_malformed_success");

    const attempt = {
      mode: "create" as const,
      targetInternId: validDraft.payload.internId,
      payload: validDraft.payload,
    };
    let state = createInitialAdminUserUiState();
    expect(canEditAdminUserForm(state)).toBe(true);
    state = transitionAdminUserStart(state, attempt);
    expect(canEditAdminUserForm(state)).toBe(false);
    state = transitionAdminUserOutcome(attempt, malformedOutcome);
    expect(state.phase).toBe("uncertain_outcome");
    expect(canEditAdminUserForm(state)).toBe(false);
    state = transitionAdminUserDirectoryRefreshed(state);
    if (state.phase === "uncertain_outcome") expect(state.directoryRefreshed).toBe(true);
    state = transitionAdminUserRequestDiscard(state);
    state = transitionAdminUserCancelDiscard(state);
    expect(state.phase).toBe("uncertain_outcome");
    state = transitionAdminUserRequestDiscard(state);
    state = transitionAdminUserConfirmDiscard(state);
    expect(state.phase).toBe("idle");
  });
});
