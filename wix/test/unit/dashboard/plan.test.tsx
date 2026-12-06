// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

vi.mock("#kit/dashboard/api", () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}));

import { DISCLAIMER } from "#kit/dashboard/disclaimer";
import { PlanPage } from "../../../dashboard/src/pages/Plan";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("PlanPage", () => {
  it("shows the current plan and the upgrade panel", async () => {
    render(<PlanPage plan="free" />);
    expect(await screen.findByText("Current plan: Free ($0)")).toBeTruthy();
    expect(
      await screen.findByText("Standard — $3.99 per month"),
    ).toBeTruthy();
    expect(
      await screen.findByText("Unlimited — $5.99 per month"),
    ).toBeTruthy();
    expect(await screen.findByText(DISCLAIMER)).toBeTruthy();
  });

  it("marks the current paid plan", async () => {
    render(<PlanPage plan="standard" />);
    expect(
      await screen.findByText("Current plan: Standard ($3.99 per month)"),
    ).toBeTruthy();
    expect(await screen.findByText(/\(current plan\)/)).toBeTruthy();
  });
});
