import { Button, Card, Text } from "@wix/design-system";
import { useEffect, useState } from "react";
import { apiGet, type DashboardFetch } from "#kit/dashboard/api";
import { PageFrame } from "#kit/dashboard/PageFrame";
import { PlanGate } from "#kit/dashboard/PlanGate";
import { readInstance } from "#kit/dashboard/instance";

export interface ProductRow {
  productId: string;
  title: string | null;
  slug: string | null;
  currency: string;
  firstSeenAt: string;
  variants: Array<{
    variantId: string;
    priceMinor: number;
    compareAtMinor: number | null;
    prior: { lowestMinor: number; capturedAt: string } | null;
    stale: { status: string; ageDays: number | null } | null;
  }>;
}

async function downloadExport(fetchFn: DashboardFetch): Promise<void> {
  const instance = readInstance();
  const res = await fetchFn("/api/export.csv", {
    headers: { authorization: `Bearer ${instance ?? ""}` },
  });
  if (!res.ok) throw new Error(`export failed with ${res.status}`);
  if (typeof URL.createObjectURL !== "function") return;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "priceanchor-history.csv";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function ProductsPage({
  plan,
  fetchFn,
}: {
  plan: string;
  fetchFn?: DashboardFetch;
}): React.JSX.Element {
  const [products, setProducts] = useState<ProductRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const showStale = plan === "standard" || plan === "unlimited";

  useEffect(() => {
    let cancelled = false;
    apiGet<{ products: ProductRow[] }>("/api/products", { fetchFn })
      .then((loaded) => {
        if (!cancelled) setProducts(loaded.products);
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

  async function onExport(): Promise<void> {
    setExporting(true);
    setError(null);
    try {
      await downloadExport(fetchFn ?? globalThis.fetch);
    } catch (err) {
      setError(err instanceof Error ? err.message : "export failed");
    } finally {
      setExporting(false);
    }
  }

  return (
    <PageFrame title="Products">
      {error && <Text>{error}</Text>}
      {!error && !products && <Text>Loading…</Text>}
      {products && (
        <Card>
          <PlanGate plan={plan} allow={["standard", "unlimited"]}>
            <Button disabled={exporting} onClick={() => void onExport()}>
              {exporting ? "Exporting…" : "Export CSV"}
            </Button>
          </PlanGate>
          <table>
            <thead>
              <tr>
                <th>Product</th>
                <th>Variant</th>
                <th>Price</th>
                <th>Prior (30d)</th>
                {showStale && <th>Stale</th>}
                <th>Recording since</th>
              </tr>
            </thead>
            <tbody>
              {products.map((product) =>
                product.variants.map((variant) => (
                  <tr key={`${product.productId}/${variant.variantId}`}>
                    <td>
                      <Text>{product.title ?? product.productId}</Text>
                    </td>
                    <td>
                      <Text>{variant.variantId.slice(0, 8)}</Text>
                    </td>
                    <td>
                      <Text>
                        {(variant.priceMinor / 100).toFixed(2)}{" "}
                        {product.currency}
                      </Text>
                    </td>
                    <td>
                      <Text>
                        {variant.prior
                          ? `${(variant.prior.lowestMinor / 100).toFixed(2)} ${product.currency}`
                          : "—"}
                      </Text>
                    </td>
                    {showStale && (
                      <td>
                        <Text>
                          {variant.stale
                            ? `${variant.stale.status} (${variant.stale.ageDays ?? "?"}d)`
                            : "—"}
                        </Text>
                      </td>
                    )}
                    <td>
                      <Text>
                        recording since{" "}
                        {new Date(product.firstSeenAt)
                          .toISOString()
                          .slice(0, 10)}
                      </Text>
                    </td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </Card>
      )}
    </PageFrame>
  );
}
