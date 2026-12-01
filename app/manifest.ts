import type { MetadataRoute } from 'next'

/** Manifest do PWA (servido em /manifest.webmanifest; o Next adiciona o <link>). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'Finance — Controle Financeiro',
    short_name: 'Finance',
    description: 'Organize suas receitas, despesas, cartões e contas recorrentes.',
    lang: 'pt-BR',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#f8fafc',
    theme_color: '#059669',
    categories: ['finance', 'productivity'],
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [
      { name: 'Lançamentos', short_name: 'Lançamentos', url: '/', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
      { name: 'Cartões', short_name: 'Cartões', url: '/cartoes', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] },
    ],
  }
}
