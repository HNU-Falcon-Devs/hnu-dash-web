import { isUuid } from "@/app/organizations/[id]/validation";
import type { VerifiedSession } from "./auth";
import type { AccountIdentity } from "./account-identity";

type Client = Extract<VerifiedSession, { status: "authenticated" }>["client"];
export type Summary = {
  event_id: string;
  organization_id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  state: "DRAFT" | "OPEN" | "SYNCING" | "FINALIZED" | "LOCKED";
  policy_version: 1 | 2;
  assigned: boolean;
};
export type Schedule = { events: Summary[]; unavailable: string[] };

function timestamp(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(value)
    && Number.isFinite(Date.parse(value));
}

function valid(row: unknown, org: string): row is Summary {
  if (!row || typeof row !== "object" || Object.keys(row).length !== 8) return false;
  const e = row as Partial<Summary>;
  return e.organization_id === org && isUuid(e.event_id) &&
    (e.policy_version === 1 || e.policy_version === 2) && typeof e.assigned === "boolean" &&
    typeof e.title === "string" && !!e.title.trim() && typeof e.state === "string" &&
    ["DRAFT", "OPEN", "SYNCING", "FINALIZED", "LOCKED"].includes(e.state) &&
    timestamp(e.starts_at) && timestamp(e.ends_at) && Date.parse(e.ends_at) > Date.parse(e.starts_at);
}

// Display only. An assignment flag never grants access to an operational route.
async function readOrganization(client: Client, org: string, upcomingSince?: number) {
  const rows = new Map<string, Summary>();
  const limit = 100;
  try {
    for (let offset = 0; ; offset += limit) {
      const { data, error } = await client.rpc("list_organization_event_summaries_v1", {
        p_organization_id: org, p_limit: limit, p_offset: offset,
      });
      if (error || !Array.isArray(data) || data.length > limit) return null;
      for (const row of data) {
        if (!valid(row, org) || rows.has(row.event_id)) return null;
        rows.set(row.event_id, row);
      }
      // Backend pages are newest first. Never truncate the nearest future events.
      if (data.length < limit || (upcomingSince !== undefined && Date.parse(data.at(-1).starts_at) < upcomingSince)) break;
    }
    return Array.from(rows.values()).filter(e => upcomingSince === undefined ||
      (Date.parse(e.starts_at) >= upcomingSince && (e.state === "OPEN" || e.state === "DRAFT")));
  } catch {
    return null;
  }
}

export async function readSchedule(client: Client, affiliations: AccountIdentity["affiliations"], range: "all" | "upcoming" = "all"): Promise<Schedule> {
  const events: Summary[] = [];
  const upcomingSince = range === "upcoming" ? Date.now() : undefined;
  const unavailable: string[] = [];
  for (let i = 0; i < affiliations.length; i += 4) {
    const batch = affiliations.slice(i, i + 4);
    const pages = await Promise.all(batch.map(a => readOrganization(client, a.organization_id, upcomingSince)));
    pages.forEach((rows, index) => {
      if (rows === null) unavailable.push(batch[index].organization_id);
      else events.push(...rows);
    });
  }
  events.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at) || a.event_id.localeCompare(b.event_id));
  return { events, unavailable };
}
