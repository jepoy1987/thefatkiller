import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'The Fat Killer',
    short_name: 'TFK',
    description: 'A focused daily plan for sustainable weight management.',
    lang: 'en',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#faf8f5',
    theme_color: '#e95620',
    prefer_related_applications: false,
    icons: [
      { src: '/icons/tfk-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/tfk-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/tfk-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
