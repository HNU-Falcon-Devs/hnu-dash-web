import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { onboardIdentity, type LinkState } from "@/app/identity-actions";
import { IdentityLinkForm } from "./identity-link-form";

vi.mock("@/app/identity-actions", () => ({ onboardIdentity: vi.fn() }));
const actor = "00000000-0000-4000-8000-000000000001";

beforeEach(() => vi.resetAllMocks());

describe("caller-only identity check form", () => {
  it("submits only after an explicit action, disables while pending, and allows retry", async () => {
    let finish!: (state: LinkState) => void;
    vi.mocked(onboardIdentity).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    vi.mocked(onboardIdentity).mockResolvedValueOnce("checked");
    render(<IdentityLinkForm actor={actor} />);
    expect(onboardIdentity).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Check my student identity" }));
    await waitFor(() => expect(onboardIdentity).toHaveBeenCalledTimes(1));
    const [actualActor, previous, form] = vi.mocked(onboardIdentity).mock.calls[0];
    expect(actualActor).toBe(actor);
    expect(previous).toBe("idle");
    expect(form.get("confirm_identity")).toBe("yes");
    expect(form.has("student_id")).toBe(false);
    expect(screen.getByRole("button", { name: /Checking student identity/ })).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Checking your current verified account");
    await act(async () => finish("not_linked"));
    expect(screen.getByRole("status")).toHaveTextContent("No student link confirmed");
    fireEvent.click(screen.getByRole("button", { name: "Check my student identity" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent("Check completed"));
    expect(onboardIdentity).toHaveBeenCalledTimes(2);
  });

  it("presents a safe unavailable outcome without a successful link claim", async () => {
    vi.mocked(onboardIdentity).mockResolvedValue("unavailable");
    render(<IdentityLinkForm actor={actor} />);
    fireEvent.click(screen.getByRole("button", { name: "Check my student identity" }));
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent("Identity check could not be confirmed"));
    expect(screen.getByRole("button", { name: "Check my student identity" })).toBeEnabled();
  });
});
