import { Icon } from "./icon";

export function Wordmark() {
  return <span className="dash-wordmark"><span aria-hidden="true" /><span><b>HNU</b> DASH</span></span>;
}

export function Header({ initials, panel, open }: {
  initials: string;
  panel: "drawer" | "account" | null;
  open: (panel: "drawer" | "account") => void;
}) {
  return <>
    <header className="dash-bar">
      <button type="button" className="dash-focus" aria-label="Open navigation menu" aria-haspopup="dialog"
        aria-expanded={panel === "drawer"} onClick={() => open("drawer")}><Icon name="menu" /></button>
      <Wordmark />
      <button type="button" className="dash-avatar dash-focus" aria-label="HNU DASH Account" aria-haspopup="dialog"
        aria-expanded={panel === "account"} onClick={() => open("account")}>{initials}</button>
    </header>
    <p className="dash-notice"><Icon name="flask" />Closed alpha · Simulated attendance only<span className="sr-only">. Not approved for institutional attendance.</span></p>
  </>;
}
