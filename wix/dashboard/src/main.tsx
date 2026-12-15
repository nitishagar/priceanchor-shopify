import { Button, Text, WixDesignSystemProvider } from "@wix/design-system";
import "@wix/design-system/themes/bm-light.global.css";
import "@wix/design-system/styles-bm-light.global.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { apiGet } from "#kit/dashboard/api";
import { PageFrame } from "#kit/dashboard/PageFrame";
import { OverviewPage } from "./pages/Overview";
import { PlanPage } from "./pages/Plan";
import { ProductsPage } from "./pages/Products";
import { SettingsPage } from "./pages/Settings";

type Page = "overview" | "products" | "settings" | "plan";

// One boot ping per page load: StrictMode double-invokes effects in dev,
// and only this call carries boot=1 (OverviewPage refreshes without it).
let bootPingSent = false;

function Dashboard(): React.JSX.Element {
  const [page, setPage] = useState<Page>("overview");
  const [plan, setPlan] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const path = bootPingSent ? "/api/overview" : "/api/overview?boot=1";
    bootPingSent = true;
    apiGet<{ plan: string }>(path)
      .then((loaded) => {
        if (!cancelled) setPlan(loaded.plan);
      })
      .catch(() => {
        if (!cancelled) setPlan("free");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (plan === null) {
    return (
      <PageFrame title="PriceAnchor">
        <Text>Loading…</Text>
      </PageFrame>
    );
  }
  return (
    <div>
      <nav>
        <Button onClick={() => setPage("overview")}>Overview</Button>
        <Button onClick={() => setPage("products")}>Products</Button>
        <Button onClick={() => setPage("settings")}>Settings</Button>
        <Button onClick={() => setPage("plan")}>Plan</Button>
      </nav>
      {page === "overview" && <OverviewPage />}
      {page === "products" && <ProductsPage plan={plan} />}
      {page === "settings" && <SettingsPage plan={plan} />}
      {page === "plan" && <PlanPage plan={plan} />}
    </div>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("dashboard root element is missing");
createRoot(root).render(
  <StrictMode>
    <WixDesignSystemProvider>
      <Dashboard />
    </WixDesignSystemProvider>
  </StrictMode>,
);
