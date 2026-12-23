import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { InstitutionalRosterWorkspace } from "./roster-directory";
import { browseInstitutionalRoster, importRoster } from "./actions";
import { resetImportLifecycleForTests } from "./roster-import-lifecycle";

vi.mock("./actions", () => ({
  browseInstitutionalRoster: vi.fn(),
  importRoster: vi.fn(),
}));

const ACTOR = "00000000-0000-4000-8000-000000000001";
const header = "student_id,full_name,program_code,year_level,institutional_email";

function csvFile(contents: string, fileName = "synthetic.csv") {
  const file = new File([contents], fileName, { type: "text/csv" });
  Object.defineProperty(file, "text", { value: vi.fn().mockResolvedValue(contents) });
  return file;
}

const initialStudents = {
  status: "ok" as const,
  data: {
    total: 2,
    items: [
      { student_id: "2024-0001", full_name: "Alice Reyes", program_code: "BSCS", year_level: 1, active: true, has_institutional_email: true },
      { student_id: "2024-0002", full_name: "Ben Cruz", program_code: "BSIT", year_level: 2, active: false, has_institutional_email: false },
    ],
  },
};

const initialSummary = {
  status: "ok" as const,
  data: {
    organization_id: null,
    active_student_count: 1,
    total_pairs: 1,
    pairs: [{ program_code: "BSCS", year_level: 1, active_student_count: 1 }],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  resetImportLifecycleForTests();
});

describe("InstitutionalRosterWorkspace", () => {
  it("renders student rows without exposing raw institutional emails", () => {
    render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );
    const table = screen.getByRole("table", { name: "Institutional student roster" });
    expect(within(table).getByText("2024-0001")).toBeInTheDocument();
    expect(within(table).getByText("Alice Reyes")).toBeInTheDocument();
    expect(within(table).getByText("Email on file")).toBeInTheDocument();
    expect(within(table).getByText("No email")).toBeInTheDocument();
    expect(table.textContent).not.toContain("@hnu.edu.ph");
  });

  it("filters by search, program, year, and status and handles empty filter results", async () => {
    vi.mocked(browseInstitutionalRoster).mockResolvedValue({
      actor: ACTOR,
      students: { status: "ok", data: { total: 0, items: [] } },
    });

    render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );

    fireEvent.change(screen.getByLabelText("Search student ID or name"), { target: { value: "Nobody" } });
    fireEvent.submit(screen.getByRole("form", { name: "Filter institutional students" }));

    await waitFor(() => {
      expect(browseInstitutionalRoster).toHaveBeenCalledWith(ACTOR, expect.objectContaining({
        search: "Nobody",
        offset: 0,
      }));
    });
    expect(screen.getByText("No students match your filters")).toBeInTheDocument();
  });

  it("never interprets a Backend error as an empty roster and offers Retry", () => {
    render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={{ status: "unavailable", message: "Institutional student directory is currently unavailable. Please retry." }}
        initialSummary={{ status: "unavailable", message: "Population summary is currently unavailable." }}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("Student directory unavailable");
    expect(screen.queryByText("No institutional students found")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("authoritatively refreshes the directory from offset 0 after a confirmed CSV import", async () => {
    vi.mocked(importRoster).mockResolvedValue({
      status: "success",
      message: "Backend confirmed 1 student records imported or updated.",
      importedCount: 1,
    });
    vi.mocked(browseInstitutionalRoster).mockResolvedValue({
      actor: ACTOR,
      students: {
        status: "ok",
        data: {
          total: 3,
          items: [
            ...initialStudents.data.items,
            { student_id: "2024-0003", full_name: "Cara Lim", program_code: "BSIT", year_level: 3, active: true, has_institutional_email: true },
          ],
        },
      },
      summary: {
        status: "ok",
        data: {
          organization_id: null,
          active_student_count: 2,
          total_pairs: 2,
          pairs: [
            { program_code: "BSCS", year_level: 1, active_student_count: 1 },
            { program_code: "BSIT", year_level: 3, active_student_count: 1 },
          ],
        },
      },
    });

    render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );

    fireEvent.change(screen.getByLabelText("Student roster CSV"), {
      target: { files: [csvFile(header + "\n2024-0003,Cara Lim,BSIT,3,cara@hnu.edu.ph")] },
    });
    const form = await screen.findByRole("form", { name: "Confirm roster import" });
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.submit(form);

    await waitFor(() => {
      expect(browseInstitutionalRoster).toHaveBeenCalledWith(ACTOR, expect.objectContaining({
        offset: 0,
        includeSummary: true,
      }));
    });
    const directoryTable = await screen.findByRole("table", { name: "Institutional student roster" });
    expect(within(directoryTable).getByText("Cara Lim")).toBeInTheDocument();
    expect(screen.getByText(/Roster refreshed from the Backend/)).toBeInTheDocument();
  });

  it("clears privileged totals, rows, and import workspace on denied refresh and ignores late responses", async () => {
    let resolveLate!: (value: Awaited<ReturnType<typeof browseInstitutionalRoster>>) => void;
    vi.mocked(browseInstitutionalRoster)
      .mockImplementationOnce(() => new Promise(resolve => { resolveLate = resolve; }))
      .mockResolvedValueOnce({
        actor: ACTOR,
        students: { status: "denied", message: "Administrator access revoked." },
        summary: { status: "denied", message: "Administrator access revoked." },
      });

    render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );

    // Trigger a slow request that will resolve after revocation
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    // Trigger another request that gets denied
    fireEvent.change(screen.getByLabelText("Program"), { target: { value: "BSCS" } });
    fireEvent.submit(screen.getByRole("form", { name: "Filter institutional students" }));

    expect(await screen.findByText("Administrator access unavailable")).toBeInTheDocument();
    expect(screen.queryByRole("table", { name: "Institutional student roster" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Student roster CSV")).not.toBeInTheDocument();
    expect(screen.queryByText("Active students")).not.toBeInTheDocument();
    expect(screen.queryByText("Alice Reyes")).not.toBeInTheDocument();

    // Late in-flight success response must NOT restore privileged data
    resolveLate({ actor: ACTOR, students: initialStudents, summary: initialSummary });
    await Promise.resolve();
    expect(screen.getByText("Administrator access unavailable")).toBeInTheDocument();
    expect(screen.queryByText("Alice Reyes")).not.toBeInTheDocument();
  });

  it("accepts 160 supplementary Unicode characters and rejects 161 without truncating", async () => {
    vi.mocked(browseInstitutionalRoster).mockResolvedValue({
      actor: ACTOR,
      students: { status: "ok", data: { total: 0, items: [] } },
    });

    render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );

    const searchInput = screen.getByLabelText("Search student ID or name");
    const emoji160 = "😀".repeat(160);
    fireEvent.change(searchInput, { target: { value: emoji160 } });
    fireEvent.submit(screen.getByRole("form", { name: "Filter institutional students" }));
    await waitFor(() => {
      expect(browseInstitutionalRoster).toHaveBeenCalledWith(ACTOR, expect.objectContaining({
        search: emoji160,
        offset: 0,
      }));
    });

    const emoji161 = "😀".repeat(161);
    fireEvent.change(searchInput, { target: { value: emoji161 } });
    fireEvent.submit(screen.getByRole("form", { name: "Filter institutional students" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("160 characters or fewer");
    expect(browseInstitutionalRoster).toHaveBeenCalledTimes(1);
  });

  it("fences unconfirmed import across failed readback, unrelated readback, file replacement, and remount until manual admin resolution", async () => {
    vi.mocked(importRoster).mockRejectedValueOnce(new Error("response lost after commit"));
    vi.mocked(browseInstitutionalRoster)
      .mockResolvedValueOnce({
        actor: ACTOR,
        students: { status: "unavailable", message: "Readback failed." },
      })
      .mockResolvedValueOnce({
        actor: ACTOR,
        students: initialStudents,
        summary: initialSummary,
      });

    const view = render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );

    fireEvent.change(screen.getByLabelText("Student roster CSV"), {
      target: { files: [csvFile(header + "\n2024-0003,Cara Lim,BSIT,3,cara@hnu.edu.ph")] },
    });
    const form = await screen.findByRole("form", { name: "Confirm roster import" });
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.submit(form);

    // File input and submission are immediately fenced
    expect(await screen.findByText("Previous import outcome is unconfirmed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import unconfirmed" })).toBeDisabled();
    expect(screen.queryByLabelText("Student roster CSV")).not.toBeInTheDocument();
    expect(screen.getByText(/Manual administrator resolution required/)).toBeInTheDocument();
    expect(browseInstitutionalRoster).not.toHaveBeenCalled();

    // Failed readback keeps the hold locked and reports failure honestly
    fireEvent.click(screen.getByRole("button", { name: "Refresh directory (read-only)" }));
    expect(await screen.findByText(/Directory refresh failed\. The import outcome remains unconfirmed/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import unconfirmed" })).toBeDisabled();

    // Readback returning unrelated records never claims reconciliation completed
    fireEvent.click(screen.getByRole("button", { name: "Refresh directory (read-only)" }));
    expect(await screen.findByText(/excludes raw institutional emails and cannot prove whether the entire unconfirmed batch committed/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import unconfirmed" })).toBeDisabled();

    // Remounting (simulating ordinary UI navigation back to /roster/import) preserves the hold
    view.unmount();
    render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );
    expect(screen.getByText("Previous import outcome is unconfirmed")).toBeInTheDocument();
    expect(screen.queryByLabelText("Student roster CSV")).not.toBeInTheDocument();

    // Explicit manual administrator resolution clears the hold without auto-replaying
    const clearBtn = screen.getByRole("button", { name: "Clear unconfirmed hold" });
    expect(clearBtn).toBeDisabled();
    fireEvent.click(screen.getByLabelText(/I confirmed with an authorized administrator/));
    expect(clearBtn).toBeEnabled();
    fireEvent.click(clearBtn);
    expect(screen.getByLabelText("Student roster CSV")).toBeInTheDocument();
    expect(importRoster).toHaveBeenCalledTimes(1);
  });

  it("allows normal retry after definitive rejection without activating unconfirmed hold", async () => {
    vi.mocked(importRoster).mockResolvedValueOnce({
      status: "error",
      message: "The Backend rejected the roster batch (invalid data or identity conflict). No partial import was committed.",
    });

    render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );

    fireEvent.change(screen.getByLabelText("Student roster CSV"), {
      target: { files: [csvFile(header + "\n2024-0003,Cara Lim,BSIT,3,cara@hnu.edu.ph")] },
    });
    const form = await screen.findByRole("form", { name: "Confirm roster import" });
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.submit(form);

    expect(await screen.findByText(/No partial import was committed/)).toBeInTheDocument();
    expect(screen.queryByText("Previous import outcome is unconfirmed")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Student roster CSV")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import 1 records" })).toBeEnabled();
  });

  it("blocks second write across same-tab navigation while pending AND after response drops while unmounted, without persisting filenames", async () => {
    let rejectFirst!: (reason?: unknown) => void;
    vi.mocked(importRoster).mockImplementationOnce(
      () => new Promise((_resolve, reject) => { rejectFirst = reject; }),
    );

    const sensitiveFileName = "2024-0003-cara-lim-roster.csv";
    const view1 = render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );

    const fileInput = screen.getByLabelText("Student roster CSV");
    fireEvent.change(fileInput, {
      target: { files: [csvFile(header + "\n2024-0003,Cara Lim,BSIT,3,cara@hnu.edu.ph", sensitiveFileName)] },
    });
    const form = await screen.findByRole("form", { name: "Confirm roster import" });
    fireEvent.click(within(form).getByRole("checkbox"));
    fireEvent.submit(form);

    // Pending fence activates synchronously: CSV picker is gone and import is in flight
    await waitFor(() => expect(importRoster).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Import request in flight")).toBeInTheDocument();
    expect(screen.queryByLabelText("Student roster CSV")).not.toBeInTheDocument();

    // Simulate same-tab navigation away and back while the first write is still pending
    view1.unmount();
    const view2 = render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );
    expect(screen.getByText("Import request in flight")).toBeInTheDocument();
    expect(screen.queryByLabelText("Student roster CSV")).not.toBeInTheDocument();
    expect(importRoster).toHaveBeenCalledTimes(1);

    // Navigate away again, THEN drop the response while unmounted
    view2.unmount();
    rejectFirst(new Error("connection dropped while navigated away"));
    await waitFor(() => {
      const raw = window.sessionStorage.getItem(`dash:roster:import:unconfirmed:${ACTOR}`);
      expect(raw).not.toBeNull();
      expect(JSON.parse(raw!).phase).toBe("unconfirmed");
    });

    // Navigate back after response loss -> recovery hold is active and blocks another write
    render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );
    expect(screen.getByText("Previous import outcome is unconfirmed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Import unconfirmed" })).toBeDisabled();
    expect(screen.queryByLabelText("Student roster CSV")).not.toBeInTheDocument();

    const storedRaw = window.sessionStorage.getItem(`dash:roster:import:unconfirmed:${ACTOR}`);
    expect(storedRaw).not.toBeNull();
    expect(storedRaw).not.toContain("fileName");
    expect(storedRaw).not.toContain(sensitiveFileName);
    expect(screen.queryByText(new RegExp(sensitiveFileName))).not.toBeInTheDocument();
  });

  it("promotes an orphaned pending storage marker (after hard reload) to unconfirmed hold and scrubs legacy fileName from storage", async () => {
    const legacyFileName = "2024-0001-alice-secret.csv";
    window.sessionStorage.setItem(
      `dash:roster:import:unconfirmed:${ACTOR}`,
      JSON.stringify({
        actor: ACTOR,
        batchSize: 5,
        fileName: legacyFileName,
        recordedAt: "2026-12-23T00:00:00.000Z",
        message: "Outcome unconfirmed.",
      }),
    );

    const view = render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );
    expect(screen.getByText("Previous import outcome is unconfirmed")).toBeInTheDocument();
    expect(screen.getByText(/Pending batch: 5 records/)).toBeInTheDocument();
    expect(screen.queryByText(new RegExp(legacyFileName))).not.toBeInTheDocument();

    // Legacy fileName must be actively scrubbed from sessionStorage on mount
    await waitFor(() => {
      const sanitizedRaw = window.sessionStorage.getItem(`dash:roster:import:unconfirmed:${ACTOR}`);
      expect(sanitizedRaw).not.toBeNull();
      expect(sanitizedRaw).not.toContain("fileName");
      expect(sanitizedRaw).not.toContain(legacyFileName);
    });

    // Different actor does not inherit the first actor's unconfirmed hold
    view.unmount();
    render(
      <InstitutionalRosterWorkspace
        expectedActor="00000000-0000-4000-8000-000000000099"
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );
    expect(screen.queryByText("Previous import outcome is unconfirmed")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Student roster CSV")).toBeInTheDocument();

    // Orphaned "pending" marker (from a hard reload where runtime token was lost) promotes to unconfirmed hold
    resetImportLifecycleForTests();
    window.sessionStorage.setItem(
      `dash:roster:import:unconfirmed:${ACTOR}`,
      JSON.stringify({
        actor: ACTOR,
        phase: "pending",
        token: "orphaned-token",
        batchSize: 3,
        recordedAt: "2026-12-23T00:00:00.000Z",
        message: "In flight",
      }),
    );
    render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );
    expect(screen.getByText("Previous import outcome is unconfirmed")).toBeInTheDocument();
    expect(screen.getByText(/interrupted before confirmation/)).toBeInTheDocument();
  });

  it("enforces the unconfirmed fence in memory even when sessionStorage is unavailable", async () => {
    vi.mocked(importRoster).mockResolvedValueOnce({
      status: "unconfirmed",
      message: "Outcome unconfirmed.",
    });
    const setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });

    try {
      render(
        <InstitutionalRosterWorkspace
          expectedActor={ACTOR}
          initialStudents={initialStudents}
          initialSummary={initialSummary}
        />,
      );
      fireEvent.change(screen.getByLabelText("Student roster CSV"), {
        target: { files: [csvFile(header + "\n2024-0003,Cara Lim,BSIT,3,cara@hnu.edu.ph")] },
      });
      const form = await screen.findByRole("form", { name: "Confirm roster import" });
      fireEvent.click(within(form).getByRole("checkbox"));
      fireEvent.submit(form);

      expect(await screen.findByText("Previous import outcome is unconfirmed")).toBeInTheDocument();
      expect(screen.queryByLabelText("Student roster CSV")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Import unconfirmed" })).toBeDisabled();
    } finally {
      setItemSpy.mockRestore();
    }
  });

  it("filters inactive-only programs not present in the active population summary, combines filters, and validates format", async () => {
    const inactiveOnlyStudent = {
      student_id: "2020-0099",
      full_name: "Elena Santos",
      program_code: "BSARCH-OLD",
      year_level: 4,
      active: false,
      has_institutional_email: true,
    };
    vi.mocked(browseInstitutionalRoster)
      .mockResolvedValueOnce({
        actor: ACTOR,
        students: { status: "ok", data: { total: 1, items: [inactiveOnlyStudent] } },
      })
      .mockResolvedValueOnce({
        actor: ACTOR,
        students: { status: "ok", data: { total: 1, items: [inactiveOnlyStudent] } },
      });

    render(
      <InstitutionalRosterWorkspace
        expectedActor={ACTOR}
        initialStudents={initialStudents}
        initialSummary={initialSummary}
      />,
    );

    // Active summary only contains BSCS; datalist offers BSCS without claiming to be exhaustive
    const datalist = document.getElementById("roster-program-suggestions");
    expect(datalist).not.toBeNull();
    expect(Array.from(datalist!.querySelectorAll("option")).map(o => o.getAttribute("value"))).toEqual(["BSCS"]);

    // Rejects malformed program code client-side without calling Backend
    const programInput = screen.getByLabelText("Program");
    fireEvent.change(programInput, { target: { value: "bad code!" } });
    fireEvent.submit(screen.getByRole("form", { name: "Filter institutional students" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Program code must be 2–32 characters");
    expect(browseInstitutionalRoster).not.toHaveBeenCalled();

    // Accepts inactive-only program code (normalized to uppercase) combined with Status=Inactive and Year=4
    fireEvent.change(programInput, { target: { value: "  bsarch-old  " } });
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "inactive" } });

    await waitFor(() => {
      expect(browseInstitutionalRoster).toHaveBeenCalledWith(ACTOR, expect.objectContaining({
        programCode: "BSARCH-OLD",
        active: false,
        offset: 0,
      }));
    });
    expect(programInput).toHaveValue("BSARCH-OLD");
    const table = await screen.findByRole("table", { name: "Institutional student roster" });
    expect(within(table).getByText("Elena Santos")).toBeInTheDocument();
    expect(within(table).getByText("BSARCH-OLD")).toBeInTheDocument();

    // Changing year level preserves the inactive-only program code and inactive status
    fireEvent.change(screen.getByLabelText("Year level"), { target: { value: "4" } });
    await waitFor(() => {
      expect(browseInstitutionalRoster).toHaveBeenLastCalledWith(ACTOR, expect.objectContaining({
        programCode: "BSARCH-OLD",
        yearLevel: 4,
        active: false,
        offset: 0,
      }));
    });
  });
});
