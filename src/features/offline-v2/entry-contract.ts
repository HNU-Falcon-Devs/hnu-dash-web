import { bool, count, instant, obj, oneOf, sameTime, student, text, utc, uuid,
  validContext, type FixtureContext, type PlannedWindow } from "./contract";
import type { DraftEventInput } from "@/app/organizations/[id]/events/validation";

export const ENTRY_PAGE_SIZE = 100;
export type EntryState = "DRAFT" | "OPEN" | "SYNCING" | "FINALIZED";
export type EventBase = {
  policy_version: 2; event_id: string; organization_id: string; title: string;
  starts_at: string; ends_at: string; state: EntryState;
  roster_frozen_at: string | null; opened_at: string | null; closed_at: string | null; sync_deadline: string | null;
};
export type EventItem = EventBase & { target_year_levels: number[]; obligation_version?: never };
export type ManagedBase = EventBase & {
  actor_id: string; role: FixtureContext["role"]; checkpoints: PlannedWindow[];
  roster_count: number | null; active_assignment_count: number; prepared_assignment_count: number;
  capabilities: { can_edit: boolean; can_freeze: boolean; can_assign: boolean; can_open: boolean };
};
export type ManagedEvent = ManagedBase & EventItem;
export type CreationIntent = DraftEventInput & { actorId: string; organizationId: string; requestId: string };
export type RosterRow = { student_id: string; student_name: string; program_code: string; year_level: number; frozen_at: string; category?: "regular" | "officer" };

export function routePolicy(value: unknown): 1 | 2 | null {
  return value === undefined || value === "1" ? 1 : value === "2" ? 2 : null;
}
export function entryOffset(value: unknown): number {
  if (typeof value !== "string" || !/^[1-9]\d{0,7}$/.test(value)) return 0;
  const offset = (Number(value) - 1) * ENTRY_PAGE_SIZE;
  return offset <= 2147483647 ? offset : 0;
}
const nullableTime = (v: unknown) => v === null || instant(v);
const bounded = (v: unknown, min: number, max: number): v is string =>
  typeof v === "string" && v.trim() === v && [...v].length >= min && [...v].length <= max;
export function validYears(v: unknown): v is number[] {
  return Array.isArray(v) && v.length >= 1 && v.length <= 6 &&
    v.every((x, i) => Number.isInteger(x) && x >= 1 && x <= 6 && (i === 0 || x > v[i - 1]));
}
export function parseEventBase(value: unknown, org: string): EventBase | null {
  const r = obj(value);
  if (!r || r.policy_version !== 2 || !uuid(r.event_id) || !uuid(org) || r.organization_id !== org ||
    !bounded(r.title, 2, 160) || !instant(r.starts_at) || !instant(r.ends_at) ||
    utc(r.starts_at)! >= utc(r.ends_at)! ||
    !oneOf(r.state, ["DRAFT", "OPEN", "SYNCING", "FINALIZED"]) ||
    ![r.roster_frozen_at,r.opened_at,r.closed_at,r.sync_deadline].every(nullableTime)) return null;
  const e = r as EventBase;
  if (e.state === "DRAFT") {
    if (e.opened_at !== null || e.closed_at !== null || e.sync_deadline !== null) return null;
  } else {
    if (!e.roster_frozen_at || !e.opened_at || utc(e.roster_frozen_at)! > utc(e.opened_at)!) return null;
    if (e.state === "OPEN") {
      if (e.closed_at !== null || e.sync_deadline !== null) return null;
    } else if (!e.closed_at || !e.sync_deadline || utc(e.opened_at)! > utc(e.closed_at)! ||
      utc(e.closed_at)! >= utc(e.sync_deadline)!) return null;
  }
  return e;
}
export function parseEventItem(value: unknown, org: string): EventItem | null {
  const r = obj(value), base = parseEventBase(value, org);
  return r && base && r.obligation_version === undefined && validYears(r.target_year_levels) ? { ...base, target_year_levels: r.target_year_levels } : null;
}
export function parseManagedBase(value: unknown, org: string, event: string, actor: string): ManagedBase | null {
  const r = obj(value), item = parseEventBase(value, org);
  if (!r || !item || item.event_id !== event || !uuid(actor) || r.actor_id !== actor ||
    !oneOf(r.role, ["head", "admin", "head_admin"]) || !Array.isArray(r.checkpoints) ||
    !count(r.active_assignment_count) || !count(r.prepared_assignment_count) ||
    r.prepared_assignment_count > r.active_assignment_count ||
    (item.roster_frozen_at === null ? r.roster_count !== null : !count(r.roster_count) || r.roster_count === 0)) return null;
  const caps = obj(r.capabilities);
  if (!caps || !["can_edit","can_freeze","can_assign","can_open"].every(k => bool(caps[k])) ||
    caps.can_edit !== caps.can_freeze ||
    (caps.can_edit && (item.state !== "DRAFT" || item.roster_frozen_at !== null)) ||
    (caps.can_assign && !["DRAFT","OPEN"].includes(item.state)) ||
    (caps.can_open && (item.state !== "DRAFT" || item.roster_frozen_at === null))) return null;
  const points: PlannedWindow[] = [];
  for (const value of r.checkpoints) {
    const p = obj(value);
    if (!p || !uuid(p.checkpoint_id) || !bounded(p.label,2,80) || !oneOf(p.direction,["IN","OUT"]) ||
      !count(p.sort_order) || p.sort_order > 2147483647 || !instant(p.opens_at) || !instant(p.closes_at) ||
      utc(p.opens_at)! >= utc(p.closes_at)! || utc(p.opens_at)! < utc(item.starts_at)! ||
      utc(p.closes_at)! > utc(item.ends_at)! || points.some(x => x.checkpoint_id === p.checkpoint_id)) return null;
    const prev = points.at(-1);
    if (prev && (prev.sort_order > p.sort_order ||
      (prev.sort_order === p.sort_order && prev.checkpoint_id >= p.checkpoint_id))) return null;
    points.push(p as PlannedWindow);
  }
  if (points.length === 0 && (item.state !== "DRAFT" || item.roster_frozen_at !== null || caps.can_open)) return null;
  return { ...item, actor_id: actor, role: r.role as ManagedBase["role"], checkpoints: points,
    roster_count: r.roster_count as number | null, active_assignment_count: r.active_assignment_count,
    prepared_assignment_count: r.prepared_assignment_count, capabilities: caps as ManagedBase["capabilities"] };
}
export function parseManaged(value: unknown, org: string, event: string, actor: string): ManagedEvent | null {
  const item = parseEventItem(value, org), detail = parseManagedBase(value, org, event, actor);
  return item && detail ? { ...detail, target_year_levels: item.target_year_levels } : null;
}
export function organizerContext(e: ManagedBase & { obligation_version?: 2 }): FixtureContext | null {
  const context: FixtureContext = {
    policy_version: 2, ...(e.obligation_version === 2 ? { obligation_version: 2 as const, roster_count:e.roster_count??undefined } : {}), event_id: e.event_id, organization_id: e.organization_id, actor_id: e.actor_id,
    role: e.role, title: e.title, starts_at: e.starts_at, ends_at: e.ends_at,
    closed_at: e.closed_at, checkpoints: e.checkpoints,
  };
  return e.state !== "DRAFT" && e.roster_frozen_at !== null && validContext(context) ? context : null;
}
export function parseManagedList(value: unknown, org: string, offset: number) {
  const r = obj(value);
  if (!r || r.policy_version !== 2 || r.obligation_version !== undefined || r.organization_id !== org || !bool(r.creation_enabled) ||
    !count(r.total) || !Array.isArray(r.items) || r.items.length !== Math.max(0,Math.min(ENTRY_PAGE_SIZE,r.total-offset))) return null;
  const items: EventItem[] = [];
  for (const v of r.items) {
    const e = parseEventItem(v,org), prev = items.at(-1);
    if (!e || items.some(x => x.event_id === e.event_id) ||
      (prev && (utc(prev.starts_at)! < utc(e.starts_at)! ||
        (sameTime(prev.starts_at,e.starts_at) && prev.event_id >= e.event_id)))) return null;
    items.push(e);
  }
  return { items, total: r.total, creation_enabled: r.creation_enabled };
}
export function parseRoster(value: unknown, event: ManagedEvent, offset: number) {
  const r = obj(value);
  if (!r || r.policy_version !== 2 || r.obligation_version !== undefined || r.event_id !== event.event_id ||
    event.roster_frozen_at === null || !count(r.total) || r.total !== event.roster_count ||
    !Array.isArray(r.items) || r.items.length !== Math.max(0,Math.min(ENTRY_PAGE_SIZE,r.total-offset))) return null;
  const items: RosterRow[] = [];
  for (const v of r.items) {
    const row = obj(v);
    if (!row || !student(row.student_id) || !text(row.student_name) || row.program_code !== "BSIT" ||
      !Number.isInteger(row.year_level) || !event.target_year_levels.includes(row.year_level as number) ||
      !sameTime(row.frozen_at,event.roster_frozen_at) ||
      (items.length > 0 && items[items.length-1].student_id >= row.student_id)) return null;
    items.push(row as RosterRow);
  }
  return { items,total:r.total };
}
export function parseIntent(v: unknown, actor: string, org: string): CreationIntent | null {
  const r = obj(v);
  if (!r || r.obligationVersion !== undefined || !uuid(actor) || !uuid(org) || r.actorId !== actor || r.organizationId !== org ||
    !uuid(r.requestId) || !bounded(r.title,2,160) || !instant(r.startsAt) || !instant(r.endsAt) ||
    utc(r.startsAt)! >= utc(r.endsAt)! || !validYears(r.yearLevels)) return null;
  return { actorId: actor, organizationId: org, requestId:r.requestId, title:r.title,
    startsAt:r.startsAt, endsAt:r.endsAt, yearLevels:r.yearLevels };
}
export function creationReceipt(v: unknown, intent: CreationIntent) {
  const r = obj(v);
  return r && r.policy_version === 2 && r.obligation_version === undefined && r.organization_id === intent.organizationId &&
    r.request_id === intent.requestId && r.created_by === intent.actorId && r.state === "DRAFT" &&
    uuid(r.event_id) && instant(r.created_at) && bool(r.replayed)
    ? { eventId:r.event_id, createdAt:r.created_at, replayed:r.replayed } : null;
}
