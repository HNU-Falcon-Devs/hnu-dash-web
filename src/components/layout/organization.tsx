import Link from "next/link";
import type { AccountIdentity } from "@/lib/account-identity";
import { Icon } from "./icon";

type Affiliation = AccountIdentity["affiliations"][number];

export function Banner({ affiliation: a, wide = false }: { affiliation: Affiliation; wide?: boolean }) {
  const Tag = wide ? "h1" : "strong";
  return <div className="dash-banner" data-pattern={parseInt(a.organization_id.slice(-2), 16) % 4}>
    <Tag>{a.name ?? "Organization name unavailable"}</Tag>{" "}
    <span data-role={a.role}>{a.role === "leader" ? "Head" : "Staff"}</span>
  </div>;
}

export function OrganizationHeader({ affiliation, current, canReview }: {
  affiliation: Affiliation; current: "Events" | "People" | "Reviews"; canReview: boolean;
}) {
  const root = "/organizations/" + affiliation.organization_id;
  return <div>
    <Link href="/" className="dash-link mb-3"><Icon name="back" />Home</Link>
    <Banner affiliation={affiliation} wide />
    <nav className="dash-tabs" aria-label="Organization">
      <Link href={root + "/schedule"} aria-current={current === "Events" ? "page" : undefined}><Icon name="calendar" />Events</Link>
      <Link href={root} aria-current={current === "People" ? "page" : undefined}><Icon name="people" />People</Link>
      {(canReview || current === "Reviews") && <Link href={root + "/reviews"} aria-current={current === "Reviews" ? "page" : undefined}><Icon name="shield" />Reviews</Link>}
    </nav>
  </div>;
}
