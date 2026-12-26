import { useRef } from 'react';
import { IconButton, TextField } from '@/ui';
import css from './discover.module.css';

export function SearchField({ value, onChange, focus = false }: { value: string; onChange(v: string): void; focus?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <form
      className={css['field']}
      role="search"
      onSubmit={(e) => {
        // Results are already there; the search key only puts the keyboard away.
        e.preventDefault();
        input.current?.blur();
      }}
    >
      <TextField
        ref={input}
        type="search"
        enterKeyHint="search"
        autoCapitalize="none"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        aria-label="Search people and topics"
        placeholder="Search people and topics"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        {...(focus ? { 'data-autofocus': '' } : {})}
      />
      {value && (
        <IconButton
          icon="close"
          size={18}
          stroke={2.4}
          label="Clear"
          className={css['clear']}
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            onChange('');
            input.current?.focus();
          }}
        />
      )}
    </form>
  );
}
