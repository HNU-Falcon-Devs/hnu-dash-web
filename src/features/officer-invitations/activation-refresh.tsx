"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { refreshStaffInvitations } from "./activation-action";

export function StaffInvitationRefresh({ actor }: { actor: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const inFlight = useRef(false);

  async function refresh() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage("");
    try {
      const result = await refreshStaffInvitations(actor).catch(() => "retry" as const);
      if (result === "refreshed") {
        router.refresh(); // Authoritative identity and workspace reads must run after activation.
        setMessage("Invitation check finished. Your workspace access is reloading.");
      } else {
        setMessage("Could not confirm the invitation check. Existing access is unchanged. Retry when online.");
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <div className="space-y-2">
    <Button type="button" variant="outline" disabled={busy} onClick={() => void refresh()}>
      {busy ? "Checking invitations…" : "Check pending Staff invitations"}
    </Button>
    {message && <p role="status" className="text-sm text-dash-muted">{message}</p>}
  </div>;
}
