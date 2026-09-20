'use client';
import { useState } from 'react';
export default function DealerAvatar({ dealer, style }) {
  const [failed, setFailed] = useState(false);
  const logo = dealer?.logo || dealer?.logo_url;
  const image = typeof logo === 'string' && /^https?:\/\//i.test(logo);
  return (
    <span className="fs-dealer-avatar" style={style} aria-hidden="true">
      {image && !failed ? (
        <img src={logo} alt="" loading="lazy" onError={() => setFailed(true)} />
      ) : (
        (image ? dealer?.name?.slice(0, 2) : logo || dealer?.name?.slice(0, 2))?.toUpperCase()
      )}
    </span>
  );
}
