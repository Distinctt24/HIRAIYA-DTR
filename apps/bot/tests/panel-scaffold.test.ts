import { describe, expect, it } from "vitest";
import {
  ATTENDANCE_PANEL_IDS,
  buildAttendancePanelPayload,
} from "../src/panel/attendance-panel.js";

describe("@hiraiya/bot Phase 6 panel scaffold", () => {
  it("builds the #intern-attendance interactive panel with all 5 documented actions", () => {
    const payload = buildAttendancePanelPayload("https://dtr.hiraiya.com/");
    expect(payload.embeds).toHaveLength(1);
    expect(payload.components).toHaveLength(3);

    const allButtons = payload.components.flatMap((row) => row.toJSON().components);
    expect(allButtons).toHaveLength(9);
    expect(Object.keys(ATTENDANCE_PANEL_IDS)).toHaveLength(8);
  });
});
