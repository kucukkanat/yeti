import type { ReactNode } from 'react';
import { Group, Row } from './List.tsx';
import { Icon } from './Icon.tsx';
import type { IconName } from './icons.ts';
import { Screen } from './Screen.tsx';
import { useScreen } from './screen-context.ts';

export interface SheetAction {
  label: string;
  detail?: string;
  icon?: IconName;
  danger?: boolean;
  run(): void;
}
/** A short list of choices. Show it with nav.present(<ActionSheet … />). */
export function ActionSheet({ title, message, actions }: { title: string; message?: ReactNode; actions: SheetAction[] }) {
  const { close } = useScreen();
  return (
    <Screen title={title}>
      {message && <p style={{ padding: '4px 22px 14px', color: 'var(--muted)' }}>{message}</p>}
      <Group>
        {actions.map((a) => (
          <Row
            key={a.label}
            title={a.label}
            {...(a.detail ? { sub: a.detail } : {})}
            {...(a.icon ? { start: <Icon name={a.icon} /> } : {})}
            {...(a.danger ? { danger: true } : {})}
            onClick={() => {
              // Closing goes through history, which answers a moment later. An action may open the next screen, so wait for it.
              addEventListener('popstate', () => setTimeout(a.run), { once: true });
              close();
            }}
          />
        ))}
      </Group>
    </Screen>
  );
}
