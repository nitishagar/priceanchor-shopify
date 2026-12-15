import { Badge, Text } from "@wix/design-system";

export interface SetupItem {
  key: string;
  label: string;
  done: boolean;
}

export function SetupChecklist({ items }: { items: SetupItem[] }) {
  return (
    <ul>
      {items.map((item) => (
        <li key={item.key}>
          <Badge>{item.done ? "Done" : "Pending"}</Badge> <Text>{item.label}</Text>
        </li>
      ))}
    </ul>
  );
}
