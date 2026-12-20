import { readSchedule, type Schedule } from "./event-summaries";
import { getVerifiedSession, sameVerifiedSession, type VerifiedSession } from "@/lib/auth";
import { normalizedEmail } from "@/app/organizations/[id]/membership-contract";
import { isMembershipRole, isUuid } from "@/app/organizations/[id]/validation";

type Student = { student_id: string; full_name: string; program_code: string; year_level: number };
type Role = { organization_id: string; role: "leader" | "staff" };
type Projection = { user_id: string; verified_email: string; student: Student | null; organization_roles: Role[]; platform_admin: boolean };
export type AccountIdentity = {
  actor: string;
  student: Student | null;
  platformAdmin: boolean;
  affiliations: (Role & { name: string | null })[];
};

const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
function student(v: unknown): v is Student {
  return record(v) && exact(v, ["student_id", "full_name", "program_code", "year_level"]) &&
    typeof v.student_id === "string" && /^[A-Za-z0-9-]{1,64}$/.test(v.student_id) &&
    typeof v.full_name === "string" && v.full_name.length > 0 && [...v.full_name].length <= 160 &&
    typeof v.program_code === "string" && /^[A-Z0-9-]{2,32}$/.test(v.program_code) &&
    typeof v.year_level === "number" && Number.isInteger(v.year_level) && v.year_level >= 1 && v.year_level <= 6;
}

/** The projection is accepted only for the verified caller; never resolve a foreign account. */
export function parseIdentity(v: unknown, actor: string, email: string): Projection | null {
  if (!isUuid(actor) || !record(v) || !exact(v, ["user_id", "verified_email", "student", "organization_roles", "platform_admin"]) ||
      v.user_id !== actor || normalizedEmail(email) === null || v.verified_email !== normalizedEmail(email) ||
      (v.student !== null && !student(v.student)) || typeof v.platform_admin !== "boolean" ||
      !Array.isArray(v.organization_roles)) return null;
  const roles: Role[] = [];
  const seen = new Set<string>();
  for (const item of v.organization_roles) {
    if (!record(item) || !exact(item, ["organization_id", "role"]) || !isUuid(item.organization_id) ||
        !isMembershipRole(item.role) || seen.has(item.organization_id.toLowerCase())) return null;
    seen.add(item.organization_id.toLowerCase());
    roles.push({ organization_id: item.organization_id, role: item.role });
  }
  return { user_id: actor, verified_email: v.verified_email as string, student: v.student as Student | null,
    organization_roles: roles, platform_admin: v.platform_admin };
}

type HomeIdentity =
  | Exclude<VerifiedSession, { status: "authenticated" }>
  | { status: "authenticated"; email: string; identity: AccountIdentity | null; schedule?: Schedule };

type Session = Extract<VerifiedSession, {status: "authenticated"}>;

export function displayAccount(projection: Projection, names: ReadonlyMap<string, string>): AccountIdentity {
  return {
    actor: projection.user_id, student: projection.student, platformAdmin: projection.platform_admin,
    affiliations: projection.organization_roles.map(role => ({ ...role, name: names.get(role.organization_id) ?? null })),
  };
}

export async function readAccount(session: Session, verified?: Projection) {
  const { client, actor, email } = session;
  let identity: AccountIdentity | null = null;
  try {
    let projection: Projection | null = verified ?? null;
    if (!projection) {
      const result = await client.rpc("my_account_identity");
      projection = result.error ? null : parseIdentity(result.data, actor, email);
    }
    if (projection && projection.user_id === actor && projection.verified_email === email) {
      const names = new Map<string, string>();
      const ids = projection.organization_roles.map(role => role.organization_id);
      if (ids.length) {
        // Names are presentation only, read through existing scoped organizations RLS.
        try {
          const result = await client.from("organizations").select("id,name").in("id", ids);
          if (!result.error && Array.isArray(result.data)) {
            for (const row of result.data) {
              if (ids.includes(row.id) && typeof row.name === "string" && row.name.length > 0) names.set(row.id, row.name);
            }
          }
        } catch { /* Keep verified roles visible if their display names are unavailable. */ }
      }
      identity = displayAccount(projection, names);
    }
  } catch { /* Unavailable is distinct from an unlinked account. */ }
  return identity;
}

export async function loadHomeIdentity(upcoming = false): Promise<HomeIdentity> {
  const session = await getVerifiedSession();
  if (session.status !== "authenticated") return session;
  const identity = await readAccount(session);
  const schedule = upcoming && identity ? await readSchedule(session.client, identity.affiliations, "upcoming") : undefined;
  if (!await sameVerifiedSession(session)) return { status: "error" };
  return { status: "authenticated", email: session.email, identity, schedule };
}

export async function shellIdentity(scope: Session | string, verified?: Projection) {
  const session = typeof scope === "string" ? await getVerifiedSession() : scope;
  if (session.status !== "authenticated" || (typeof scope === "string" && session.email !== scope)) return null;
  const identity = await readAccount(session, verified);
  return identity && await sameVerifiedSession(session) ? identity : null;
}
