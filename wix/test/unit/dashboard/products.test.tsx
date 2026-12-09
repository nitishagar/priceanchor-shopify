// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const { apiGet } = vi.hoisted(() => ({ apiGet: vi.fn() }));

vi.mock("#kit/dashboard/api", () => ({ apiGet }));

import type { DashboardFetch } from "#kit/dashboard/api";
import { DISCLAIMER } from "#kit/dashboard/disclaimer";
import { ProductsPage } from "../../../dashboard/src/pages/Products";

const ROWS = {
  products: [
    {
      productId: "p-1",
      title: "Example T-Shirt",
      slug: "example-t-shirt",
      currency: "USD",
      firstSeenAt: "2026-11-01T00:00:00.000Z",
      variants: [
        {
          variantId: "var-1",
          priceMinor: 899,
          compareAtMinor: 1299,
          prior: { lowestMinor: 800, capturedAt: "2026-11-02T00:00:00.000Z" },
          stale: { status: "warn", ageDays: 70 },
        },
      ],
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("ProductsPage", () => {
  it("lists rows from the API with the coverage note", async () => {
    vi.mocked(apiGet).mockResolvedValue(ROWS);
    render(<ProductsPage plan="standard" />);
    expect(await screen.findByText("Example T-Shirt")).toBeTruthy();
    expect(await screen.findByText("8.99 USD")).toBeTruthy();
    expect(await screen.findByText("8.00 USD")).toBeTruthy();
    expect(
      await screen.findByText(/recording since 2026-11-01/),
    ).toBeTruthy();
  });

  it("shows stale flags and export on Standard", async () => {
    vi.mocked(apiGet).mockResolvedValue(ROWS);
    const fetchFn: DashboardFetch = vi.fn(
      async () => new Response("a,b\r\n"),
    ) as DashboardFetch;
    render(<ProductsPage plan="standard" fetchFn={fetchFn} />);
    expect(await screen.findByText("Stale")).toBeTruthy();
    expect(await screen.findByText("warn (70d)")).toBeTruthy();
    const button = (await screen.findByText("Export CSV")) as HTMLElement;
    fireEvent.click(button);
    await vi.waitFor(() => expect(fetchFn).toHaveBeenCalled());
    expect(String(vi.mocked(fetchFn).mock.calls[0]?.[0])).toBe(
      "/api/export.csv",
    );
  });

  it("hides export and stale flags on Free", async () => {
    vi.mocked(apiGet).mockResolvedValue(ROWS);
    render(<ProductsPage plan="free" />);
    expect(await screen.findByText("Example T-Shirt")).toBeTruthy();
    expect(screen.queryByText("Export CSV")).toBeNull();
    expect(screen.queryByText("Stale")).toBeNull();
  });

  it("shows the disclaimer", async () => {
    vi.mocked(apiGet).mockResolvedValue({ products: [] });
    render(<ProductsPage plan="free" />);
    expect(await screen.findByText(DISCLAIMER)).toBeTruthy();
  });
});
