import {
  Button,
  Card,
  FormField,
  Input,
  Text,
  ToggleSwitch,
} from "@wix/design-system";
import { useEffect, useState } from "react";
import {
  apiGet,
  apiPost,
  type DashboardFetch,
} from "#kit/dashboard/api";
import { PageFrame } from "#kit/dashboard/PageFrame";
import { PlanGate } from "#kit/dashboard/PlanGate";

export interface SettingsData {
  enabled: boolean;
  warnDays: number;
  reviewDays: number;
  staleDays: number;
  autoClear: boolean;
}

export function SettingsPage({
  plan,
  fetchFn,
}: {
  plan: string;
  fetchFn?: DashboardFetch;
}): React.JSX.Element {
  const [settings, setSettings] = useState<SettingsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [clearResult, setClearResult] = useState<{
    cleared: string[];
    failures: Array<{ variantId: string; error: string }>;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiGet<SettingsData>("/api/settings", { fetchFn })
      .then((loaded) => {
        if (!cancelled) setSettings(loaded);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "load failed");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [fetchFn]);

  async function onSave(): Promise<void> {
    if (!settings) return;
    setError(null);
    setSaved(false);
    try {
      const savedSettings = await apiPost<SettingsData>(
        "/api/settings",
        settings,
        { fetchFn },
      );
      setSettings(savedSettings);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "save failed");
    }
  }

  async function onClearNow(): Promise<void> {
    setClearing(true);
    setError(null);
    setClearResult(null);
    try {
      const result = await apiPost<{
        cleared: string[];
        failures: Array<{ variantId: string; error: string }>;
      }>("/api/stale-guard/clear", {}, { fetchFn });
      setClearResult(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : "auto-clear failed");
    } finally {
      setClearing(false);
    }
  }

  const set = (patch: Partial<SettingsData>): void => {
    if (settings) setSettings({ ...settings, ...patch });
  };

  return (
    <PageFrame title="Settings">
      {error && <Text>{error}</Text>}
      {saved && <Text>Settings saved.</Text>}
      {!error && !settings && <Text>Loading…</Text>}
      {settings && (
        <Card>
          <Text>Stale-sale guard</Text>
          <ToggleSwitch
            checked={settings.enabled}
            onChange={() => set({ enabled: !settings.enabled })}
          />
          <PlanGate plan={plan} allow={["standard", "unlimited"]}>
            <FormField label="Warn after (days)">
              <Input
                value={String(settings.warnDays)}
                onChange={(e) =>
                  set({ warnDays: Number.parseInt(e.target.value, 10) || 0 })
                }
              />
            </FormField>
            <FormField label="Review after (days)">
              <Input
                value={String(settings.reviewDays)}
                onChange={(e) =>
                  set({ reviewDays: Number.parseInt(e.target.value, 10) || 0 })
                }
              />
            </FormField>
            <FormField label="Stale after (days)">
              <Input
                value={String(settings.staleDays)}
                onChange={(e) =>
                  set({ staleDays: Number.parseInt(e.target.value, 10) || 0 })
                }
              />
            </FormField>
          </PlanGate>
          <PlanGate plan={plan} allow={["unlimited"]}>
            <Text>Auto-clear stale compare-at prices</Text>
            <ToggleSwitch
              checked={settings.autoClear}
              onChange={() => set({ autoClear: !settings.autoClear })}
            />
            <Button disabled={clearing} onClick={() => void onClearNow()}>
              {clearing ? "Clearing…" : "Run auto-clear now"}
            </Button>
          </PlanGate>
          {clearResult && (
            <Text>
              Cleared {clearResult.cleared.length} variant(s)
              {clearResult.failures.length > 0
                ? `, ${clearResult.failures.length} failed: ${clearResult.failures
                    .map((f) => `${f.variantId}: ${f.error}`)
                    .join("; ")}`
                : ""}
            </Text>
          )}
          <Button onClick={() => void onSave()}>Save settings</Button>
        </Card>
      )}
    </PageFrame>
  );
}
