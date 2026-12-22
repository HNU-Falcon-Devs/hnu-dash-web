"use client";

import { useEffect, useSyncExternalStore } from "react";
import { importRoster, type ImportState } from "./actions";

export type ImportLifecyclePhase = "pending" | "unconfirmed";

export type ImportLifecycleRecord = {
  actor: string;
  phase: ImportLifecyclePhase;
  token: string;
  batchSize: number;
  recordedAt: string;
  message: string;
};

const STORAGE_PREFIX = "dash:roster:import:unconfirmed:";
const LIFECYCLE_EVENT = "dash-roster-import-lifecycle";

// Module-scoped same-tab state survives React component unmounts and Next.js
// App Router client navigations, and remains active even when sessionStorage is unavailable.
const memoryRecords = new Map<string, ImportLifecycleRecord>();
const activeTokens = new Map<string, string>();
const listeners = new Set<() => void>();

function storageKey(actor: string) {
  return `${STORAGE_PREFIX}${actor}`;
}

function emitChange() {
  for (const listener of listeners) listener();
  if (typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event(LIFECYCLE_EVENT));
    } catch { /* ignore */ }
  }
}

function serializeMinimal(record: ImportLifecycleRecord): string {
  const minimal: ImportLifecycleRecord = {
    actor: record.actor,
    phase: record.phase,
    token: record.token,
    batchSize: record.batchSize,
    recordedAt: record.recordedAt,
    message: record.message,
  };
  return JSON.stringify(minimal);
}

function writeStorage(actor: string, record: ImportLifecycleRecord | null) {
  if (typeof window === "undefined") return;
  try {
    if (record === null) {
      window.sessionStorage.removeItem(storageKey(actor));
    } else {
      window.sessionStorage.setItem(storageKey(actor), serializeMinimal(record));
    }
  } catch { /* storage unavailable; in-memory state still enforces the same-tab fence */ }
}

function parseRawRecord(
  raw: string | null,
  expectedActor: string,
): { record: ImportLifecycleRecord; needsRewrite: boolean } | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed) ||
      parsed.actor !== expectedActor ||
      typeof parsed.batchSize !== "number" ||
      !Number.isInteger(parsed.batchSize) ||
      parsed.batchSize <= 0 ||
      typeof parsed.recordedAt !== "string" ||
      typeof parsed.message !== "string"
    ) {
      return null;
    }

    const keys = Object.keys(parsed);
    const hasExtraKeys = keys.some(
      k => !["actor", "phase", "token", "batchSize", "recordedAt", "message"].includes(k),
    );
    const rawPhase = parsed.phase;
    const rawToken = typeof parsed.token === "string" && parsed.token.length > 0 ? parsed.token : "legacy";

    let phase: ImportLifecyclePhase;
    let message = parsed.message;
    let promoted = false;

    if (rawPhase === "pending") {
      // A persisted "pending" record whose token is not live in this tab's runtime
      // means the page reloaded or the runtime was interrupted before settlement.
      if (activeTokens.get(expectedActor) === rawToken) {
        phase = "pending";
      } else {
        phase = "unconfirmed";
        promoted = true;
        message =
          "Previous import was interrupted before confirmation. Do not resubmit until an authorized administrator reconciles the batch.";
      }
    } else {
      phase = "unconfirmed";
    }

    const record: ImportLifecycleRecord = {
      actor: expectedActor,
      phase,
      token: rawToken,
      batchSize: parsed.batchSize,
      recordedAt: parsed.recordedAt,
      message,
    };

    const needsRewrite = hasExtraKeys || rawPhase !== phase || typeof parsed.token !== "string" || promoted;
    return { record, needsRewrite };
  } catch {
    return null;
  }
}

export function getImportLifecycleRecord(actor: string): ImportLifecycleRecord | null {
  const inMemory = memoryRecords.get(actor);
  if (inMemory) return inMemory;
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(storageKey(actor));
    const parsed = parseRawRecord(raw, actor);
    return parsed ? parsed.record : null;
  } catch {
    return null;
  }
}

/**
 * Scrubs any legacy or extra fields (such as user-supplied fileName) from
 * sessionStorage and promotes orphaned pending markers to unconfirmed holds.
 */
export function sanitizeImportLifecycleStorage(actor: string): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.sessionStorage.getItem(storageKey(actor));
    if (!raw) return;
    const parsed = parseRawRecord(raw, actor);
    if (!parsed) {
      window.sessionStorage.removeItem(storageKey(actor));
      return;
    }
    if (parsed.needsRewrite) {
      writeStorage(actor, parsed.record);
      if (!memoryRecords.has(actor)) {
        memoryRecords.set(actor, parsed.record);
      }
      emitChange();
    }
  } catch { /* ignore storage errors */ }
}

function subscribeLifecycle(listener: () => void) {
  listeners.add(listener);
  if (typeof window !== "undefined") {
    window.addEventListener("storage", listener);
    window.addEventListener(LIFECYCLE_EVENT, listener);
  }
  return () => {
    listeners.delete(listener);
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", listener);
      window.removeEventListener(LIFECYCLE_EVENT, listener);
    }
  };
}

// Cache serialized snapshot string for useSyncExternalStore referential stability.
function readSnapshotString(actor: string): string {
  const rec = getImportLifecycleRecord(actor);
  return rec ? serializeMinimal(rec) : "";
}

export function useImportLifecycle(actor: string): ImportLifecycleRecord | null {
  const snapshot = useSyncExternalStore(
    subscribeLifecycle,
    () => readSnapshotString(actor),
    () => "",
  );

  useEffect(() => {
    sanitizeImportLifecycleStorage(actor);
  }, [actor]);

  if (!snapshot) return null;
  return parseRawRecord(snapshot, actor)?.record ?? null;
}

export function clearUnconfirmedImportHold(actor: string): boolean {
  const current = getImportLifecycleRecord(actor);
  if (!current || current.phase !== "unconfirmed") return false;
  if (activeTokens.has(actor)) return false;
  memoryRecords.delete(actor);
  writeStorage(actor, null);
  emitChange();
  return true;
}

/**
 * Acquires the same-tab actor-scoped pending fence synchronously BEFORE
 * dispatching importRoster, and settles it independently of component mount
 * lifetime so route navigation cannot drop an unresolved outcome or allow a
 * concurrent second write.
 */
export async function executeProtectedRosterImport(
  actor: string,
  batchSize: number,
  prior: ImportState,
  formData: FormData,
): Promise<ImportState> {
  const existing = getImportLifecycleRecord(actor);
  if (existing !== null || activeTokens.has(actor)) {
    return {
      status: existing?.phase === "unconfirmed" ? "unconfirmed" : "error",
      message:
        existing?.phase === "unconfirmed"
          ? existing.message
          : "An import request is already in flight for this account. Wait for it to finish before submitting another batch.",
    };
  }

  const token =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

  const pendingRecord: ImportLifecycleRecord = {
    actor,
    phase: "pending",
    token,
    batchSize: Math.max(1, batchSize),
    recordedAt: new Date().toISOString(),
    message: "Import request is in flight. File replacement and additional submissions are locked until the Backend responds.",
  };

  // Synchronous acquisition BEFORE dispatch.
  activeTokens.set(actor, token);
  memoryRecords.set(actor, pendingRecord);
  writeStorage(actor, pendingRecord);
  emitChange();

  try {
    const result = await importRoster(prior, formData);
    if (activeTokens.get(actor) !== token) {
      return result;
    }

    if (result.status === "success" || result.status === "error") {
      // Definitive terminal outcome: safely release the pending fence.
      activeTokens.delete(actor);
      memoryRecords.delete(actor);
      writeStorage(actor, null);
      emitChange();
      return result;
    }

    // Ambiguous / unconfirmed outcome: transition directly into durable hold.
    const unconfirmedRecord: ImportLifecycleRecord = {
      actor,
      phase: "unconfirmed",
      token,
      batchSize: pendingRecord.batchSize,
      recordedAt: pendingRecord.recordedAt,
      message: result.message,
    };
    memoryRecords.set(actor, unconfirmedRecord);
    writeStorage(actor, unconfirmedRecord);
    activeTokens.delete(actor);
    emitChange();
    return result;
  } catch {
    const message =
      "Import outcome unconfirmed. The response was interrupted before confirmation. Do not resubmit until an authorized administrator reconciles the batch.";
    if (activeTokens.get(actor) === token) {
      const unconfirmedRecord: ImportLifecycleRecord = {
        actor,
        phase: "unconfirmed",
        token,
        batchSize: pendingRecord.batchSize,
        recordedAt: pendingRecord.recordedAt,
        message,
      };
      memoryRecords.set(actor, unconfirmedRecord);
      writeStorage(actor, unconfirmedRecord);
      activeTokens.delete(actor);
      emitChange();
    }
    return { status: "unconfirmed", message };
  }
}

export function resetImportLifecycleForTests() {
  memoryRecords.clear();
  activeTokens.clear();
  emitChange();
}
