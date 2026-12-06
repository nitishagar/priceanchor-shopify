import { Text } from "@wix/design-system";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { PageFrame } from "#kit/dashboard/PageFrame";

// Dashboard shell: the build pipeline lands in Phase 3 so S2-P3-L2 can gate
// both builds; Phase 4 grows the pages (Overview, Products, Settings, Plan)
// around this frame.
function Dashboard(): React.JSX.Element {
  return (
    <PageFrame title="PriceAnchor">
      <Text>PriceAnchor for Wix</Text>
    </PageFrame>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("dashboard root element is missing");
createRoot(root).render(
  <StrictMode>
    <Dashboard />
  </StrictMode>,
);
