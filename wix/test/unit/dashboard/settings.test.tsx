// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

const { apiGet, apiPost } = vi.hoisted(() => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
}));

vi.mock("#kit/dashboard/api", () => ({ apiGet, apiPost }));

import { DISCLAIMER } from "#kit/dashboard/disclaimer";
import { SettingsPage } from "../../../dashboard/src/pages/Settings";

const SETTINGS = {
  enabled: true,
  warnDays: 60,
  reviewDays: 75,
  staleDays: 90,
  autoClear: false,
};

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("SettingsPage", () => {
  it("sends the thresholds on save", async () => {
    vi.mocked(apiGet).mockResolvedValue({ ...SETTINGS });
    vi.mocked(apiPost).mockImplementation(async (_path, body) => body);
    render(<SettingsPage plan="standard" />);
    const warn = (await screen.findByDisplayValue("60")) as HTMLInputElement;
    fireEvent.change(warn, { target: { value: "30" } });
    fireEvent.click(await screen.findByText("Save settings"));
    await vi.waitFor(() => expect(apiPost).toHaveBeenCalled());
    expect(vi.mocked(apiPost).mock.calls[0]?.[0]).toBe("/api/settings");
    expect(vi.mocked(apiPost).mock.calls[0]?.[1]).toMatchObject({
      warnDays: 30,
      reviewDays: 75,
      staleDays: 90,
    });
    expect(await screen.findByText("Settings saved.")).toBeTruthy();
  });

  it("hides thresholds and auto-clear on Free", async () => {
    vi.mocked(apiGet).mockResolvedValue({ ...SETTINGS });
    render(<SettingsPage plan="free" />);
    expect(await screen.findByText("Stale-sale guard")).toBeTruthy();
    expect(screen.queryByText("Warn after (days)")).toBeNull();
    expect(screen.queryByText("Auto-clear stale compare-at prices")).toBeNull();
    expect(screen.queryByText("Run auto-clear now")).toBeNull();
  });

  it("shows the disclaimer", async () => {
    vi.mocked(apiGet).mockResolvedValue({ ...SETTINGS });
    render(<SettingsPage plan="free" />);
    expect(await screen.findByText(DISCLAIMER)).toBeTruthy();
  });
});
