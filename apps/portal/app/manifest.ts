export default function manifest() {
  return {
    name: 'My account',
    short_name: 'Account',
    start_url: '/',
    display: 'standalone' as const,
    background_color: '#e8f2f1',
    theme_color: '#0e5a66',
    icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' }],
  };
}
