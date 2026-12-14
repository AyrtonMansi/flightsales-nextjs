'use client';
import { useEffect, useState } from 'react';
import Image from 'next/image';
import { authedFetch } from '../lib/authedFetch';

// Only attach a bearer session to our own endpoint for the current listing.
// Ordinary marketplace photos keep their existing Next Image behaviour.
export default function ManagedListingPhoto({ listingId, src, review = false, alt, ...props }) {
  if (!src?.startsWith('/api/launch-photo/')) return <Image src={src} alt={alt} {...props} />;
  const match = /^\/api\/launch-photo\/([0-9a-f-]{36})\/([0-7])$/.exec(src);
  if (!match || match[1] !== listingId) return <span>Photo unavailable</span>;
  const path = `/api/listings/${listingId}/launch-photo/${match[2]}${review ? '?review=1' : ''}`;
  return <PrivatePhoto key={path} path={path} alt={alt} {...props} />;
}

function PrivatePhoto({ path, alt, ...props }) {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl;
    async function load() {
      try {
        const response = await authedFetch(path, { signal: controller.signal, cache: 'no-store', redirect: 'error' });
        if (!response.ok || response.headers.get('content-type') !== 'image/jpeg') throw new Error();
        const image = await response.blob();
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(image);
        setUrl(objectUrl);
      } catch {
        if (!controller.signal.aborted) setUrl('');
      }
    }
    load();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path]);
  if (url === null) return null;
  if (!url) return <span>Photo unavailable</span>;
  return <Image src={url} unoptimized alt={alt} {...props} />;
}
