import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { RegisteredOrganizerMount } from "./registered-organizer";
import { registeredOrganizerContext, registeredOrganizerRpc } from "./registered-transport";
import { context, openSummary, prep } from "./test-fixtures";

vi.mock("./registered-transport", () => ({
  registeredOrganizerContext: vi.fn(),
  registeredOrganizerRpc: vi.fn(),
}));

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
});

describe("RegisteredOrganizerMount auto-load", () => {
  it("auto-loads scoped organizer snapshot on mount without a manual Load click", async () => {
    vi.mocked(registeredOrganizerContext).mockResolvedValue(context);
    vi.mocked(registeredOrganizerRpc).mockImplementation(async (_ctx, name) => {
      if (name === "get_event_offline_summary_v2") return { data: openSummary, error: null };
      if (name === "get_event_offline_preparations_v2") return { data: [{ ...prep, uploaded_count: 0 }], error: null };
      return { data: [], error: null };
    });
    render(<RegisteredOrganizerMount context={context} />);
    expect(await screen.findByText(/Organizer lifecycle/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Load organizer" })).not.toBeInTheDocument();
    expect(screen.getByText("Closed alpha. Use this event for simulated attendance only.")).toBeVisible();
    expect(registeredOrganizerContext).toHaveBeenCalled();
    expect(registeredOrganizerRpc).toHaveBeenCalledWith(context, "get_event_offline_summary_v2", { p_event_id: context.event_id });
  });

  it("fails closed with refresh action when initial auto-load cannot verify scope", async () => {
    vi.mocked(registeredOrganizerContext).mockResolvedValue(null);
    render(<RegisteredOrganizerMount context={context} />);
    expect(await screen.findByText(/Scoped evidence unavailable/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Refresh authoritative evidence" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Load organizer" })).not.toBeInTheDocument();
  });
});
