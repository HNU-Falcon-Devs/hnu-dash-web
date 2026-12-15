import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Providers } from "@/components/providers";
import LoginPage from "./page";

describe("login page", () => {
  it("offers Google sign-in without a password form", async () => {
    const page = await LoginPage({ searchParams: Promise.resolve({}) });
    render(<Providers>{page}</Providers>);
    expect(screen.getByRole("heading", { level: 1, name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByText("HNU DASH", { exact: true })).toBeInTheDocument();
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    expect(screen.getByText("Use your verified @hnu.edu.ph Google Workspace account.")).toBeInTheDocument();
    expect(screen.getByText("Application permissions are assigned separately.")).toBeInTheDocument();
    const main = screen.getByRole("main");
    const action = within(main).getByRole("button", { name: "Continue with Google" });
    const warning = within(main).getByText("Use synthetic data unless approved for closed alpha.");
    expect(warning.parentElement).toHaveTextContent("Not approved for institutional attendance.");
    expect(action.compareDocumentPosition(warning) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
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
