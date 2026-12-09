// A person's avatar, drawn locally from their initials. Nothing about the
// user is sent to a third-party image service, and there is no image to fail.
export function initialsFor(user) {
  const name = (user?.full_name || '').trim();
  if (name) {
    const parts = name.split(/\s+/);
    return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
  }
  return (user?.email?.[0] || '?').toUpperCase();
}

export default function UserAvatar({ user, size = 32, className = '' }) {
  return (
    <span
      className={`fs-user-avatar ${className}`.trim()}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}
      aria-hidden="true"
    >
      {initialsFor(user)}
    </span>
  );
}
