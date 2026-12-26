import { useId, useLayoutEffect, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type MouseEvent, type ReactNode, type Ref, type TextareaHTMLAttributes } from 'react';
import { href } from '../lib/base.ts';
import css from './controls.module.css';
import { Icon } from './Icon.tsx';
import type { IconName } from './icons.ts';
import { useNavigate } from './screen-context.ts';

const cx = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(' ');
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement> };

/** Bare tappable area with press feedback. */
export const Pressable = ({ className, type = 'button', ...p }: ButtonProps) => <button type={type} className={cx(css['press'], className)} {...p} />;

/** Pill-shaped button. `wide` fills the row, for the main action of a screen. */
export const Button = ({ look = 'primary', wide, className, ...p }: ButtonProps & { look?: 'primary' | 'soft' | 'plain' | 'danger'; wide?: boolean }) => (
  <Pressable className={cx(css['button'], css[look], wide && css['wide'], className)} {...p} />
);

export const IconButton = ({ icon, label, size = 24, stroke, className, ...p }: ButtonProps & { icon: IconName; label: string; size?: number; stroke?: number }) => (
  <Pressable aria-label={label} className={cx(css['iconButton'], className)} {...p}>
    <Icon name={icon} size={size} {...(stroke ? { stroke } : {})} />
  </Pressable>
);

/** In-app link. A real anchor, so it can be copied or opened in a new tab on desktop. */
export function Link({ to, onClick, className, stop, ...p }: Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { to: string; stop?: boolean }) {
  const go = useNavigate();
  const click = (e: MouseEvent<HTMLAnchorElement>) => {
    if (stop) e.stopPropagation();
    onClick?.(e);
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    go(to);
  };
  return <a href={href(to)} draggable={false} className={cx(css['press'], className)} onClick={click} {...p} />;
}

interface FieldExtras {
  label?: string;
  hint?: ReactNode;
  error?: string | null;
}
function Wrap({ id, label, hint, error, children }: FieldExtras & { id: string; children: ReactNode }) {
  return (
    <div className={css['fieldWrap']}>
      {label && (
        <label className={css['fieldLabel']} htmlFor={id}>
          {label}
        </label>
      )}
      {children}
      {(error || hint) && (
        <span id={`${id}-hint`} role={error ? 'alert' : undefined} className={cx(css['fieldHint'], !!error && css['fieldError'])}>
          {error || hint}
        </span>
      )}
    </div>
  );
}
export function TextField({ label, hint, error, className, ...p }: InputHTMLAttributes<HTMLInputElement> & FieldExtras & { ref?: Ref<HTMLInputElement> }) {
  const auto = useId();
  const id = p.id ?? auto;
  return (
    <Wrap id={id} {...(label ? { label } : {})} hint={hint} error={error ?? null}>
      <input {...p} id={id} aria-invalid={!!error} aria-describedby={hint || error ? `${id}-hint` : undefined} className={cx(css['field'], className)} />
    </Wrap>
  );
}
export function TextArea({ label, hint, error, className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & FieldExtras & { ref?: Ref<HTMLTextAreaElement> }) {
  const auto = useId();
  const id = p.id ?? auto;
  return (
    <Wrap id={id} {...(label ? { label } : {})} hint={hint} error={error ?? null}>
      <textarea {...p} id={id} aria-invalid={!!error} aria-describedby={hint || error ? `${id}-hint` : undefined} className={cx(css['field'], className)} />
    </Wrap>
  );
}

/** Growing input with a round send button. Give it to Screen as `footer`; it rides on the keyboard. */
export function InputBar({ value, onChange, onSend, label, placeholder, sendLabel = 'Send', before, ready: extra = false }: { value: string; onChange(v: string): void; onSend(): void; label: string; placeholder?: string; sendLabel?: string; before?: ReactNode; /** There is something to send besides text. */ ready?: boolean }) {
  const ready = extra || value.trim().length > 0;
  const field = useRef<HTMLTextAreaElement>(null);
  // Before 26.2 Safari does not know field-sizing, and the text would stay on one line.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el || CSS.supports?.('field-sizing', 'content')) return;
    el.style.height = 'auto';
    if (value) el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  return (
    <form
      className={css['bar']}
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSend();
      }}
    >
      {before}
      <textarea
        ref={field}
        rows={1}
        className={cx(css['field'], css['barInput'])}
        aria-label={label}
        placeholder={placeholder ?? label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // Return sends on a physical keyboard; phones get a new line.
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia('(hover: hover)').matches) {
            e.preventDefault();
            if (ready) onSend();
          }
        }}
      />
      {/* Keeping the press from moving focus keeps the keyboard up between messages. */}
      <Pressable type="submit" aria-label={sendLabel} disabled={!ready} className={css['barSend']} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
        <Icon name="send" size={22} stroke={2.2} />
      </Pressable>
    </form>
  );
}

export const Switch = ({ checked, onChange, label, disabled }: { checked: boolean; onChange(v: boolean): void; label: string; disabled?: boolean }) => (
  <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={css['switch']} onClick={() => onChange(!checked)} />
);
