import { render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import { loadHomeIdentity } from "@/lib/account-identity";
import Home from "./page";

vi.mock("@/lib/account-identity", () => ({ loadHomeIdentity: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => { throw new Error(`Redirect to ${to}`); }),
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

beforeEach(() => vi.clearAllMocks());

describe("protected home page", () => {
  it("renders the existing responsive workspace only for verified users", async () => {
    vi.mocked(loadHomeIdentity).mockResolvedValue({
      status: "authenticated", email: "student@hnu.edu.ph",
      identity: { actor: "00000000-0000-4000-8000-000000000001", student: { student_id: "00001", full_name: "Synthetic Student", program_code: "BSIT", year_level: 2 }, platformAdmin: false, affiliations: [] },
    });
    render(<Providers>{await Home()}</Providers>);
    expect(screen.getByRole("heading", { level: 1, name: "HNU DASH" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2, name: "Attendance workspace" })).toBeInTheDocument();
    expect(screen.getByText("Synthetic Student")).toBeInTheDocument();
    expect(screen.getByText(/Student ID: 00001/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Recheck student identity" })).not.toBeInTheDocument();
    expect(screen.getByRole("navigation", { name: "Primary navigation" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(within(screen.getByRole("main")).getByText(/Use synthetic data unless approved for closed alpha/)).toBeInTheDocument();
    expect(screen.getAllByText(/Use synthetic data unless approved for closed alpha/)).toHaveLength(1);
    const events = screen.getByRole("link", { name: "Open events" });
    const organizations = screen.getByRole("link", { name: "Open organizations" });
    expect(events.compareDocumentPosition(organizations) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(events).toHaveClass("bg-dash-primary");
    expect(organizations).not.toHaveClass("bg-dash-primary");
    expect(screen.getByRole("link", { name: "My attendance" })).toHaveAttribute("href", "/attendance");
    expect(screen.getByRole("link", { name: "View my published attendance" })).toHaveAttribute("href", "/attendance");
    expect(screen.getByRole("link", { name: "Open organizations" })).toHaveAttribute("href", "/organizations");
    expect(screen.getByRole("link", { name: "Open events" })).toHaveAttribute("href", "/events");
  });

  it("keeps scoped routes available to an unlinked admin with independent affiliations", async () => {
    vi.mocked(loadHomeIdentity).mockResolvedValue({ status: "authenticated", email: "admin@hnu.edu.ph",
      identity: { actor: "00000000-0000-4000-8000-000000000001", student: null, platformAdmin: true,
        affiliations: [
          { organization_id: "00000000-0000-4000-8000-000000000002", role: "leader", name: "Synthetic Org A" },
          { organization_id: "00000000-0000-4000-8000-000000000003", role: "staff", name: "Synthetic Org B" },
        ] } });
    render(<Providers>{await Home()}</Providers>);
    expect(screen.getByText("Platform administrator")).toBeInTheDocument();
    expect(screen.getByText(/Student identity not linked/)).toBeInTheDocument();
    expect(screen.getByText(/Linking is checked automatically at sign-in/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recheck student identity" })).toBeInTheDocument();
    expect(screen.getByText(/Organization Head/)).toBeInTheDocument();
    expect(screen.getByText(/Officer \(Staff\)/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Synthetic Org A" })).toHaveAttribute("href", "/organizations/00000000-0000-4000-8000-000000000002");
    expect(screen.getByRole("link", { name: "Events for Synthetic Org A" })).toHaveAttribute("href", "/organizations/00000000-0000-4000-8000-000000000002/events");
    expect(screen.getByRole("link", { name: "Events for Synthetic Org B" })).toHaveAttribute("href", "/organizations/00000000-0000-4000-8000-000000000003/events");
    expect(screen.getByRole("link", { name: "Open events" })).toBeInTheDocument();
  });

  it("distinguishes unavailable projection from an unlinked identity", async () => {
    vi.mocked(loadHomeIdentity).mockResolvedValue({ status: "authenticated", email: "student@hnu.edu.ph", identity: null });
    render(<Providers>{await Home()}</Providers>);
    expect(screen.getByRole("alert")).toHaveTextContent("Account details unavailable");
    expect(screen.queryByRole("button", { name: "Recheck student identity" })).not.toBeInTheDocument();
    expect(screen.queryByText("Platform administrator")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Events for/ })).not.toBeInTheDocument();
  });

  it("redirects signed-out visitors to login", async () => {
    vi.mocked(loadHomeIdentity).mockResolvedValue({ status: "signed-out" });
    await expect(Home()).rejects.toThrow("Redirect to /login");
  });

  it("rejects signed-in users who fail the Backend identity check", async () => {
    vi.mocked(loadHomeIdentity).mockResolvedValue({ status: "denied" });
    await expect(Home()).rejects.toThrow("Redirect to /login?error=access_denied");
  });

  it("shows a non-sensitive error instead of exposing the workspace when verification fails", async () => {
    vi.mocked(loadHomeIdentity).mockResolvedValue({ status: "error" });
    render(<Providers>{await Home()}</Providers>);
    expect(screen.getByRole("alert")).toHaveTextContent("could not verify your access");
    expect(screen.queryByRole("navigation", { name: "Primary navigation" })).not.toBeInTheDocument();
  });
});
