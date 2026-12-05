"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { onboardIdentity, type LinkState } from "@/app/identity-actions";

export function IdentityLinkForm({ actor }: { actor: string }) {
  const [state, action, pending] = useActionState(onboardIdentity.bind(null, actor), "idle" as LinkState);
  return (
    <form action={action} className="mt-3 space-y-2">
      <input type="hidden" name="confirm_identity" value="yes" readOnly />
      <Button type="submit" variant="outline" isLoading={pending}>
        {pending ? "Checking student identity…" : "Recheck student identity"}
      </Button>
      {pending ? <p role="status" className="text-sm text-dash-muted">Checking your current verified account.</p> :
        state !== "idle" && <p role={state === "unavailable" ? "alert" : "status"} className="text-sm text-dash-muted">
          {state === "not_linked" ? "No student link confirmed. Contact an administrator if this persists." :
            state === "checked" ? "Check completed. Reload if your student status has not updated." :
              "Identity check could not be confirmed. Reload and try again."}
        </p>}
    </form>
  );
}
