import { fireEvent, render, screen, within } from "@testing-library/react";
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
    expect(screen.getByRole("heading", { name: "Upcoming events" })).toBeVisible();
    expect(screen.getByRole("link", { name: "View all" })).toHaveAttribute("href", "/events");
    expect(screen.queryByText(/Closed alpha/)).not.toBeInTheDocument();
    const account = screen.getByRole("button", { name: "HNU DASH Account" });
    account.focus();
    fireEvent.click(account);
    expect(screen.getByRole("button", {name:"Close modal"})).toHaveFocus();
    expect(screen.getByText("Synthetic Student")).toBeInTheDocument();
    expect(screen.getByText(/Student ID: 00001/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Recheck student identity" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sign out" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check pending Staff invitations" })).toBeVisible();
    fireEvent.keyDown(window, {key:"Escape"});
    expect(account).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Open navigation menu" }));
    expect(screen.getByRole("link", { name: "My attendance" })).toHaveAttribute("href", "/attendance");
    expect(screen.getByRole("link", { name: "Organizations" })).toHaveAttribute("href", "/organizations");
  });

  it("keeps scoped routes available to an unlinked admin with independent affiliations", async () => {
    vi.mocked(loadHomeIdentity).mockResolvedValue({ status: "authenticated", email: "admin@hnu.edu.ph",
      identity: { actor: "00000000-0000-4000-8000-000000000001", student: null, platformAdmin: true,
        affiliations: [
          { organization_id: "00000000-0000-4000-8000-000000000002", role: "leader", name: "Synthetic Org A" },
          { organization_id: "00000000-0000-4000-8000-000000000003", role: "staff", name: "Synthetic Org B" },
        ] } });
    render(<Providers>{await Home()}</Providers>);
    const main = within(screen.getByRole("main"));
    expect(main.getByRole("link", {name:/Synthetic Org A Head/})).toHaveAttribute("href", "/organizations/00000000-0000-4000-8000-000000000002/schedule");
    expect(main.getByRole("link", {name:/Synthetic Org B Staff/})).toHaveAttribute("href", "/organizations/00000000-0000-4000-8000-000000000003/schedule");
    fireEvent.click(screen.getByRole("button", { name: "HNU DASH Account" }));
    expect(screen.getByText("Platform administrator")).toBeInTheDocument();
    expect(screen.getByText(/Student identity not linked/)).toBeInTheDocument();
    expect(screen.getByText(/Linking is checked automatically at sign-in/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Recheck student identity" })).toBeInTheDocument();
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
