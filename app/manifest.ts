import type { MetadataRoute } from 'next';
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Family Space',
    short_name: 'Family Space',
    lang: 'ru',
    description: 'Семейные дела, покупки, планы и финансы',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    background_color: '#fff9fb',
    theme_color: '#7d2944',
    icons: [
      { src: '/family-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/family-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/family-maskable.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
