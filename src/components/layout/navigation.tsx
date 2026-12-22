import Link from "next/link";
import type { AccountIdentity } from "@/lib/account-identity";
import { Icon } from "./icon";

const routes = [
  ["/", "Home", "home"],
  ["/events", "Events", "calendar"],
  ["/attendance", "My attendance", "checkCircle"],
  ["/organizations", "Organizations", "building"],
  ["/settings", "Settings", "settings"],
] as const;
export type Path = typeof routes[number][0] | "/roster/import";

export function Navigation({ identity, activePath, org, close }: {
  identity?: AccountIdentity | null; activePath: Path; org?: string; close: () => void;
}) {
  const shortcuts = identity?.affiliations.filter(a => a.name) ?? [];
  return <nav aria-label="Primary navigation" className="dash-nav">
    {routes.map(([href, label, icon]) =>
      <Link key={href} href={href} aria-current={!org && activePath === href ? "page" : undefined} onClick={close}>
        <Icon name={icon} />{label}
      </Link>)}
    {identity?.platformAdmin === true && <>
      <h3 className="dash-label">Administration</h3>
      <Link href="/roster/import" aria-current={activePath === "/roster/import" ? "page" : undefined} onClick={close}>
        <Icon name="people" />Institutional roster
      </Link>
    </>}
    {shortcuts.length > 0 && <>
      <h3 className="dash-label">Your organizations</h3>
      {shortcuts.map(a => <Link key={a.organization_id} href={`/organizations/${a.organization_id}/schedule`}
        aria-current={org === a.organization_id ? "location" : undefined} onClick={close}>
        <span className="dash-avatar" aria-hidden="true">{a.name?.[0]}</span>
        <span>{a.name}<small>{a.role === "leader" ? "Head" : "Staff"}</small></span>
      </Link>)}
    </>}
  </nav>;
}
