import { describe, expect, it } from "vitest";
import {
  ATTENDANCE_PANEL_IDS,
  buildAttendancePanelPayload,
} from "../src/panel/attendance-panel.js";

describe("@hiraiya/bot Tokimori 11-action attendance panel", () => {
  it("builds the #intern-attendance interactive panel with all 11 documented actions in 4 rows", () => {
    const payload = buildAttendancePanelPayload("https://dtr.hiraiya.com/");
    expect(payload.embeds).toHaveLength(1);
    expect(payload.components).toHaveLength(4);

    const allButtons = payload.components.flatMap((row) => row.toJSON().components);
    expect(allButtons).toHaveLength(11);
    expect(Object.keys(ATTENDANCE_PANEL_IDS)).toHaveLength(11);
  });
});
