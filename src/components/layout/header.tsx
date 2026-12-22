import Link from "next/link";
import { Icon } from "./icon";

export function Wordmark({ asLink = false }: { asLink?: boolean }) {
  const inner = <><span aria-hidden="true" /><span><b>HNU</b> DASH</span></>;
  if (asLink) {
    return <Link href="/" className="dash-wordmark dash-focus rounded-lg px-1 py-0.5">{inner}</Link>;
  }
  return <span className="dash-wordmark">{inner}</span>;
}

export function Header({ initials, panel, collapsed, open, toggleSidebar }: {
  initials: string;
  panel: "drawer" | "account" | null;
  collapsed: boolean;
  open: (panel: "drawer" | "account") => void;
  toggleSidebar: () => void;
}) {
  return <>
    <header className="dash-bar">
      <button type="button" className="dash-bar-btn dash-mobile-trigger dash-focus" aria-label="Open navigation menu" aria-haspopup="dialog"
        aria-expanded={panel === "drawer"} onClick={() => open("drawer")}><Icon name="menu" /></button>
      <button type="button" className="dash-bar-btn dash-desktop-trigger dash-focus" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        aria-expanded={!collapsed} onClick={toggleSidebar}><Icon name="panelLeft" /></button>
      <Wordmark asLink />
      <button type="button" className="dash-avatar dash-focus" aria-label="HNU DASH Account" aria-haspopup="dialog"
        aria-expanded={panel === "account"} onClick={() => open("account")}>{initials}</button>
    </header>
    <p className="dash-notice"><Icon name="flask" />Closed alpha · Simulated attendance only<span className="sr-only">. Not approved for institutional attendance.</span></p>
  </>;
}
