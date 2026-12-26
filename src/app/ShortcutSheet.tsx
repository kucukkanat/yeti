import { Group, Row } from '../ui/List.tsx';
import { Screen } from '../ui/Screen.tsx';
import css from './Shell.module.css';
import { KEYS } from './shortcuts.ts';

export const ShortcutSheet = () => (
  <Screen title="Keyboard shortcuts" dismiss="Close">
    <Group>
      {KEYS.map((k) => (
        <Row
          key={k.id}
          title={k.label}
          end={k.show.map((s) => (
            <kbd key={s} className={css['key']}>
              {s}
            </kbd>
          ))}
        />
      ))}
    </Group>
  </Screen>
);
