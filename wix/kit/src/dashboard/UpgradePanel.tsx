import { Button, Card, Text } from "@wix/design-system";
import { useState } from "react";
import { apiPost, type DashboardFetch } from "./api";

export interface UpgradeOption {
  plan: string;
  name: string;
  price: string;
}

// Lists paid plans and opens the Wix checkout for the chosen one in a new
// tab (the dashboard lives in an iframe; checkout must escape it).
export function UpgradePanel({
  options,
  current,
  fetchFn,
}: {
  options: UpgradeOption[];
  current: string;
  fetchFn?: DashboardFetch;
}): React.JSX.Element {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function buy(plan: string): Promise<void> {
    setBusy(plan);
    setError(null);
    try {
      const { checkoutUrl } = await apiPost<{ checkoutUrl: string }>(
        "/api/billing/checkout",
        { plan },
        { fetchFn },
      );
      window.open(checkoutUrl, "_blank", "noopener");
    } catch (err) {
      setError(err instanceof Error ? err.message : "checkout failed");
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card>
      {options.map((option) => (
        <div key={option.plan}>
          <Text>
            {option.name} — {option.price}
            {option.plan === current ? " (current plan)" : ""}
          </Text>{" "}
          {option.plan !== current && (
            <Button
              disabled={busy !== null}
              onClick={() => void buy(option.plan)}
            >
              {busy === option.plan ? "Opening…" : `Upgrade to ${option.name}`}
            </Button>
          )}
        </div>
      ))}
      {error && <Text>{error}</Text>}
    </Card>
  );
}
