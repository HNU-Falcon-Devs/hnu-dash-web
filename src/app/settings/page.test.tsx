import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Providers } from "@/components/providers";
import { getAuthState } from "@/lib/auth";
import { loadHomeIdentity } from "@/lib/account-identity";
import Home from "../page";
import LoginPage from "../login/page";
import SettingsPage from "./page";

vi.mock("@/lib/auth", () => ({ getAuthState: vi.fn() }));
vi.mock("@/lib/account-identity", () => ({ loadHomeIdentity: vi.fn(), shellIdentity: async () => null }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => { throw new Error(`Redirect to ${to}`); }),
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}));

let originalMedia: typeof window.matchMedia;
let media: MediaQueryList;
beforeEach(() => {
  localStorage.clear();
  originalMedia = window.matchMedia;
  media = Object.assign(new EventTarget(), { matches: false, media: "(prefers-color-scheme: dark)", onchange: null, addListener: vi.fn(), removeListener: vi.fn() }) as unknown as MediaQueryList;
  window.matchMedia = vi.fn((query: string) => query === media.media ? media : originalMedia(query));
});
afterEach(() => { window.matchMedia = originalMedia; vi.restoreAllMocks(); localStorage.clear(); });
function systemDark(value: boolean) {
  act(() => { Object.defineProperty(media, "matches", { value, configurable: true }); media.dispatchEvent(new Event("change")); });
}
const verified = { status: "authenticated", email: "synthetic@hnu.edu.ph" } as const;

describe("authenticated appearance settings", () => {
  it("honors stored preference only in a verified shell and retains it across sign-out navigation", async () => {
    localStorage.setItem("hnu-dash-theme", "dark");
    const login = await LoginPage({ searchParams: Promise.resolve({}) });
    const view = render(<Providers>{login}</Providers>);
    expect(document.documentElement).not.toHaveClass("dark");
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    vi.mocked(getAuthState).mockResolvedValue(verified);
    vi.mocked(loadHomeIdentity).mockResolvedValue({ ...verified, identity: null });
    view.rerender(<Providers>{await Home()}</Providers>);
    expect(document.documentElement).toHaveClass("dark");
    fireEvent.click(screen.getByRole("button", { name: "Open navigation menu" }));
    expect(screen.getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    fireEvent.keyDown(window, {key:"Escape"});
    view.rerender(<Providers>{await SettingsPage()}</Providers>);
    expect(screen.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: "Light" }));
    expect(document.documentElement).not.toHaveClass("dark");
    systemDark(true);
    expect(document.documentElement).not.toHaveClass("dark");
    view.rerender(<Providers>{login}</Providers>);
    expect(document.documentElement).toHaveClass("dark");
    expect(localStorage.getItem("hnu-dash-theme")).toBe("light");
    systemDark(false);
    expect(document.documentElement).not.toHaveClass("dark");
    view.rerender(<Providers>{await SettingsPage()}</Providers>);
    expect(screen.getByRole("radio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: "System" }));
    systemDark(true);
    expect(document.documentElement).toHaveClass("dark");
  });
  it("uses system mode on unavailable Home and Settings despite a stored override", async () => {
    localStorage.setItem("hnu-dash-theme", "dark");
    vi.mocked(getAuthState).mockResolvedValue(verified);
    const view = render(<Providers>{await SettingsPage()}</Providers>);
    expect(document.documentElement).toHaveClass("dark");
    vi.mocked(getAuthState).mockResolvedValue({ status: "error" });
    vi.mocked(loadHomeIdentity).mockResolvedValue({ status: "error" });
    view.rerender(<Providers>{await Home()}</Providers>);
    expect(document.documentElement).not.toHaveClass("dark");
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    vi.mocked(getAuthState).mockResolvedValue({ status: "unconfigured" });
    view.rerender(<Providers>{await SettingsPage()}</Providers>);
    expect(screen.getByRole("alert")).toHaveTextContent("Settings unavailable");
    expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument();
    expect(document.documentElement).not.toHaveClass("dark");
  });
  it("fails safely on storage read/write errors without claiming a saved selection", async () => {
    vi.mocked(getAuthState).mockResolvedValue(verified);
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("storage disabled"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("storage disabled"); });
    render(<Providers>{await SettingsPage()}</Providers>);
    expect(screen.getByRole("radio", { name: "System" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: "Dark" }));
    expect(screen.getByRole("alert")).toHaveTextContent("could not be saved");
    expect(screen.getByRole("radio", { name: "System" })).toHaveAttribute("aria-checked", "true");
    expect(document.documentElement).not.toHaveClass("dark");
  });
  it.each([["signed-out", "/login"], ["denied", "/login?error=access_denied"]] as const)("guards direct Settings access for %s", async (status, target) => {
    vi.mocked(getAuthState).mockResolvedValue({ status });
    await expect(SettingsPage()).rejects.toThrow("Redirect to " + target);
  });
});
