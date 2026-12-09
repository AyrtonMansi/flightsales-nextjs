'use client';
import { useEffect, useRef, useState } from 'react';
import { safeNext } from '../lib/safeNext';
import { useNotifications } from '../lib/hooks';
import { Icons } from './Icons';

export default function NotificationBell({ user, setPage }) {
  const { items, unreadCount, markRead, markAllRead } = useNotifications(user?.id);
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const onClick = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  if (!user) return null;

  const handleItemClick = async (n) => {
    if (!n.read_at) await markRead(n.id);
    setOpen(false);
    if (n.link && typeof window !== 'undefined') {
      // Notification rows are data; only follow links back into this site.
      window.location.assign(safeNext(n.link));
      return;
    }
    setPage?.('dashboard');
  };

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        type="button"
        className="fs-bell"
        onClick={() => setOpen(!open)}
        aria-label={`Notifications${unreadCount ? ` (${unreadCount} unread)` : ''}`}
      >
        {Icons.bell}
        {unreadCount > 0 && <span className="fs-bell-dot">{unreadCount > 9 ? '9+' : unreadCount}</span>}
      </button>
      {open && (
        <div className="fs-bell-panel" role="menu">
          <div className="fs-bell-head">
            <span>Notifications</span>
            {unreadCount > 0 && (
              <button type="button" onClick={markAllRead}>Mark all read</button>
            )}
          </div>
          {items.length === 0 ? (
            <div className="fs-bell-empty">You&apos;re all caught up.</div>
          ) : (
            <div className="fs-bell-list">
              {items.slice(0, 12).map(n => (
                <button
                  key={n.id}
                  type="button"
                  className={`fs-bell-row${n.read_at ? '' : ' unread'}`}
                  onClick={() => handleItemClick(n)}
                >
                  <p className="fs-bell-row-title">{n.title}</p>
                  {n.body && <p className="fs-bell-row-body">{n.body}</p>}
                  <p className="fs-bell-row-time">{new Date(n.created_at).toLocaleString()}</p>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
