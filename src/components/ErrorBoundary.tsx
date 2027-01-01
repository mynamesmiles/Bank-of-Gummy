import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error?.message || 'Something unexpected happened.' };
  }

  componentDidCatch(error: Error): void {
    console.error('ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      let friendly = this.state.message;
      if (friendly.includes('Quota exceeded')) {
        friendly = 'Daily database quota reached. Please try again tomorrow after midnight Pacific.';
      } else if (friendly.includes('Missing or insufficient permissions')) {
        friendly = 'You do not have permission to access this family record.';
      } else if (friendly.startsWith('{')) {
        try {
          const parsed = JSON.parse(friendly);
          if (parsed?.error) friendly = parsed.error;
        } catch {
          // leave original
        }
      }
      return (
        <div className="min-h-screen bg-[#F9F8F5] flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-[#E5E1D8] rounded-2xl p-8 text-center">
            <h1 className="font-display text-2xl font-semibold text-[#1F2320] mb-3">
              The Gummy Banker paused
            </h1>
            <p className="text-sm text-[#5B615C] mb-6 leading-relaxed">{friendly}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-5 py-2.5 rounded-lg bg-[#1B6F50] text-white text-sm font-medium hover:bg-[#13523B] transition-colors cursor-pointer"
            >
              Reload page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
