import { describe, expect, it, vi } from "vitest";
import { readSchedule } from "./event-summaries";

const uuid = (id: number) => "00000000-0000-4000-8000-" + String(id).padStart(12, "0");
const head = { organization_id: uuid(1), role: "leader", name: "Computing" } as const;
const staff = { organization_id: uuid(2), role: "staff", name: "Volunteers" } as const;
function fixture(id: number, org = head.organization_id) {
  return {
    event_id: uuid(id), organization_id: org, title: "Synthetic event " + id,
    policy_version: 2, assigned: false, state: "OPEN",
    starts_at: new Date(Date.UTC(2050, 0, id)).toISOString(),
    ends_at: new Date(Date.UTC(2050, 0, id, 1)).toISOString(),
  };
}
const client = (rpc: ReturnType<typeof vi.fn>) => ({ rpc }) as unknown as Parameters<typeof readSchedule>[0];

describe("organization schedule projection", () => {
  it("merges only future open and draft events, regardless of current assignment", async () => {
    const early = fixture(3, staff.organization_id);
    const late = { ...fixture(4), policy_version: 1, state: "DRAFT" };
    const rpc = vi.fn().mockResolvedValueOnce({ data: [late, { ...fixture(-40000), event_id:uuid(99) }] })
      .mockResolvedValueOnce({ data: [{ ...fixture(7, staff.organization_id), state: "FINALIZED" }, early] });
    expect(await readSchedule(client(rpc), [head, staff], "upcoming")).toEqual({ events: [early, late], unavailable: [] });
    expect(rpc.mock.calls).toEqual([head, staff].map(a => ["list_organization_event_summaries_v1",
      { p_organization_id: a.organization_id, p_limit: 100, p_offset: 0 }]));
  });

  it("continues past a full descending page to find the nearest event", async () => {
    const rpc = vi.fn().mockResolvedValueOnce({ data: Array.from({ length: 100 }, (_, i) => fixture(101 - i)) })
      .mockResolvedValueOnce({ data: [fixture(1)] });
    const result = await readSchedule(client(rpc), [head], "upcoming");
    expect(result.events).toHaveLength(101);
    expect(result.events[0]).toEqual(fixture(1));
    expect(rpc.mock.calls[1][1].p_offset).toBe(100);
  });

  it.each([
    { error: { code: "42501" } }, { data: [fixture(3, staff.organization_id)] },
    { data: [{ ...fixture(3), assigned: "true" }] }, { data: [{ ...fixture(3), extra: true }] },
    { data: [{ ...fixture(3), starts_at: "invalid" }] }, { data: [fixture(3), fixture(3)] },
  ])("discards an invalid organization without losing other scoped results", async response => {
    const visible = fixture(4, staff.organization_id);
    const rpc = vi.fn().mockResolvedValueOnce(response).mockResolvedValueOnce({ data: [visible] });
    expect(await readSchedule(client(rpc), [head, staff])).toEqual({ events: [visible], unavailable: [head.organization_id] });
  });

  it("does not query any organization for an unaffiliated account", async () => {
    const rpc = vi.fn();
    expect(await readSchedule(client(rpc), [])).toEqual({ events: [], unavailable: [] });
    expect(rpc).not.toHaveBeenCalled();
  });
});
