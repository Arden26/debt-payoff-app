import { Component } from 'react';
import { reportCrash } from '../../lib/crashReport.js';

/**
 * A crash on one page must never leave a blank screen: the tab bar stays, and the person gets a
 * way out. Keyed by page in App.jsx, so moving to another page clears it.
 */
export class PageBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) { return { error }; }

  componentDidCatch(error, info) {
    // eslint-disable-next-line no-console
    console.error('Page crashed:', error);
    reportCrash(error, { where: this.props.root ? 'app' : 'page', componentStack: info?.componentStack });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" style={{ padding: '32px 20px', textAlign: 'center' }}>
        <h2 style={{ fontSize: 20, fontWeight: 600, marginBottom: 8 }}>This page hit a problem</h2>
        <p style={{ opacity: 0.7, marginBottom: 20 }}>Your data is safe, and the problem has been reported. Try again, or go back to Today.</p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
          <button type="button" className="btn-primary" onClick={() => this.setState({ error: null })}>Try again</button>
          <button type="button" className="btn-secondary" onClick={() => { window.location.hash = ''; }}>Go to Today</button>
        </div>
      </div>
    );
  }
}
