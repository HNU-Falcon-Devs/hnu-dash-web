import type { SupabaseClient } from "@supabase/supabase-js";

export const ROSTER_PAGE_SIZE = 50;
export const POPULATION_SUMMARY_PAGE_SIZE = 200;
const MAX_SUMMARY_PAGES = 5;
const PROGRAM_RE = /^[A-Z0-9-]{2,32}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type InstitutionalStudent = {
  student_id: string;
  full_name: string;
  program_code: string;
  year_level: number;
  active: boolean;
  has_institutional_email: boolean;
};

export type InstitutionalStudentPage = {
  total: number;
  items: InstitutionalStudent[];
};

export type InstitutionalStudentQuery = {
  search?: string | null;
  programCode?: string | null;
  yearLevel?: number | null;
  active?: boolean | null;
  limit?: number;
  offset?: number;
};

export type PopulationSummaryPair = {
  program_code: string;
  year_level: number;
  active_student_count: number;
};

export type PopulationSummary = {
  organization_id: string | null;
  active_student_count: number;
  total_pairs: number;
  pairs: PopulationSummaryPair[];
};

export type RosterReadResult<T> =
  | { status: "ok"; data: T }
  | { status: "denied"; message: string }
  | { status: "unavailable"; message: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function hasExactKeys(v: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(v);
  return actual.length === keys.length && keys.every(k => Object.hasOwn(v, k));
}

function isNonNegativeInt(v: unknown): v is number {
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
}

export function isValidProgramCode(v: unknown): v is string {
  return typeof v === "string" && PROGRAM_RE.test(v);
}

export function isValidYearLevel(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 6;
}

export function normalizeRosterSearch(raw: string | null | undefined): { ok: true; value: string | null } | { ok: false } {
  if (raw === null || raw === undefined) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false };
  if (new TextEncoder().encode(raw).length > 1024) return { ok: false };
  const trimmed = raw.replace(/^[ \t\r\n]+|[ \t\r\n]+$/g, "");
  if (trimmed.length === 0) return { ok: true, value: null };
  // PostgreSQL length(text) counts Unicode code points, not UTF-16 code units.
  if (Array.from(trimmed).length > 160) return { ok: false };
  return { ok: true, value: trimmed };
}

export function parseInstitutionalStudents(
  raw: unknown,
  limit: number,
  offset: number,
): InstitutionalStudentPage | null {
  if (!isRecord(raw) || !hasExactKeys(raw, ["total", "items"])) return null;
  if (!isNonNegativeInt(raw.total) || !Array.isArray(raw.items)) return null;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !isNonNegativeInt(offset)) return null;
  const expectedLength = Math.max(0, Math.min(limit, raw.total - offset));
  if (raw.items.length !== expectedLength) return null;

  const items: InstitutionalStudent[] = [];
  for (const entry of raw.items) {
    if (!isRecord(entry) || !hasExactKeys(entry, [
      "student_id",
      "full_name",
      "program_code",
      "year_level",
      "active",
      "has_institutional_email",
    ])) {
      return null;
    }
    if (
      typeof entry.student_id !== "string" || entry.student_id.length === 0 ||
      typeof entry.full_name !== "string" || entry.full_name.length === 0 ||
      !isValidProgramCode(entry.program_code) ||
      !isValidYearLevel(entry.year_level) ||
      typeof entry.active !== "boolean" ||
      typeof entry.has_institutional_email !== "boolean"
    ) {
      return null;
    }
    const prev = items.at(-1);
    if (prev && prev.student_id >= entry.student_id) return null;
    items.push({
      student_id: entry.student_id,
      full_name: entry.full_name,
      program_code: entry.program_code,
      year_level: entry.year_level,
      active: entry.active,
      has_institutional_email: entry.has_institutional_email,
    });
  }
  return { total: raw.total, items };
}

export function parsePopulationSummary(
  raw: unknown,
  expectedOrgId: string | null,
  limit: number,
  offset: number,
): PopulationSummary | null {
  if (!isRecord(raw) || !hasExactKeys(raw, ["organization_id", "active_student_count", "total_pairs", "pairs"])) {
    return null;
  }
  const expectedNormalized = expectedOrgId === null ? null : expectedOrgId.toLowerCase();
  const actualOrg = raw.organization_id === null
    ? null
    : typeof raw.organization_id === "string"
      ? raw.organization_id.toLowerCase()
      : undefined;
  if (actualOrg !== expectedNormalized) return null;
  if (!isNonNegativeInt(raw.active_student_count) || !isNonNegativeInt(raw.total_pairs) || !Array.isArray(raw.pairs)) {
    return null;
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !isNonNegativeInt(offset)) return null;
  const expectedLength = Math.max(0, Math.min(limit, raw.total_pairs - offset));
  if (raw.pairs.length !== expectedLength) return null;

  const pairs: PopulationSummaryPair[] = [];
  for (const entry of raw.pairs) {
    if (!isRecord(entry) || !hasExactKeys(entry, ["program_code", "year_level", "active_student_count"])) {
      return null;
    }
    if (
      !isValidProgramCode(entry.program_code) ||
      !isValidYearLevel(entry.year_level) ||
      !isNonNegativeInt(entry.active_student_count) ||
      (expectedNormalized === null && entry.active_student_count < 1)
    ) {
      return null;
    }
    const prev = pairs.at(-1);
    if (
      prev &&
      (prev.program_code > entry.program_code ||
        (prev.program_code === entry.program_code && prev.year_level >= entry.year_level))
    ) {
      return null;
    }
    pairs.push({
      program_code: entry.program_code,
      year_level: entry.year_level,
      active_student_count: entry.active_student_count,
    });
  }
  return {
    organization_id: expectedNormalized,
    active_student_count: raw.active_student_count,
    total_pairs: raw.total_pairs,
    pairs,
  };
}

export async function readInstitutionalStudents(
  client: Pick<SupabaseClient, "rpc">,
  query: InstitutionalStudentQuery = {},
): Promise<RosterReadResult<InstitutionalStudentPage>> {
  const limit = query.limit ?? ROSTER_PAGE_SIZE;
  const offset = query.offset ?? 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !isNonNegativeInt(offset)) {
    return { status: "unavailable", message: "Invalid roster pagination parameters." };
  }
  const search = normalizeRosterSearch(query.search);
  if (!search.ok) {
    return { status: "unavailable", message: "Search query exceeds the maximum allowed length." };
  }
  const programCode = query.programCode ?? null;
  if (programCode !== null && !isValidProgramCode(programCode)) {
    return { status: "unavailable", message: "Invalid program filter." };
  }
  const yearLevel = query.yearLevel ?? null;
  if (yearLevel !== null && !isValidYearLevel(yearLevel)) {
    return { status: "unavailable", message: "Invalid year level filter." };
  }
  const active = query.active ?? null;
  if (active !== null && typeof active !== "boolean") {
    return { status: "unavailable", message: "Invalid active status filter." };
  }

  try {
    const { data, error } = await client.rpc("list_institutional_students_v1", {
      p_search: search.value,
      p_program_code: programCode,
      p_year_level: yearLevel,
      p_active: active,
      p_limit: limit,
      p_offset: offset,
    });
    if (error) {
      if (error.code === "42501") {
        return { status: "denied", message: "Only verified platform administrators can browse the institutional student roster." };
      }
      if (error.code === "22023") {
        return { status: "unavailable", message: "The roster filter or page request was rejected by the Backend." };
      }
      return { status: "unavailable", message: "Institutional student directory is currently unavailable. Please retry." };
    }
    const parsed = parseInstitutionalStudents(data, limit, offset);
    if (!parsed) {
      return { status: "unavailable", message: "Could not verify the institutional roster response." };
    }
    return { status: "ok", data: parsed };
  } catch {
    return { status: "unavailable", message: "Institutional student directory is currently unavailable. Please retry." };
  }
}

function compareSummaryPairs(a: PopulationSummaryPair, b: PopulationSummaryPair): number {
  if (a.program_code < b.program_code) return -1;
  if (a.program_code > b.program_code) return 1;
  return a.year_level - b.year_level;
}

export async function readPopulationSummary(
  client: Pick<SupabaseClient, "rpc">,
  organizationId: string | null,
): Promise<RosterReadResult<PopulationSummary>> {
  const normalizedOrg = organizationId === null ? null : organizationId.toLowerCase();
  if (normalizedOrg !== null && !UUID_RE.test(normalizedOrg)) {
    return { status: "unavailable", message: "Invalid organization identifier." };
  }

  try {
    const allPairs: PopulationSummaryPair[] = [];
    const seenKeys = new Set<string>();
    let lastPair: PopulationSummaryPair | null = null;
    let totalPairs = 0;
    let totalActiveStudents = 0;
    let sumActiveStudents = 0;

    for (let pageIndex = 0; pageIndex < MAX_SUMMARY_PAGES; pageIndex++) {
      const offset = pageIndex * POPULATION_SUMMARY_PAGE_SIZE;
      const { data, error } = await client.rpc("get_student_population_summary_v1", {
        p_organization_id: normalizedOrg,
        p_limit: POPULATION_SUMMARY_PAGE_SIZE,
        p_offset: offset,
      });
      if (error) {
        if (error.code === "42501") {
          return { status: "denied", message: "Population summary access is denied for this account or organization." };
        }
        return { status: "unavailable", message: "Population summary is currently unavailable. Please retry." };
      }
      const parsed = parsePopulationSummary(data, normalizedOrg, POPULATION_SUMMARY_PAGE_SIZE, offset);
      if (!parsed) {
        return { status: "unavailable", message: "Could not verify the population summary response." };
      }
      if (pageIndex === 0) {
        totalPairs = parsed.total_pairs;
        totalActiveStudents = parsed.active_student_count;
      } else if (parsed.total_pairs !== totalPairs || parsed.active_student_count !== totalActiveStudents) {
        return { status: "unavailable", message: "Population summary changed while loading. Please retry." };
      }
      for (const pair of parsed.pairs) {
        const key = `${pair.program_code}:${pair.year_level}`;
        if ((lastPair !== null && compareSummaryPairs(lastPair, pair) >= 0) || seenKeys.has(key)) {
          return { status: "unavailable", message: "Population summary changed or was inconsistent while loading. Please retry." };
        }
        seenKeys.add(key);
        lastPair = pair;
        sumActiveStudents += pair.active_student_count;
        allPairs.push(pair);
      }
      if (allPairs.length >= totalPairs) break;
      if (parsed.pairs.length === 0) {
        return { status: "unavailable", message: "Population summary returned incomplete pages. Please retry." };
      }
    }

    if (allPairs.length !== totalPairs || sumActiveStudents !== totalActiveStudents) {
      return {
        status: "unavailable",
        message: allPairs.length !== totalPairs
          ? "Population summary exceeded the client page limit or returned incomplete pages."
          : "Population summary counts were inconsistent across pages. Please retry.",
      };
    }

    return {
      status: "ok",
      data: {
        organization_id: normalizedOrg,
        active_student_count: totalActiveStudents,
        total_pairs: totalPairs,
        pairs: allPairs,
      },
    };
  } catch {
    return { status: "unavailable", message: "Population summary is currently unavailable. Please retry." };
  }
}
