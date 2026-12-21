import { NextResponse } from "next/server";
import { DEFAULT_ATTENDANCE_POLICY } from "@hiraiya/core";

export async function GET() {
  return NextResponse.json({
    ok: true,
    data: {
      service: "@hiraiya/web",
      status: "scaffold",
      phase: 6,
      policyStatus: DEFAULT_ATTENDANCE_POLICY.status,
      timezone: DEFAULT_ATTENDANCE_POLICY.timezone,
    },
    meta: {
      serverTime: new Date().toISOString(),
    },
  });
}
