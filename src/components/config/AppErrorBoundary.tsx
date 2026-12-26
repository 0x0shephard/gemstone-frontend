import { Component, type ReactNode } from 'react';
import { captureError } from '@/lib/telemetry';
import { ErrorScreen } from './ErrorScreen';

interface State {
  failed: boolean;
  error?: unknown;
}

/** Catches render errors. Kept free of Sentry so the entry file does not carry it. */
export class AppErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false };

  static getDerivedStateFromError(error: unknown): State {
    return { failed: true, error };
  }

  componentDidCatch(error: unknown) {
    captureError(error);
  }

  render() {
    if (this.state.failed) {
      return <ErrorScreen error={this.state.error} />;
    }
    return this.props.children;
  }
}
