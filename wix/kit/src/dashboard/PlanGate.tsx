import type { ReactNode } from "react";

export function PlanGate({
  plan,
  allow,
  children,
  fallback,
}: {
  plan: string;
  allow: string[];
  children: ReactNode;
  fallback?: ReactNode;
}): React.JSX.Element {
  if (allow.includes(plan)) return <>{children}</>;
  return <>{fallback ?? null}</>;
}
