import { Component, type ReactNode } from 'react';
import { Button } from '../ui/controls.tsx';
import { EmptyState } from '../ui/List.tsx';
import { Screen } from '../ui/Screen.tsx';

/** One broken screen must not take the app down. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <Screen title="Something broke">
        <EmptyState pose="shrug" title="This screen did not load" action={<Button onClick={() => this.setState({ failed: false })}>Try again</Button>}>
          Check your connection, then try again.
        </EmptyState>
      </Screen>
    );
  }
}
