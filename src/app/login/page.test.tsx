import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Providers } from "@/components/providers";
import LoginPage from "./page";

describe("login page", () => {
  it("offers Google sign-in without a password form", async () => {
    const page = await LoginPage({ searchParams: Promise.resolve({}) });
    render(<Providers>{page}</Providers>);
    expect(screen.getByRole("heading", { level: 1, name: "Sign in" })).toHaveClass("sr-only");
    expect(screen.queryByText("HNU DASH", { exact: true })).not.toBeInTheDocument();
    expect(screen.queryByText("Holy Name University", { exact: true })).not.toBeInTheDocument();
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    expect(screen.getByText("Use your verified @hnu.edu.ph Google Workspace account.")).toBeInTheDocument();
    expect(screen.queryByText("Application permissions are assigned separately.")).not.toBeInTheDocument();
    const main = screen.getByRole("main");
    const action = within(main).getByRole("button", { name: "Continue with Google" });
    expect(action.querySelector("svg")).not.toBeNull();
    expect(screen.queryByText(/Closed alpha/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Simulated attendance/i)).not.toBeInTheDocument();
    expect(screen.queryByText("H", { exact: true })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue with Google" })).toBeInTheDocument();
    expect(screen.queryByRole("radiogroup", { name: "Theme selection" })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
  });

  it("shows a safe access-denied error without reflecting arbitrary query text", async () => {
    const page = await LoginPage({ searchParams: Promise.resolve({ error: "access_denied" }) });
    render(<Providers>{page}</Providers>);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("verified @hnu.edu.ph");
    expect(alert.compareDocumentPosition(screen.getByRole("button", { name: "Continue with Google" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("does not reflect an unknown error query", async () => {
    const page = await LoginPage({ searchParams: Promise.resolve({ error: "synthetic-untrusted-text" }) });
    render(<Providers>{page}</Providers>);
    expect(screen.queryByText("synthetic-untrusted-text")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
