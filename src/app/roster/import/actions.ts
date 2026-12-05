"use server";

import { getVerifiedSession, sameVerifiedSession } from "@/lib/auth";
import { MAX_CSV_BYTES, validateRosterRows } from "./roster-csv";

export type ImportState = {
  status: "idle" | "success" | "error";
  message: string;
  importedCount?: number;
};

export async function importRoster(
  _previous: ImportState, formData: FormData,
): Promise<ImportState> {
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
    const { data, error } = await supabase.rpc("import_student_identities", { rows: validation.rows });
    if (!await sameVerifiedSession(auth)) {
      return { status: "error", message: "Import outcome unconfirmed for this session. Reload and verify before retrying." };
    }
    if (error) {
      if (error.code === "42501") {
        return { status: "error", message: "The Backend denied this import. Check administrator access." };
      }
      if (error.code === "22023" || error.code === "23505" || error.code === "23514") {
        return { status: "error", message: "The Backend rejected the roster batch (invalid data or identity conflict). No partial import was committed." };
      }
      return { status: "error", message: "Import failed. The Backend did not confirm any imported records." };
    }
    if (typeof data !== "number" || !Number.isInteger(data) ||
        data !== validation.rows.length) {
      return { status: "error", message: "Unexpected Backend import count. Verify the result with an administrator." };
    }

    return { status: "success", message: `Backend confirmed ${data} student records imported or updated.`,
      importedCount: data };
  } catch {
    return { status: "error", message: "Import failed. Please try again." };
  }
}
