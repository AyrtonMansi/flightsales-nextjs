"use client";
import { useRef, useState } from "react";
import Image from "next/image";
import { Icons } from "./Icons";
import { useDialog } from "../lib/useDialog";
import { isJustListed } from "../lib/format";

export default function AircraftImage({
  listing,
  className = "",
  size = "md",
  style = {},
  showGallery = false,
  eager = false,
}) {
  const images = (Array.isArray(listing.images) ? listing.images : []).filter(
    (src) => typeof src === "string" && src,
  );
  const [index, setIndex] = useState(0);
  const [failed, setFailed] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const dialogRef = useRef(null);
  useDialog({
    open: expanded,
    onClose: () => setExpanded(false),
    containerRef: dialogRef,
  });
  const imageUrl = images[index] || images[0];
  const hasImage = imageUrl && failed !== imageUrl;
  const change = (direction) =>
    setIndex(
      (current) => (current + direction + images.length) % images.length,
    );
  // Swipe between photos on touch screens. Horizontal intent only, so a
  // vertical page scroll that starts on the photo is never hijacked.
  const touchStart = useRef(null);
  const swipeHandlers = showGallery && images.length > 1 ? {
    onTouchStart: (event) => {
      const t = event.touches[0];
      touchStart.current = { x: t.clientX, y: t.clientY };
    },
    onTouchEnd: (event) => {
      const start = touchStart.current;
      touchStart.current = null;
      if (!start) return;
      const t = event.changedTouches[0];
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.5) change(dx < 0 ? 1 : -1);
    },
  } : {};
  const isHero = size === "lg" || size === "full";
  const heights = { sm: "140px", md: "210px", lg: "440px", full: "100%" };
  const fallback = (
    <div className="fs-photo-placeholder">
      {Icons.plane}
      <span>{imageUrl ? "Photo unavailable" : "Photos not supplied"}</span>
    </div>
  );
  return (
    <>
      <div
        className={`fs-aircraft-photo ${className}`}
        {...swipeHandlers}
        style={{
          height: heights[size],
          position: "relative",
          overflow: "hidden",
          borderRadius: style.borderRadius || 0,
          background: "#edf2f4",
          ...style,
        }}
      >
        {hasImage ? (
          <Image
            src={imageUrl} unoptimized={imageUrl?.startsWith('/api/launch-photo/')}
            alt={`${listing.title || "Aircraft"} — photo ${index + 1} of ${images.length}`}
            fill
            sizes={
              isHero
                ? "(max-width: 960px) 100vw, 850px"
                : size === "sm"
                  ? "160px"
                  : "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 400px"
            }
            preload={isHero}
            loading={isHero || eager ? "eager" : "lazy"}
            fetchPriority={isHero ? "high" : undefined}
            onError={() => setFailed(imageUrl)}
            style={{ objectFit: "cover" }}
          />
        ) : (
          fallback
        )}
        {isHero && isJustListed(listing) && <span className="fs-photo-new">New</span>}
        {showGallery && images.length > 1 && (
          <>
            <button
              type="button"
              className="fs-photo-arrow prev"
              aria-label="Previous aircraft photo"
              onClick={() => change(-1)}
            >
              {Icons.chevronLeft}
            </button>
            <button
              type="button"
              className="fs-photo-arrow next"
              aria-label="Next aircraft photo"
              onClick={() => change(1)}
            >
              {Icons.chevronRight}
            </button>
          </>
        )}
        {images.length > 0 && (
          <span
            className="fs-photo-count"
            aria-live={showGallery ? "polite" : undefined}
          >
            {Icons.camera}{" "}
            {showGallery ? `${index + 1} / ${images.length}` : images.length}
          </span>
        )}
        {showGallery && hasImage && (
          <button
            type="button"
            className="fs-photo-expand"
            onClick={() => setExpanded(true)}
          >
            View full photo ↗
          </button>
        )}
      </div>
      {showGallery && images.length > 1 && (
        <div
          className="fs-photo-thumbs"
          role="group"
          aria-label="Choose an aircraft photo"
        >
          {images.map((src, photoIndex) => (
            <button
              key={photoIndex}
              type="button"
              aria-label={`Show aircraft photo ${photoIndex + 1}`}
              aria-pressed={index === photoIndex}
              onClick={() => setIndex(photoIndex)}
            >
              <Image src={src} unoptimized={src?.startsWith('/api/launch-photo/')} alt="" fill sizes="96px" style={{ objectFit: "cover" }} />
            </button>
          ))}
        </div>
      )}
      {expanded && (
        <div
          className="fs-photo-overlay"
          onClick={(event) => {
            if (event.target === event.currentTarget) setExpanded(false);
          }}
        >
          <section
            ref={dialogRef}
            className="fs-photo-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={`Photos of ${listing.title || "aircraft"}`}
            onKeyDown={(event) => {
              if (event.key === "ArrowLeft" && images.length > 1) change(-1);
              if (event.key === "ArrowRight" && images.length > 1) change(1);
            }}
          >
            <header>
              <span>{listing.title}</span>
              <button
                type="button"
                className="fs-icon-button"
                aria-label="Close photo viewer"
                onClick={() => setExpanded(false)}
              >
                {Icons.x}
              </button>
            </header>
            <div className="fs-photo-full">
              {hasImage ? (
                <Image
                  src={imageUrl} unoptimized={imageUrl?.startsWith('/api/launch-photo/')}
                  alt={`${listing.title || "Aircraft"} — photo ${index + 1}`}
                  fill
                  sizes="95vw"
                  style={{ objectFit: "contain" }}
                  onError={() => setFailed(imageUrl)}
                />
              ) : (
                fallback
              )}
            </div>
            <footer>
              <button
                type="button"
                className="fs-icon-button"
                aria-label="Previous photo"
                disabled={images.length < 2}
                onClick={() => change(-1)}
              >
                {Icons.chevronLeft}
              </button>
              <span role="status">
                {index + 1} of {images.length}
              </span>
              <button
                type="button"
                className="fs-icon-button"
                aria-label="Next photo"
                disabled={images.length < 2}
                onClick={() => change(1)}
              >
                {Icons.chevronRight}
              </button>
            </footer>
          </section>
        </div>
      )}
    </>
  );
}
