import { Card, Text } from "@wix/design-system";
import { useEffect, useState } from "react";
import { apiGet, type DashboardFetch } from "#kit/dashboard/api";
import { PageFrame } from "#kit/dashboard/PageFrame";

export interface OverviewData {
  plan: string;
  trackedCount: number;
  limit: number | null;
  coverageStart: string | null;
  storefrontRequests7d: number;
  unhandledEventTypes: string[];
}

export function OverviewPage({
  fetchFn,
}: {
  fetchFn?: DashboardFetch;
}): React.JSX.Element {
  const [data, setData] = useState<OverviewData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiGet<OverviewData>("/api/overview", { fetchFn })
      .then((loaded) => {
        if (!cancelled) setData(loaded);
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

  return (
    <PageFrame title="Overview">
      {error && <Text>{error}</Text>}
      {!error && !data && <Text>Loading…</Text>}
      {data && (
        <Card>
          <Text>Plan: {data.plan}</Text>
          <Text>
            Tracked products: {data.trackedCount}
            {data.limit === null ? " (unlimited)" : ` / ${data.limit}`}
          </Text>
          <Text>
            Coverage start:{" "}
            {data.coverageStart
              ? new Date(data.coverageStart).toISOString().slice(0, 10)
              : "—"}
          </Text>
          <Text>
            Storefront requests (7 days): {data.storefrontRequests7d}
          </Text>
          <Text>
            Unhandled event types:{" "}
            {data.unhandledEventTypes.length === 0
              ? "none"
              : data.unhandledEventTypes.join(", ")}
          </Text>
        </Card>
      )}
    </PageFrame>
  );
}
