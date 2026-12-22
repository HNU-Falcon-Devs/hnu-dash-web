import { describe, expect, it, vi } from "vitest";
import {
  normalizeRosterSearch,
  parseInstitutionalStudents,
  parsePopulationSummary,
  readInstitutionalStudents,
  readPopulationSummary,
} from "./institutional-roster";

const ORG_ID = "00000000-0000-4000-8000-000000000010";

describe("institutional roster contracts", () => {
  it("normalizes literal search strings with Unicode code point and byte semantics", () => {
    expect(normalizeRosterSearch(null)).toEqual({ ok: true, value: null });
    expect(normalizeRosterSearch("   \t\r\n  ")).toEqual({ ok: true, value: null });
    expect(normalizeRosterSearch("  2024_%\\001  ")).toEqual({ ok: true, value: "2024_%\\001" });
    // 160 ASCII chars pass; 161 fail
    expect(normalizeRosterSearch("a".repeat(160))).toEqual({ ok: true, value: "a".repeat(160) });
    expect(normalizeRosterSearch("a".repeat(161))).toEqual({ ok: false });
    // Supplementary Unicode: 😀 is 2 UTF-16 code units, 1 Unicode code point, 4 UTF-8 bytes
    const emoji160 = "😀".repeat(160);
    expect(emoji160.length).toBe(320); // exceeds UTF-16 length 160, but equals 160 code points / 640 bytes
    expect(normalizeRosterSearch(`  ${emoji160}  `)).toEqual({ ok: true, value: emoji160 });
    expect(normalizeRosterSearch("😀".repeat(161))).toEqual({ ok: false });
    // Exceeds 1,024 UTF-8 bytes even if trimmed chars <= 160
    expect(normalizeRosterSearch(" ".repeat(1025))).toEqual({ ok: false });
    expect(normalizeRosterSearch(" ".repeat(900) + "a".repeat(125))).toEqual({ ok: false });
  });

  it("parses valid institutional student pages and rejects raw email or unsorted payloads", () => {
    const valid = {
      total: 2,
      items: [
        { student_id: "2024-0001", full_name: "Alice Reyes", program_code: "BSCS", year_level: 1, active: true, has_institutional_email: true },
        { student_id: "2024-0002", full_name: "Ben Cruz", program_code: "BSIT", year_level: 2, active: false, has_institutional_email: false },
      ],
    };
    expect(parseInstitutionalStudents(valid, 50, 0)).toEqual(valid);

    // Rejects raw institutional_email exposure
    expect(parseInstitutionalStudents({
      total: 1,
      items: [{ ...valid.items[0], institutional_email: "alice@hnu.edu.ph" }],
    }, 50, 0)).toBeNull();

    // Rejects unsorted items
    expect(parseInstitutionalStudents({
      total: 2,
      items: [valid.items[1], valid.items[0]],
    }, 50, 0)).toBeNull();

    // Rejects mismatched page length
    expect(parseInstitutionalStudents({ total: 2, items: [valid.items[0]] }, 50, 0)).toBeNull();
  });

  it("parses institutional and organization population summaries with zero-active pair rules", () => {
    const inst = {
      organization_id: null,
      active_student_count: 45,
      total_pairs: 2,
      pairs: [
        { program_code: "BSCS", year_level: 1, active_student_count: 30 },
        { program_code: "BSIT", year_level: 2, active_student_count: 15 },
      ],
    };
    expect(parsePopulationSummary(inst, null, 200, 0)).toEqual(inst);

    // Institutional scope forbids 0-active pairs
    expect(parsePopulationSummary({
      organization_id: null,
      active_student_count: 0,
      total_pairs: 1,
      pairs: [{ program_code: "BSCS", year_level: 1, active_student_count: 0 }],
    }, null, 200, 0)).toBeNull();

    // Organization scope preserves configured 0-active pairs
    const org = {
      organization_id: ORG_ID,
      active_student_count: 12,
      total_pairs: 2,
      pairs: [
        { program_code: "BSCS", year_level: 1, active_student_count: 0 },
        { program_code: "BSIT", year_level: 2, active_student_count: 12 },
      ],
    };
    expect(parsePopulationSummary(org, ORG_ID, 200, 0)).toEqual(org);

    // Rejects scope mismatch
    expect(parsePopulationSummary(org, null, 200, 0)).toBeNull();
  });

  it("calls list_institutional_students_v1 and maps 42501 / errors without faking empty rosters", async () => {
    const rpc = vi.fn().mockResolvedValueOnce({
      data: {
        total: 1,
        items: [{ student_id: "2024-0001", full_name: "Alice Reyes", program_code: "BSCS", year_level: 1, active: true, has_institutional_email: true }],
      },
      error: null,
    });
    const ok = await readInstitutionalStudents({ rpc }, { search: "  Alice ", programCode: "BSCS", yearLevel: 1, active: true, limit: 50, offset: 0 });
    expect(ok.status).toBe("ok");
    expect(rpc).toHaveBeenCalledWith("list_institutional_students_v1", {
      p_search: "Alice",
      p_program_code: "BSCS",
      p_year_level: 1,
      p_active: true,
      p_limit: 50,
      p_offset: 0,
    });

    rpc.mockResolvedValueOnce({ data: null, error: { code: "42501", message: "Roster unavailable" } });
    const denied = await readInstitutionalStudents({ rpc });
    expect(denied.status).toBe("denied");

    rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "function not found" } });
    const missing = await readInstitutionalStudents({ rpc });
    expect(missing.status).toBe("unavailable");
  });

  it("paginates get_student_population_summary_v1 across multiple pages cleanly", async () => {
    const page1Pairs = Array.from({ length: 200 }, (_, i) => ({
      program_code: `P${String(Math.floor(i / 6)).padStart(2, "0")}`,
      year_level: (i % 6) + 1,
      active_student_count: 5,
    }));
    const page2Pairs = [{ program_code: "Z99", year_level: 1, active_student_count: 3 }];
    const rpc = vi.fn()
      .mockResolvedValueOnce({
        data: { organization_id: null, active_student_count: 1003, total_pairs: 201, pairs: page1Pairs },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { organization_id: null, active_student_count: 1003, total_pairs: 201, pairs: page2Pairs },
        error: null,
      });

    const result = await readPopulationSummary({ rpc }, null);
    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.data.pairs).toHaveLength(201);
      expect(result.data.active_student_count).toBe(1003);
    }
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("rejects duplicate, overlapping, out-of-order, or sum-mismatched population summary pages", async () => {
    const page1Pairs = Array.from({ length: 200 }, (_, i) => ({
      program_code: `P${String(Math.floor(i / 6)).padStart(2, "0")}`,
      year_level: (i % 6) + 1,
      active_student_count: 5,
    }));
    const lastOfPage1 = page1Pairs[page1Pairs.length - 1];

    // Duplicate last pair across page boundary with identical total_pairs
    const duplicateRpc = vi.fn()
      .mockResolvedValueOnce({
        data: { organization_id: null, active_student_count: 1005, total_pairs: 201, pairs: page1Pairs },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { organization_id: null, active_student_count: 1005, total_pairs: 201, pairs: [lastOfPage1] },
        error: null,
      });
    expect((await readPopulationSummary({ rpc: duplicateRpc }, null)).status).toBe("unavailable");

    // Out-of-order pair across page boundary
    const outOfOrderRpc = vi.fn()
      .mockResolvedValueOnce({
        data: { organization_id: null, active_student_count: 1005, total_pairs: 201, pairs: page1Pairs },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { organization_id: null, active_student_count: 1005, total_pairs: 201, pairs: [{ program_code: "A01", year_level: 1, active_student_count: 5 }] },
        error: null,
      });
    expect((await readPopulationSummary({ rpc: outOfOrderRpc }, null)).status).toBe("unavailable");

    // Sum of active_student_count inconsistent with reported total
    const badSumRpc = vi.fn()
      .mockResolvedValueOnce({
        data: { organization_id: null, active_student_count: 9999, total_pairs: 201, pairs: page1Pairs },
        error: null,
      })
      .mockResolvedValueOnce({
        data: { organization_id: null, active_student_count: 9999, total_pairs: 201, pairs: [{ program_code: "Z99", year_level: 1, active_student_count: 3 }] },
        error: null,
      });
    expect((await readPopulationSummary({ rpc: badSumRpc }, null)).status).toBe("unavailable");
  });
});
