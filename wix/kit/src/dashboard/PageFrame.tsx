import { Cell, Layout, Page, Text } from "@wix/design-system";
import type { ReactNode } from "react";
import { DISCLAIMER } from "./disclaimer";

// Every dashboard page renders inside this frame: title, content, and the
// fixed disclaimer line (I9). Components used here all rendered in the
// 2026-12-06 build check.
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
        <Layout>
          <Cell span={12}>{children}</Cell>
          <Cell span={12}>
            <Text size="small">{DISCLAIMER}</Text>
          </Cell>
        </Layout>
      </Page.Content>
    </Page>
  );
}
