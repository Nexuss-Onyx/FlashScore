import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
  scope?: 'app' | 'panel';
  label?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering issue.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[ErrorBoundary:${this.props.scope || 'panel'}]`, error, info.componentStack);
  }

  private handleReset = () => {
    this.setState({ hasError: false, message: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;

    const isApp = this.props.scope === 'app';
    return (
      <div
        className={
          isApp
            ? 'h-screen w-screen bg-[#0A0A0C] text-[#F5F5F7] flex items-center justify-center p-6'
            : 'flex-1 min-h-[220px] flex items-center justify-center p-6 bg-[#0A0A0C]'
        }
        role="alert"
      >
        <div className="max-w-sm w-full rounded-xl border border-white/[0.1] bg-[#111114] p-6 text-center space-y-3">
          <AlertTriangle className="w-7 h-7 text-zinc-300 mx-auto" />
          <h2 className="font-display text-lg font-bold tracking-tight text-white">
            {isApp ? 'FlashScore recovered from an error' : `${this.props.label || 'Panel'} paused`}
          </h2>
          <p className="text-xs text-zinc-400 break-words">
            {this.state.message || 'Tap retry to restore this view without losing your session.'}
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white text-[#0A0A0C] text-xs font-semibold hover:bg-zinc-200 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
            {isApp && (
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-lg bg-white/[0.08] text-zinc-200 text-xs font-medium hover:bg-white/[0.14] transition-colors"
              >
                Reload window
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
}
