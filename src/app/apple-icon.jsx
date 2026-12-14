import { ImageResponse } from 'next/og';
import { BRAND_MARK_PATH, BRAND_ACCENT } from '@/lib/brandMark';

export const size = { width: 180, height: 180 };
export const contentType = 'image/png';

// Home-screen icon. iOS masks the corners itself, so the tile is full-bleed.
export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: BRAND_ACCENT }}>
        <svg width="180" height="180" viewBox="0 0 64 64">
          <path d={BRAND_MARK_PATH} fill="#ffffff" />
        </svg>
      </div>
    ),
    size,
  );
}
