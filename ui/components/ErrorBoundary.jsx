import { Component } from 'react';
import { Button } from './Button.jsx';

/**
 * Keeps one broken view from taking the whole window down: it shows what went
 * wrong, with Try again (re-render) and Copy details (for a bug report).
 * `resetKey` changes (for example another chat) also clear the error.
 */
export class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null, info: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { this.setState({ info }); console.error('Deylan view error:', error, info?.componentStack); }
  componentDidUpdate(previous) { if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null, info: null }); }
  render() {
    const { error, info } = this.state;
    if (!error) return this.props.children;
    const details = `${this.props.label || 'View'}: ${error?.stack || error}\n${info?.componentStack || ''}`.slice(0, 6000);
    const copy = () => { try { (window.myai?.call?.('copyText', { text: details }) || navigator.clipboard?.writeText(details))?.catch?.(() => {}); } catch { /* Nothing to copy to. */ } };
    return <div className={'deylan-error-boundary' + (this.props.compact ? ' compact' : '')} role="alert">
      <strong>{this.props.compact ? 'This part could not be shown.' : 'Something went wrong in this view.'}</strong>
      <span>{String(error?.message || error).slice(0, 300)}</span>
      <div className="button-row">
        <Button size="sm" onClick={() => this.setState({ error: null, info: null })}>Try again</Button>
        <Button size="sm" variant="secondary" onClick={copy}>Copy details</Button>
      </div>
    </div>;
  }
}
