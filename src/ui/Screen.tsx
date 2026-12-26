import { useEffect, useRef, useState, type CSSProperties, type ReactNode, type Ref } from 'react';
import { IconButton, Button } from './controls.tsx';
import { reducedMotion } from './prefs.ts';
import { useScreen, useTabReselect } from './screen-context.ts';
import css from './Screen.module.css';
import { setThemeColor } from './viewport.ts';

interface Props {
  title: string;
  /** Replaces the plain title in the bar, for example an avatar and a name. `title` stays the accessible name. */
  titleNode?: ReactNode;
  /** Buttons at the end of the header. In a sheet: the main action. */
  action?: ReactNode;
  children: ReactNode;
  /** Pinned below the scroller, above the keyboard. */
  footer?: ReactNode;
  /** Use false when the screen brings its own scroller; the children then fill the space. */
  scroll?: boolean;
  /** Use false to draw your own header. */
  header?: boolean;
  /** Background for the whole screen, for example var(--tint). */
  background?: string;
  /** Any CSS colour for the status bar. Defaults to the background of the screen. */
  statusBar?: string;
  bodyRef?: Ref<HTMLDivElement>;
  /** Text of the dismiss button in a sheet. */
  dismiss?: string;
}

export function scrollToTop(el: HTMLElement | null) {
  el?.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
}

/**
 * Frame for every screen: large title in tabs, bar with a back button when pushed, grab handle in sheets.
 * It reads how it is presented from context, so the same component works in all three.
 */
export function Screen({ title, titleNode, action, children, footer, scroll = true, header = true, background, statusBar, bodyRef, dismiss = 'Cancel' }: Props) {
  const { presentation, active, close } = useScreen();
  const root = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement | null>(null);
  const [scrolled, setScrolled] = useState(false);
  useTabReselect(() => scrollToTop(body.current));
  useStatusBar(root, active && presentation !== 'sheet', statusBar ?? background);

  // The Stack looks for this when it opens; a screen whose code arrives a moment later does it itself.
  useEffect(() => {
    if (active && presentation !== 'tab') root.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus({ preventScroll: true });
    // Only when the screen first appears.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setBody = (el: HTMLDivElement | null) => {
    body.current = el;
    if (typeof bodyRef === 'function') bodyRef(el);
    else if (bodyRef) bodyRef.current = el;
  };
  const style = background ? ({ background } as CSSProperties) : undefined;

  if (presentation === 'sheet')
    return (
      <div ref={root} className={`${css['screen']} ${css['sheet']}`} style={style}>
        <div className={css['sheetHead']} data-sheet-handle="">
          <div className={css['grab']} />
          {header && (
            <div className={css['sheetRow']}>
              <span>
                <Button look="plain" style={{ minHeight: 44 }} onClick={close}>
                  {dismiss}
                </Button>
              </span>
              <h1>{titleNode ?? title}</h1>
              <span>{action}</span>
            </div>
          )}
        </div>
        {scroll ? (
          <div ref={setBody} className={css['body']}>
            {children}
          </div>
        ) : (
          children
        )}
        {footer}
      </div>
    );

  const tab = presentation === 'tab';
  return (
    <div ref={root} className={`${css['screen']} ${tab ? css['tab'] : css['push']}`} style={style}>
      {header && tab && scroll && (
        <div className={css['collapsed']} aria-hidden="true" data-on={scrolled ? '' : undefined}>
          {title}
        </div>
      )}
      {header && !tab && (
        <header className={css['header']}>
          <IconButton icon="back" label="Back" stroke={2.2} className={css['back']} onClick={close} />
          <h1>{titleNode ?? title}</h1>
          {action}
        </header>
      )}
      {scroll ? (
        <div
          ref={setBody}
          className={css['body']}
          onScroll={
            tab && header
              ? (e) => {
                  const on = e.currentTarget.scrollTop > 52;
                  if (on !== scrolled) setScrolled(on);
                }
              : undefined
          }
        >
          {header && tab && (
            <header className={css['title']}>
              <h1>{titleNode ?? title}</h1>
              {action}
            </header>
          )}
          {children}
        </div>
      ) : (
        children
      )}
      {footer}
    </div>
  );
}

/** Colours the status bar to match this screen whenever it is on top. */
function useStatusBar(ref: React.RefObject<HTMLElement | null>, active: boolean, color?: string) {
  useEffect(() => {
    if (!active) return;
    const apply = () => {
      const el = ref.current;
      if (!el) return;
      if (color) {
        // Resolve variables by letting the browser compute them.
        const probe = document.createElement('span');
        probe.style.color = color;
        el.append(probe);
        setThemeColor(getComputedStyle(probe).color);
        probe.remove();
      } else setThemeColor(getComputedStyle(el).backgroundColor);
    };
    apply();
    addEventListener('appearance', apply);
    return () => removeEventListener('appearance', apply);
  }, [ref, active, color]);
}
