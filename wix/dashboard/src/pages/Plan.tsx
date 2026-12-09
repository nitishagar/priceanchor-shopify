import { Text } from "@wix/design-system";
import type { DashboardFetch } from "#kit/dashboard/api";
import { PageFrame } from "#kit/dashboard/PageFrame";
import { UpgradePanel } from "#kit/dashboard/UpgradePanel";

const PLAN_NAMES: Record<string, string> = {
  free: "Free ($0)",
  standard: "Standard ($3.99 per month)",
  unlimited: "Unlimited ($5.99 per month)",
};

export function PlanPage({
  plan,
  fetchFn,
}: {
  plan: string;
  fetchFn?: DashboardFetch;
}): React.JSX.Element {
  return (
    <PageFrame title="Plan">
      <Text>Current plan: {PLAN_NAMES[plan] ?? plan}</Text>
      <UpgradePanel
        options={[
          { plan: "standard", name: "Standard", price: "$3.99 per month" },
          { plan: "unlimited", name: "Unlimited", price: "$5.99 per month" },
        ]}
        current={plan}
        fetchFn={fetchFn}
      />
    </PageFrame>
  );
}
