import React from 'react';
import { AlertTriangle, RotateCcw, Home } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }

  componentDidCatch(error: Error): void {
    console.error('[CISOTeam ErrorBoundary]', error);
  }

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        className="min-h-screen flex items-center justify-center p-6"
        style={{ background: 'var(--bg-deep, #061329)', color: '#F8FAFC' }}
      >
        <div className="panel max-w-lg w-full p-6 space-y-4 border border-red-500/40">
          <div className="flex items-center gap-2 text-red-300 font-semibold">
            <AlertTriangle size={18} /> CISOTeam v5.0 View Recovery
          </div>
          <p className="text-xs m-0" style={{ color: 'var(--text-secondary)' }}>
            This module encountered a rendering error and was safely isolated.
          </p>
          <pre className="text-[11px] font-mono p-3 rounded bg-black/40 text-red-200 overflow-x-auto m-0">
            {this.state.message}
          </pre>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => this.setState({ hasError: false, message: '' })}
              className="btn-primary text-xs flex items-center gap-1.5"
            >
              <RotateCcw size={13} /> Retry View
            </button>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.hash = '#/dashboard';
              }}
              className="btn-secondary text-xs flex items-center gap-1.5"
            >
              <Home size={13} /> Return to Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }
}
