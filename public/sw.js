/*
 * Service worker do Finance.
 *
 * De propósito, NÃO guarda dados financeiros nem respostas das server
 * actions em cache: saldo e lançamentos sempre vêm da rede, para nunca
 * mostrar valores desatualizados. A única coisa guardada é a página
 * "sem conexão", exibida quando uma navegação falha por falta de rede.
 */
const CACHE = 'finance-offline-v1'
const OFFLINE = '/offline.html'

self.addEventListener('install', (evento) => {
  evento.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([OFFLINE, '/icons/icon-192.png'])))
  self.skipWaiting()
})

self.addEventListener('activate', (evento) => {
  evento.waitUntil(
    caches
      .keys()
      .then((chaves) => Promise.all(chaves.filter((chave) => chave !== CACHE).map((chave) => caches.delete(chave))))
      .then(() => self.clients.claim())
  )
})

self.addEventListener('fetch', (evento) => {
  // Só navegações (abrir/trocar de página). Todo o resto segue direto para a rede.
  if (evento.request.mode !== 'navigate') return

  evento.respondWith(fetch(evento.request).catch(() => caches.match(OFFLINE)))
})
