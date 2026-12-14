// Web app manifest — name, colours and icons used when the site is added to
// a home screen.
export default function manifest() {
  return {
    name: "FlightSales — Australia's aircraft marketplace",
    short_name: 'FlightSales',
    description: 'Browse and list aircraft for sale across Australia.',
    start_url: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#0a0a0a',
    lang: 'en-AU',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/apple-icon', sizes: '180x180', type: 'image/png' },
    ],
  };
}
