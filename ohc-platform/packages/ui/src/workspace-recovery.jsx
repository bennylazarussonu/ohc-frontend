import { Component } from 'react';

export class WorkspaceRecovery extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }

  render() {
    if (this.state.failed) return <main className="workspace-startup" aria-label="Workspace recovery">
      <div className="workspace-startup-brand">ITROSH</div>
      <h1>We couldn’t open this screen</h1>
      <p role="alert">Reload this workspace to try again. Nothing will be submitted automatically.</p>
      <a className="workspace-startup-reload" href={window.location.href}>Reload workspace</a>
    </main>;
    return this.props.children;
  }
}
