import { Page, Text } from "@wix/design-system";
import type { ReactNode } from "react";
import { DISCLAIMER } from "./disclaimer";

// Every dashboard page renders inside this frame: title, content, and the
// fixed disclaimer line (I9). Layout uses plain CSS grid divs because the
// design-system Layout/Cell components ship module SCSS with no rules in the
// published global theme CSS, so they render as unstyled stacked blocks.
export function PageFrame({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <Page>
      <Page.Header title={title} />
      <Page.Content>
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
            gap: 24,
          }}
        >
          <div style={{ gridColumn: "span 12" }}>{children}</div>
          <div style={{ gridColumn: "span 12" }}>
            <Text size="small">{DISCLAIMER}</Text>
          </div>
        </div>
      </Page.Content>
    </Page>
  );
}
