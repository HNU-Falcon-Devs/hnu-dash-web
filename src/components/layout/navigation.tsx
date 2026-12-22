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

export function Navigation({ identity, activePath, org, close, collapsed = false, label = "Primary navigation" }: {
  identity?: AccountIdentity | null;
  activePath: Path;
  org?: string;
  close?: () => void;
  collapsed?: boolean;
  label?: string;
}) {
  const shortcuts = identity?.affiliations.filter(a => a.name) ?? [];
  return <nav aria-label={label} className="dash-nav" data-collapsed={collapsed ? "true" : undefined}>
    {routes.map(([href, text, icon]) =>
      <Link key={href} href={href} title={collapsed ? text : undefined} aria-label={collapsed ? text : undefined}
        aria-current={!org && activePath === href ? "page" : undefined} onClick={close}>
        <Icon name={icon} />
        <span className="dash-nav-text truncate">{text}</span>
      </Link>)}
    {identity?.platformAdmin === true && <>
      <span className="dash-divider" aria-hidden="true" />
      <h3 className="dash-label">Administration</h3>
      <Link href="/roster/import" title={collapsed ? "Institutional roster" : undefined} aria-label={collapsed ? "Institutional roster" : undefined}
        aria-current={activePath === "/roster/import" ? "page" : undefined} onClick={close}>
        <Icon name="people" />
        <span className="dash-nav-text truncate">Institutional roster</span>
      </Link>
    </>}
    {shortcuts.length > 0 && <>
      <span className="dash-divider" aria-hidden="true" />
      <h3 className="dash-label">Your organizations</h3>
      {shortcuts.map(a => {
        const roleLabel = a.role === "leader" ? "Head" : "Staff";
        const fullLabel = `${a.name} (${roleLabel})`;
        return <Link key={a.organization_id} href={`/organizations/${a.organization_id}/schedule`}
          title={collapsed ? fullLabel : undefined} aria-label={collapsed ? fullLabel : undefined}
          aria-current={org === a.organization_id ? "location" : undefined} onClick={close}>
          <span className="dash-avatar" aria-hidden="true">{a.name?.[0]}</span>
          <span className="dash-nav-text min-w-0 truncate">{a.name}<small>{roleLabel}</small></span>
        </Link>;
      })}
    </>}
  </nav>;
}
