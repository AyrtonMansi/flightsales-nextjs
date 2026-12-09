// Neutral placeholder shown while a route's data or session is resolving.
export default function RouteLoading({ label = 'Loading' }) {
  return (
    <div className="fs-route-loading" role="status" aria-live="polite">
      <span className="fs-route-loading-spinner" aria-hidden="true" />
      <span className="fs-sr-only">{label}…</span>
    </div>
  );
}
