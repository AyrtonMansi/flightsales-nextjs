import { ImageResponse } from 'next/og';
import { BRAND_MARK_PATH, BRAND_ACCENT } from '@/lib/brandMark';

export const alt = "FlightSales — Australia's aircraft marketplace";
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

// Default social card for every page that does not supply its own image
// (listings use their first photo).
export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: 72, background: '#0a0a0a', color: '#ffffff' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
          <div style={{ width: 72, height: 72, borderRadius: 18, background: BRAND_ACCENT, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg width="44" height="44" viewBox="0 0 16 16" style={{ transform: 'rotate(45deg)' }}>
              <path d={BRAND_MARK_PATH} fill="#ffffff" />
            </svg>
          </div>
          <div style={{ display: 'flex', fontSize: 40, fontWeight: 700, letterSpacing: -1 }}>
            FlightSales<span style={{ color: BRAND_ACCENT, fontWeight: 400 }}>.com.au</span>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
          <div style={{ display: 'flex', fontSize: 84, fontWeight: 700, letterSpacing: -3, lineHeight: 1.05 }}>
            Australia’s aircraft marketplace
          </div>
          <div style={{ display: 'flex', fontSize: 32, color: 'rgba(255,255,255,0.7)' }}>
            Aeroplanes, helicopters and light sport aircraft from dealers and private sellers.
          </div>
        </div>
      </div>
    ),
    size,
  );
}
