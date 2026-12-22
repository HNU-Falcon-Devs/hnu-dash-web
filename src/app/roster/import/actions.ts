"use server";

import { revalidatePath } from "next/cache";
import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import {
  readInstitutionalStudents,
  readPopulationSummary,
  ROSTER_PAGE_SIZE,
  type InstitutionalStudentPage,
  type InstitutionalStudentQuery,
  type PopulationSummary,
  type RosterReadResult,
} from "@/lib/institutional-roster";
import { MAX_CSV_BYTES, validateRosterRows } from "./roster-csv";

export type ImportState = {
  status: "idle" | "success" | "error" | "unconfirmed";
  message: string;
  importedCount?: number;
};

export type RosterBrowseResponse = {
  actor: string;
  students: RosterReadResult<InstitutionalStudentPage>;
  summary?: RosterReadResult<PopulationSummary>;
};

export async function browseInstitutionalRoster(
  expectedActor: string,
  query: InstitutionalStudentQuery & { includeSummary?: boolean },
): Promise<RosterBrowseResponse> {
  try {
    const auth = await getVerifiedSession();
    if (auth.status !== "authenticated" || auth.actor !== expectedActor) {
      const denied = {
        status: "denied" as const,
        message: "Your verified HNU session changed or is not authorized. Reload and sign in again.",
      };
      return { actor: expectedActor, students: denied, summary: denied };
    }
    const { data: isAdmin, error: roleError } = await auth.client.rpc("is_platform_admin");
    if (!await sameVerifiedSession(auth)) {
      const denied = {
        status: "denied" as const,
        message: "Your account session changed or could not be verified. Reload and sign in again.",
      };
      return { actor: expectedActor, students: denied, summary: denied };
    }
    if (roleError) {
      if (roleError.code === "42501") {
        const denied = {
          status: "denied" as const,
          message: "Only verified platform administrators can browse the institutional student roster.",
        };
        return { actor: auth.actor, students: denied, summary: denied };
      }
      return {
        actor: auth.actor,
        students: { status: "unavailable", message: "Could not verify administrator permissions. Please retry." },
      };
    }
    if (isAdmin !== true) {
      const denied = {
        status: "denied" as const,
        message: "Only verified platform administrators can browse the institutional student roster.",
      };
      return { actor: auth.actor, students: denied, summary: denied };
    }

    const limit = query.limit ?? ROSTER_PAGE_SIZE;
    const offset = query.offset ?? 0;
    const [students, summary] = await Promise.all([
      readInstitutionalStudents(auth.client, {
        search: query.search ?? null,
        programCode: query.programCode ?? null,
        yearLevel: query.yearLevel ?? null,
        active: query.active ?? null,
        limit,
        offset,
      }),
      query.includeSummary ? readPopulationSummary(auth.client, null) : Promise.resolve(undefined),
    ]);

    if (!await sameVerifiedSession(auth)) {
      const denied = {
        status: "denied" as const,
        message: "Your account session changed while loading the roster. Reload before retrying.",
      };
      return { actor: expectedActor, students: denied, summary: denied };
    }

    if (students.status === "denied" || summary?.status === "denied") {
      const denied = students.status === "denied"
        ? students
        : (summary as Extract<RosterReadResult<PopulationSummary>, { status: "denied" }>);
      return { actor: auth.actor, students: denied, summary: denied };
    }

    return { actor: auth.actor, students, summary };
  } catch {
    return {
      actor: expectedActor,
      students: { status: "unavailable", message: "Institutional student directory is currently unavailable. Please retry." },
    };
  }
}

export async function importRoster(
  _previous: ImportState, formData: FormData,
): Promise<ImportState> {
  let dispatched = false;
  try {
    // Recheck at submission time. The database RPC independently enforces admin access.
    const auth = await getVerifiedSession();
    if (auth.status !== "authenticated") {
      return { status: "error", message: "Your verified HNU session is not authorized. Sign in again." };
    }
    if (formData.get("expected_actor") !== auth.actor) {
      return { status: "error", message: "Your account changed. Reload the import page and review the file again." };
    }
    const supabase = auth.client;
    const { data: isAdmin, error: roleError } = await supabase.rpc("is_platform_admin");
    if (roleError) {
      return { status: "error", message: "Could not verify administrator permissions. Try again." };
    }
    if (isAdmin !== true) {
      return { status: "error", message: "Only platform administrators can import students." };
    }
    if (formData.get("confirm_import") !== "yes") {
      return { status: "error", message: "Confirm that the preview is correct before importing." };
    }

    const serialized = formData.get("rows");
    if (typeof serialized !== "string" || new TextEncoder().encode(serialized).length > MAX_CSV_BYTES) {
      return { status: "error", message: "Invalid or oversized roster submission." };
    }

    let decoded: unknown;
    try { decoded = JSON.parse(serialized); }
    catch { return { status: "error", message: "Invalid roster submission." }; }
    const validation = validateRosterRows(decoded);
    if (validation.errors.length) {
      return { status: "error", message: "Roster validation failed. Correct the CSV and preview it again." };
    }

    if (!await sameVerifiedSession(auth)) {
      return { status: "error", message: "Your session changed or could not be verified. Reload the import page." };
    }
    dispatched = true;
    const { data, error } = await supabase.rpc("import_student_identities", { rows: validation.rows });
    if (!await sameVerifiedSession(auth)) {
      return {
        status: "unconfirmed",
        message: "Import outcome unconfirmed for this session. Refresh and verify the institutional roster before retrying.",
      };
    }
    if (error) {
      if (error.code === "42501") {
        return { status: "error", message: "The Backend denied this import. Check administrator access." };
      }
      if (error.code === "22023" || error.code === "23505" || error.code === "23514") {
        return { status: "error", message: "The Backend rejected the roster batch (invalid data or identity conflict). No partial import was committed." };
      }
      return {
        status: "unconfirmed",
        message: "Import outcome unconfirmed. The Backend did not confirm whether this batch committed. Refresh and verify the institutional roster before retrying.",
      };
    }
    if (typeof data !== "number" || !Number.isInteger(data) ||
        data !== validation.rows.length) {
      return {
        status: "unconfirmed",
        message: "Import outcome unconfirmed (unexpected Backend import count). Refresh and verify the institutional roster before retrying.",
      };
    }

    try { revalidatePath("/roster/import"); } catch { /* unit test environment without request store */ }
    return { status: "success", message: `Backend confirmed ${data} student records imported or updated.`,
      importedCount: data };
  } catch {
    if (dispatched) {
      return {
        status: "unconfirmed",
        message: "Import outcome unconfirmed due to a network or server interruption. Refresh and verify the institutional roster before retrying.",
      };
    }
    return { status: "error", message: "Import failed. Please try again." };
  }
}
