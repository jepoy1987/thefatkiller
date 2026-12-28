import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'The Fat Killer',
    short_name: 'TFK',
    description: 'Your TFK daily wellness plan for sustainable progress.',
    lang: 'en',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#fafaf5',
    theme_color: '#c8fa24',
    prefer_related_applications: false,
    icons: [
      { src: '/icons/tfk-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/tfk-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/tfk-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
