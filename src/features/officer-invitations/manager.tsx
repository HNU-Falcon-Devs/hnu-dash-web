"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { normalizedEmail } from "@/app/organizations/[id]/membership-contract";
import { cancelStaffInvitation, issueStaffInvitation, listInvitableEvents, listStaffInvitations, type IssueInput } from "./actions";
import { validInvitationInput, type EventChoice, type Invitation, type IssueResult } from "./contract";

const fieldClass = "dash-focus w-full rounded-lg border border-dash-control bg-dash-surface px-3 py-2 text-sm text-foreground";
type Mode = "edit" | "review" | "pending" | "retry" | "reconcile" | "done";

const description: Record<string, string> = {
  pending_conflict: "Another pending invitation already exists for this email and organization. Inspect the list before taking another action.",
  invalid_input: "The invitation was rejected. Review the email and selected events.",
  request_mismatch: "This request no longer matches the original intent. Reconcile the existing invitation.",
  request_not_replayable: "The original invitation is no longer replayable. Its outcome is unconfirmed here; inspect the invitation history before creating another.",
  rate_limited: "Invitation rate limit reached.",
  busy: "The Backend is busy. Retry the exact request.",
  unknown: "The submission outcome could not be confirmed. Retry the exact request or reconcile before doing anything else.",
};

export function InvitationManager({ organizationId, organizationName }: {
  organizationId: string; organizationName: string;
}) {
  const [email, setEmail] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [events, setEvents] = useState<EventChoice[]>([]);
  const [eventAvailable, setEventAvailable] = useState(false);
  const [items, setItems] = useState<Invitation[]>([]);
  const [listAvailable, setListAvailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [mode, setMode] = useState<Mode>("edit");
  const [attempt, setAttempt] = useState<IssueInput | null>(null);
  const [message, setMessage] = useState("");
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [cancelPendingId, setCancelPendingId] = useState<string | null>(null);
  const cancelPendingRef = useRef<string | null>(null);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [ack, setAck] = useState(false);
  const busy = useRef(false);
  const live = useRef(true);

  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      const result = await listInvitableEvents(organizationId).catch(() => ({ status: "unavailable" as const }));
      if (!active) return;
      setEventAvailable(result.status === "ok");
      setEvents(result.status === "ok" ? result.items : []);
    })();
    return () => { active = false; };
  }, [organizationId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      setLoading(true);
      const result = await listStaffInvitations(organizationId, page).catch(() => ({ status: "unavailable" as const }));
      if (!active) return;
      setListAvailable(result.status === "ok");
      setItems(result.status === "ok" ? result.items : []);
      setLoading(false);
      // Do not confirm cancellation unless authorized history contains its exact terminal ID.
      const pendingId = cancelPendingRef.current;
      if (result.status === "ok" && pendingId) {
        const entry = result.items.find(item => item.invitationId === pendingId);
        if (entry && entry.status !== "pending") {
          cancelPendingRef.current = null;
          setCancelPendingId(null);
          setMessage(entry.status === "cancelled"
            ? "Cancellation confirmed from invitation history."
            : entry.status === "activated"
              ? "Invitation activated before cancellation. Existing Staff access remains; use direct membership management to revoke it if needed."
              : `Invitation is ${entry.status}; cancellation was not confirmed. See invitation history.`);
        } else {
          setMessage(`Cancellation remains unconfirmed for invitation ${pendingId}. Refresh history or explicitly retry cancellation.`);
        }
      }
    })();
    return () => { active = false; };
  }, [organizationId, page, revision]);

  const recipient = normalizedEmail(email);
  const valid = recipient !== null && validInvitationInput(recipient, selected);
  const refresh = () => setRevision(x => x + 1);
  const cancellationUnresolved = cancelPendingId !== null;

  async function submit(input: IssueInput) {
    if (busy.current) return;
    busy.current = true;
    setMode("pending"); setMessage("");
    try {
      const result: IssueResult = await issueStaffInvitation(input).catch(() => ({ status: "unknown" as const }));
      if (!live.current) return;
      refresh();
      if (result.status === "pending") {
        setMode("done");
        setMessage("Invitation recorded. It will activate after the recipient signs in with their verified HNU Google account.");
        setAttempt(null);
        return;
      }
      setAck(false);
      setMessage(result.status === "rate_limited"
        ? description.rate_limited + " Wait at least " + result.retryAfter + " seconds before retrying this exact request."
        : description[result.status] ?? description.unknown);
      if (result.status === "busy" || result.status === "rate_limited" || result.status === "unknown") setMode("retry");
      else setMode("reconcile");
    } finally {
      busy.current = false;
    }
  }

  function review(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || mode !== "edit" || !valid) return;
    setMode("review"); setMessage(""); setAck(false);
  }

  function startRequest() {
    if (!valid || !ack || mode !== "review" || busy.current || !recipient) return;
    const input = { organizationId, requestId: crypto.randomUUID(), email: recipient, eventIds: [...selected].sort() };
    setAttempt(input);
    void submit(input);
  }

  function reset() {
    setEmail(""); setSelected([]); setAck(false); setAttempt(null); setMessage(""); setMode("edit");
  }

  async function cancel(id: string) {
    if (busy.current || cancelBusy || cancelPendingRef.current !== null || cancelId !== id) return;
    setCancelBusy(true);
    // Preserve the exact target across transport ambiguity and failed history refresh.
    cancelPendingRef.current = id;
    setCancelPendingId(id);
    try {
      const result = await cancelStaffInvitation(organizationId, id).catch(() => ({ status: "unknown" as const }));
      if (!live.current) return;
      setMessage(result.status === "ok"
        ? `Cancellation response received for invitation ${id}. Verifying its terminal state in authorized history.`
        : `Cancellation outcome unconfirmed for invitation ${id}. Refresh history; never assume a grant was revoked.`);
      refresh();
    } finally { setCancelId(null); setCancelBusy(false); }
  }

  return <div className="space-y-5">
    <p className="text-sm text-dash-muted">Invite an officer before their account exists. The Backend grants Staff access only after verified Google sign-in. Invitations expire after 14 days; existing direct assignment remains available above.</p>
    <form aria-label="Invite Staff officer" className="space-y-3" onSubmit={review}>
      <fieldset disabled={mode !== "edit"} className="space-y-3">
        <div>
          <label htmlFor="invite-email" className="mb-1 block text-sm font-medium">HNU email address</label>
          <input id="invite-email" required type="email" inputMode="email" autoComplete="off" spellCheck={false}
            value={email} onChange={event => setEmail(event.target.value)} maxLength={254} className={fieldClass} />
        </div>
        <fieldset className="space-y-2 rounded-lg border border-dash-control p-3">
          <legend className="px-1 text-sm font-medium">Optional event assignments</legend>
          {!eventAvailable ? <p className="text-xs text-dash-muted">Event choices are unavailable. You can still invite Staff without event assignments.</p>
            : events.length === 0 ? <p className="text-xs text-dash-muted">No eligible event choices are visible.</p>
            : <div className="max-h-48 space-y-2 overflow-y-auto">
              {events.map(item => <label key={item.id} className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1" checked={selected.includes(item.id)}
                  onChange={event => setSelected(old => event.target.checked
                    ? [...old, item.id] : old.filter(id => id !== item.id))} />
                <span>{item.title} <span className="text-xs text-dash-muted">({item.state})</span></span>
              </label>)}
            </div>}
          <p className="text-xs text-dash-muted">The Backend rechecks each selected event before issuing and activating the invitation. Up to 32 events per invitation.</p>
        </fieldset>
        <Button type="submit" disabled={!valid || selected.length > 32}>Review invitation</Button>
      </fieldset>
    </form>
    {mode === "review" && recipient && <div className="space-y-3 rounded-lg border border-dash-control p-3">
      <p className="text-sm">Invite <strong>{recipient}</strong> as Staff in <strong>{organizationName}</strong>.</p>
      <p className="text-sm">Event assignments: {selected.length === 0 ? "None" : events.filter(e => selected.includes(e.id)).map(e => e.title).join(", ")}</p>
      <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={ack} onChange={event => setAck(event.target.checked)} />I confirm this recipient and the selected events.</label>
      <Button type="button" disabled={!ack} onClick={startRequest}>Confirm invitation</Button>{" "}
      <Button variant="outline" type="button" onClick={() => setMode("edit")}>Edit</Button>
    </div>}
    {mode === "pending" && <p role="status" className="text-sm">Submitting the confirmed invitation…</p>}
    {message && <p role={mode === "done" ? "status" : "alert"} className="text-sm">{message}</p>}
    {mode === "retry" && attempt && <div className="flex flex-wrap gap-2">
      <Button type="button" onClick={() => void submit(attempt)}>Retry exact request</Button>
      <Button type="button" variant="outline" onClick={() => { setMode("reconcile"); refresh(); }}>Reconcile manually</Button>
    </div>}
    {mode === "reconcile" && <div className="space-y-2">
      <p className="text-sm">Inspect the list and confirm the prior outcome before creating a different invitation. A new request is never issued automatically.</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ack} onChange={event => setAck(event.target.checked)} />I have reconciled the previous attempt.</label>
      <Button type="button" variant="outline" disabled={!ack} onClick={reset}>Start a new invitation</Button>
    </div>}
    {mode === "done" && <Button type="button" variant="outline" onClick={reset}>Invite another officer</Button>}

    <div className="space-y-3 border-t border-dash-control pt-4">
      {cancelPendingId && <p role="alert" className="break-all text-sm">Cancellation is not yet confirmed for invitation {cancelPendingId}. Refresh authorized history to verify its outcome.</p>}
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-base font-semibold">Invitation history</h3>
        <Button type="button" size="sm" variant="outline" onClick={refresh}>Refresh</Button>
      </div>
      {loading ? <p role="status" className="text-sm">Loading invitations…</p> :
        !listAvailable ? <p role="status" className="text-sm">Invitation history unavailable. Refresh to try again.</p> :
        items.length === 0 ? <p className="text-sm text-dash-muted">No invitations on this page.</p> :
        <ul className="divide-y divide-dash-control" aria-label="Staff invitations">
          {items.map(item => <li key={item.invitationId} className="space-y-2 py-3">
            <div className="flex flex-wrap justify-between gap-2 text-sm">
              <span className="break-all font-medium">{item.email ?? "Recipient withheld after resolution"}</span>
              <span className="capitalize">{item.status}</span>
            </div>
            <p className="text-xs text-dash-muted">Issued {new Date(item.issuedAt).toLocaleString()} · Expires {new Date(item.expiresAt).toLocaleString()} · {item.eventIds.length} event(s)</p>
            {item.failure && <p className="text-xs">Outcome: {item.failure.replaceAll("_", " ")}</p>}
            {item.status === "pending" && <div className="flex flex-wrap items-center gap-2">
              {cancelId === item.invitationId ? <>
                <span className="text-sm">Cancel this pending invitation?</span>
                <Button type="button" size="sm" variant="danger" disabled={cancelBusy || cancellationUnresolved} onClick={() => void cancel(item.invitationId)}>Confirm cancellation</Button>
                <Button type="button" size="sm" variant="outline" disabled={cancelBusy || cancellationUnresolved} onClick={() => setCancelId(null)}>Keep</Button>
              </> : <Button type="button" size="sm" variant="outline" disabled={cancelBusy || cancellationUnresolved} onClick={() => { if (cancelPendingRef.current !== null || cancelBusy) return; setCancelId(item.invitationId); }}>Cancel invitation</Button>}
            </div>}
          </li>)}
        </ul>}
      <nav aria-label="Invitation pages" className="flex items-center gap-3">
        <Button type="button" size="sm" variant="outline" disabled={page === 0 || loading} onClick={() => setPage(p => p - 1)}>Previous</Button>
        <span className="text-xs">Page {page + 1}</span>
        <Button type="button" size="sm" variant="outline" disabled={loading || !listAvailable || items.length < 50 || page >= 100} onClick={() => setPage(p => p + 1)}>Next</Button>
      </nav>
    </div>
  </div>;
}
