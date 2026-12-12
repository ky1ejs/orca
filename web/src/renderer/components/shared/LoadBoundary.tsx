import { Component, type ReactNode } from 'react';

interface LoadBoundaryProps {
  /** Shown in place of the children if they fail to load or render. */
  message: string;
  testId: string;
  children: ReactNode;
}

/** Shows a message in place of a lazily loaded part of the app that fails. */
export class LoadBoundary extends Component<LoadBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <div className="p-4 text-body-sm text-fg-muted" data-testid={this.props.testId}>
          {this.props.message}
        </div>
      );
    }
    return this.props.children;
  }
}
