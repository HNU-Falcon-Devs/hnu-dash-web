import { beforeEach, describe, expect, it, vi } from "vitest";
import { browseInstitutionalRoster, importRoster, type ImportState } from "./actions";
import { getVerifiedSession, sameVerifiedSession, type VerifiedSession } from "@/lib/auth";

vi.mock("@/lib/auth", () => ({ getVerifiedSession: vi.fn(), sameVerifiedSession: vi.fn() }));
const actor = "00000000-0000-4000-8000-000000000001";

const idle: ImportState = { status: "idle", message: "" };
const rows = [
  { student_id: "00001", full_name: "Synthetic Example", program_code: "BSIT", year_level: 2, institutional_email: "synthetic1@hnu.edu.ph" },
  { student_id: "A-002", full_name: "Second Example", program_code: "BSIT", year_level: 4, institutional_email: "synthetic2@hnu.edu.ph" },
];

const rpc = vi.fn();
const client = { rpc };

function fields(value: unknown = rows, confirmed = true) {
  const form = new FormData();
  form.set("rows", JSON.stringify(value));
  form.set("expected_actor", actor);
  if (confirmed) form.set("confirm_import", "yes");
  return form;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getVerifiedSession).mockResolvedValue({ status: "authenticated", actor, email: "admin@hnu.edu.ph", client } as unknown as VerifiedSession);
  vi.mocked(sameVerifiedSession).mockResolvedValue(true);
  rpc.mockImplementation(async (name: string) => name === "is_platform_admin"
    ? { data: true, error: null }
    : { data: 2, error: null });
});

describe("admin-only roster import Server Action", () => {
  it("calls the approved atomic RPC with only normalized rows and returns its confirmed count", async () => {
    const result = await importRoster(idle, fields());
    expect(rpc).toHaveBeenCalledWith("is_platform_admin");
    expect(rpc).toHaveBeenCalledWith("import_student_identities", { rows });
    expect(result).toEqual({
      status: "success", message: "Backend confirmed 2 student records imported or updated.", importedCount: 2,
    });
    expect(JSON.stringify(result)).not.toContain("Synthetic Example");
  });

  it.each(["signed-out", "denied", "error", "unconfigured"] as const)(
    "rejects %s HNU session before invoking Supabase", async status => {
      vi.mocked(getVerifiedSession).mockResolvedValueOnce({ status });
      expect((await importRoster(idle, fields())).status).toBe("error");
      expect(rpc).not.toHaveBeenCalled();
    },
  );

  it("rejects Leaders, Staff and students when Backend admin RPC returns false", async () => {
    rpc.mockResolvedValue({ data: false, error: null });
    const result = await importRoster(idle, fields());
    expect(result.message).toContain("Only platform administrators");
    expect(rpc).not.toHaveBeenCalledWith("import_student_identities", expect.anything());
  });

  it("fails closed when administrator verification fails or throws", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "private" } });
    expect((await importRoster(idle, fields())).message).toContain("Could not verify");
    expect(rpc).not.toHaveBeenCalledWith("import_student_identities", expect.anything());
    rpc.mockRejectedValueOnce(new Error("backend unavailable"));
    expect((await importRoster(idle, fields())).message).toContain("Import failed");
    expect(rpc).not.toHaveBeenCalledWith("import_student_identities", expect.anything());
  });

  it("requires server-side confirmation even for a tampered form", async () => {
    const result = await importRoster(idle, fields(rows, false));
    expect(result.message).toContain("Confirm");
    expect(rpc).not.toHaveBeenCalledWith("import_student_identities", expect.anything());
  });

  it("blocks invalid JSON, malformed records, duplicates and batches over 1,000", async () => {
    const badJson = new FormData();
    badJson.set("confirm_import", "yes");
    badJson.set("expected_actor", actor);
    badJson.set("rows", "{oops");
    expect((await importRoster(idle, badJson)).status).toBe("error");
    for (const input of [
      [],
      [{ ...rows[0], year_level: 7 }],
      [{ ...rows[0], program_code: "bsit" }],
      [rows[0], { ...rows[0] }],
      [rows[0], { ...rows[1], institutional_email: " SYNTHETIC1@HNU.EDU.PH " }],
      [{ ...rows[0], institutional_email: "outside@example.com" }],
      Array.from({ length: 1001 }, (_, i) => ({ ...rows[0], student_id: String(i) })),
    ]) expect((await importRoster(idle, fields(input))).status).toBe("error");
    expect(rpc).not.toHaveBeenCalledWith("import_student_identities", expect.anything());
  });

  it("reports Backend atomic rejection without exposing SQL or claiming partial success", async () => {
    for (const code of ["22023", "23505", "23514"]) {
      rpc.mockImplementationOnce(async () => ({ data: true, error: null }));
      rpc.mockImplementationOnce(async () => ({ data: null, error: { code, message: "PRIVATE student details" } }));
      const result = await importRoster(idle, fields());
      expect(result.status).toBe("error");
      expect(result.message).toContain("No partial import");
      expect(result.message).not.toContain("PRIVATE");
    }
  });

  it("handles Backend permission denial, ambiguous transport failure and malformed counts safely", async () => {
    rpc.mockImplementationOnce(async () => ({ data: true, error: null }));
    rpc.mockImplementationOnce(async () => ({ data: null, error: { code: "42501", message: "sensitive" } }));
    const denied = await importRoster(idle, fields());
    expect(denied.status).toBe("error");
    expect(denied.message).toContain("Backend denied");
    expect(denied.message).not.toContain("sensitive");

    rpc.mockImplementationOnce(async () => ({ data: true, error: null }));
    rpc.mockImplementationOnce(async () => ({ data: null, error: { code: "XX000", message: "sensitive" } }));
    const ambiguous = await importRoster(idle, fields());
    expect(ambiguous.status).toBe("unconfirmed");
    expect(ambiguous.message).toContain("unconfirmed");

    rpc.mockImplementationOnce(async () => ({ data: true, error: null }));
    rpc.mockImplementationOnce(async () => ({ data: 1, error: null }));
    const mismatch = await importRoster(idle, fields());
    expect(mismatch.status).toBe("unconfirmed");
    expect(mismatch.message).toContain("unexpected Backend import count");

    rpc.mockImplementationOnce(async () => ({ data: true, error: null }));
    rpc.mockRejectedValueOnce(new Error("connection reset"));
    const dropped = await importRoster(idle, fields());
    expect(dropped.status).toBe("unconfirmed");
    expect(dropped.message).toContain("unconfirmed");
  });

  it("rejects a stale actor and a changed session before dispatch", async () => {
    const stale = fields();
    stale.set("expected_actor", "another-account");
    expect((await importRoster(idle, stale)).status).toBe("error");
    expect(rpc).not.toHaveBeenCalled();
    vi.mocked(sameVerifiedSession).mockResolvedValueOnce(false);
    expect((await importRoster(idle, fields())).status).toBe("error");
    expect(rpc).not.toHaveBeenCalledWith("import_student_identities", expect.anything());
  });

  it("does not publish success for a changed session after dispatch", async () => {
    vi.mocked(sameVerifiedSession).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const result = await importRoster(idle, fields());
    expect(result.status).toBe("unconfirmed");
    expect(result.message).toContain("unconfirmed");
    expect(rpc).toHaveBeenCalledWith("import_student_identities", { rows });
  });

  it("never accesses the protected students table directly", async () => {
    await importRoster(idle, fields());
    expect(Object.keys(client)).toEqual(["rpc"]);
  });
});

describe("admin-only roster browse Server Action", () => {
  it("calls list_institutional_students_v1 and get_student_population_summary_v1 for verified platform admins", async () => {
    rpc.mockImplementation(async (name: string) => {
      if (name === "is_platform_admin") return { data: true, error: null };
      if (name === "list_institutional_students_v1") {
        return {
          data: {
            total: 1,
            items: [{ student_id: "2024-0001", full_name: "Alice Reyes", program_code: "BSCS", year_level: 1, active: true, has_institutional_email: true }],
          },
          error: null,
        };
      }
      if (name === "get_student_population_summary_v1") {
        return {
          data: {
            organization_id: null,
            active_student_count: 1,
            total_pairs: 1,
            pairs: [{ program_code: "BSCS", year_level: 1, active_student_count: 1 }],
          },
          error: null,
        };
      }
      return { data: null, error: null };
    });

    const res = await browseInstitutionalRoster(actor, { search: "Alice", programCode: "BSCS", yearLevel: 1, active: true, offset: 0, includeSummary: true });
    expect(res.actor).toBe(actor);
    expect(res.students.status).toBe("ok");
    expect(res.summary?.status).toBe("ok");
    expect(rpc).toHaveBeenCalledWith("list_institutional_students_v1", {
      p_search: "Alice",
      p_program_code: "BSCS",
      p_year_level: 1,
      p_active: true,
      p_limit: 50,
      p_offset: 0,
    });
    expect(rpc).toHaveBeenCalledWith("get_student_population_summary_v1", {
      p_organization_id: null,
      p_limit: 200,
      p_offset: 0,
    });
  });

  it("denies non-admin callers and stale actors without invoking roster read RPCs", async () => {
    const stale = await browseInstitutionalRoster("different-actor", { offset: 0 });
    expect(stale.students.status).toBe("denied");
    expect(rpc).not.toHaveBeenCalled();

    rpc.mockResolvedValueOnce({ data: false, error: null });
    const nonAdmin = await browseInstitutionalRoster(actor, { offset: 0 });
    expect(nonAdmin.students.status).toBe("denied");
    expect(nonAdmin.summary?.status).toBe("denied");
    expect(rpc).not.toHaveBeenCalledWith("list_institutional_students_v1", expect.anything());
  });

  it("treats explicit 42501 from is_platform_admin as denied while keeping transport errors unavailable", async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "permission denied" } });
    const roleDenied = await browseInstitutionalRoster(actor, { offset: 0, includeSummary: true });
    expect(roleDenied.students.status).toBe("denied");
    expect(roleDenied.summary?.status).toBe("denied");
    expect(rpc).not.toHaveBeenCalledWith("list_institutional_students_v1", expect.anything());
    expect(rpc).not.toHaveBeenCalledWith("get_student_population_summary_v1", expect.anything());

    rpc.mockResolvedValueOnce({ data: null, error: { code: "XX000", message: "network timeout" } });
    const transportErr = await browseInstitutionalRoster(actor, { offset: 0, includeSummary: true });
    expect(transportErr.students.status).toBe("unavailable");
  });
});
