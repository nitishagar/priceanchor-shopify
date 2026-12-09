// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

const { apiGet } = vi.hoisted(() => ({ apiGet: vi.fn() }));

vi.mock("#kit/dashboard/api", () => ({ apiGet }));

import { DISCLAIMER } from "#kit/dashboard/disclaimer";
import { OverviewPage } from "../../../dashboard/src/pages/Overview";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("OverviewPage", () => {
  it("renders plan, counts, coverage, requests, and unhandled types", async () => {
    vi.mocked(apiGet).mockResolvedValue({
      plan: "standard",
      trackedCount: 12,
      limit: 250,
      coverageStart: "2026-11-01T00:00:00.000Z",
      storefrontRequests7d: 42,
      unhandledEventTypes: ["wix.unknown.thing"],
    });
    render(<OverviewPage />);
    expect(await screen.findByText(/Plan: standard/)).toBeTruthy();
    expect(await screen.findByText(/Tracked products: 12 \/ 250/)).toBeTruthy();
    expect(await screen.findByText(/Coverage start: 2026-11-01/)).toBeTruthy();
    expect(
      await screen.findByText(/Storefront requests \(7 days\): 42/),
    ).toBeTruthy();
    expect(
      await screen.findByText(/Unhandled event types: wix\.unknown\.thing/),
    ).toBeTruthy();
  });

  it("shows the disclaimer", async () => {
    vi.mocked(apiGet).mockResolvedValue({
      plan: "free",
      trackedCount: 0,
      limit: 25,
      coverageStart: null,
      storefrontRequests7d: 0,
      unhandledEventTypes: [],
    });
    render(<OverviewPage />);
    expect(await screen.findByText(DISCLAIMER)).toBeTruthy();
  });
});
