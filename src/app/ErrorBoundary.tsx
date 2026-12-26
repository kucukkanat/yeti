import { Component, type ReactNode } from 'react';
import { Button } from '../ui/controls.tsx';
import { EmptyState } from '../ui/List.tsx';
import { Screen } from '../ui/Screen.tsx';

/** One broken screen must not take the app down. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean; stale?: boolean }> {
  override state: { failed: boolean; stale?: boolean } = { failed: false };
  static getDerivedStateFromError(e: unknown) {
    // Code of an earlier version that is no longer on the server. Safari, Chrome and Firefox each have their own words for it.
    return { failed: true, stale: /import(ing|ed)? .*module|module script|preload CSS/i.test(e instanceof Error ? e.message : '') };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Screen title="Something broke">
        <EmptyState pose="shrug" title="This screen did not load" action={<Button onClick={() => (this.state.stale && navigator.onLine ? location.reload() : this.setState({ failed: false }))}>Try again</Button>}>
          Check your connection, then try again.
        </EmptyState>
      </Screen>
    );
  }
}
