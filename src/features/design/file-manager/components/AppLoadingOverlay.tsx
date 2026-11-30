export function AppLoadingOverlay({ busy, message, quiet }: { busy: boolean; message: string; quiet?: boolean }) {
  if (!busy) return null
  // Keep the existing pointer guard while the workspace shows its delayed read indicator.
  if (quiet) return <div className="app-loading-overlay open" aria-hidden="true" style={{ background: 'transparent', backdropFilter: 'none' }} />
  return <div className="app-loading-overlay open" aria-live="polite"><div className="app-loading-panel"><div className="app-loading-spinner" /><div className="app-loading-message">{message}</div></div></div>
}
