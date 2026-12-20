"use client";

import { useCallback, useState, type ReactNode } from "react";
import { useWorkspaceAppearance } from "@/context/theme-context";
import type { AccountIdentity } from "@/lib/account-identity";
import type { Schedule } from "@/lib/event-summaries";
import { Modal } from "../ui/modal";
import { Account } from "./account";
import { Header, Wordmark } from "./header";
import { Navigation, type Path } from "./navigation";
import { WorkspaceView } from "./workspace-view";

export function AppShell({ userEmail = "", identity, schedule, activePath = "/", org, children }: {
  userEmail?: string; identity?: AccountIdentity | null; schedule?: Schedule;
  activePath?: Path; org?: string; children?: ReactNode;
}) {
  useWorkspaceAppearance(!!userEmail);
  const [panel, setPanel] = useState<"drawer" | "account" | null>(null);
  const close = useCallback(() => setPanel(null), []);
  const words = identity?.student?.full_name.trim().split(/\s+/);
  const initials = (words?.length ? words[0][0] + (words.length > 1 ? words[words.length - 1][0] : "") : userEmail.slice(0, 1)).toUpperCase();

  return <div className="dash-shell">
    <a href="#main-content" className="dash-focus sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-dash-surface focus:p-3">Skip to main content</a>
    <Header initials={initials} panel={panel} open={setPanel} />
    <Modal drawer isOpen={panel === "drawer"} title={<><span aria-hidden="true"><Wordmark /></span><span className="sr-only">HNU DASH navigation</span></>} onClose={close}>
      <Navigation activePath={activePath} identity={identity} org={org} close={close} />
    </Modal>
    <Modal isOpen={panel === "account"} title="HNU DASH Account" onClose={close}>
      <Account identity={identity} email={userEmail} initials={initials} />
    </Modal>
    <main id="main-content" tabIndex={-1}>
      {children ?? <WorkspaceView identity={identity} schedule={schedule} />}
    </main>
  </div>;
}
