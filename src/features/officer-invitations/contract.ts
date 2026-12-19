import { isUuid } from "@/app/organizations/[id]/validation";
import { normalizedEmail } from "@/app/organizations/[id]/membership-contract";

export type Invitation = {
  invitationId: string;
  organizationId: string;
  email: string | null;
  eventIds: string[];
  issuedAt: string;
  expiresAt: string;
  status: "pending" | "activated" | "cancelled" | "expired" | "failed";
  failure: "conflict" | "ineligible" | "authority_lost" | null;
};

export type IssueResult =
  | { status: "pending"; invitation: Invitation }
  | { status: "pending_conflict" | "invalid_input" | "request_mismatch" | "request_not_replayable" | "busy" }
  | { status: "rate_limited"; retryAfter: number }
  | { status: "unknown" };

export type EventChoice = { id: string; title: string; state: "DRAFT" | "OPEN" };

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);
const iso = (value: unknown): value is string =>
  typeof value === "string" && Number.isFinite(Date.parse(value)) && /[zZ]|[+-]\d\d:\d\d$/.test(value);
const failures = ["conflict", "ineligible", "authority_lost"];

export function validInvitationInput(email: string, eventIds: string[]): boolean {
  return normalizedEmail(email) !== null && eventIds.length <= 32 &&
    eventIds.every(isUuid) && new Set(eventIds.map(id => id.toLowerCase())).size === eventIds.length;
}

export function parseInvitation(value: unknown, org: string): Invitation | null {
  if (!record(value) || !isUuid(org) || !isUuid(value.invitation_id) ||
    value.organization_id !== org || value.role !== "staff" ||
    !Array.isArray(value.event_ids) || value.event_ids.length > 32 ||
    !value.event_ids.every(isUuid) ||
    new Set(value.event_ids.map((id: string) => id.toLowerCase())).size !== value.event_ids.length ||
    !iso(value.issued_at) || !iso(value.expires_at) ||
    !["pending", "activated", "cancelled", "expired", "failed"].includes(String(value.status)) ||
    (value.status === "pending" ? normalizedEmail(value.email) === null : value.email !== null) ||
    (value.failure !== null && !failures.includes(String(value.failure)))) return null;
  return { invitationId: value.invitation_id, organizationId: org,
    email: value.status === "pending" ? value.email as string : null,
    eventIds: value.event_ids as string[], issuedAt: value.issued_at, expiresAt: value.expires_at,
    status: value.status as Invitation["status"], failure: value.failure as Invitation["failure"] };
}

export function parseIssue(value: unknown, org: string): IssueResult {
  if (!record(value) || typeof value.status !== "string") return { status: "unknown" };
  if (value.status === "pending") {
    const invitation = parseInvitation(value, org);
    return invitation ? { status: "pending", invitation } : { status: "unknown" };
  }
  if (["pending_conflict", "invalid_input", "request_mismatch", "request_not_replayable", "busy"].includes(value.status)) {
    return { status: value.status as "pending_conflict" | "invalid_input" | "request_mismatch" | "request_not_replayable" | "busy" };
  }
  if (value.status === "rate_limited" && Number.isSafeInteger(value.retry_after_seconds) && (value.retry_after_seconds as number) > 0) {
    return { status: "rate_limited", retryAfter: value.retry_after_seconds as number };
  }
  // No terminal historical result can be treated as a successful issuance replay.
  return { status: "unknown" };
}

export function parseInvitationList(value: unknown, org: string): Invitation[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const items = value.map(item => parseInvitation(item, org));
  return items.every((item): item is Invitation => item !== null) ? items as Invitation[] : null;
}

export function parseEventChoices(value: unknown, org: string): EventChoice[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const items: EventChoice[] = [];
  for (const row of value) {
    if (!record(row) || !isUuid(row.id) || row.organization_id !== org ||
      typeof row.title !== "string" || row.title.length === 0 ||
      (row.state !== "DRAFT" && row.state !== "OPEN")) return null;
    items.push({ id: row.id, title: row.title, state: row.state });
  }
  return items;
}
