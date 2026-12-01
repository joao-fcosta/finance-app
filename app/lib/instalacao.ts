/*
 * Instalação do PWA. O navegador (Chrome/Edge/Android) dispara
 * "beforeinstallprompt" uma vez, logo ao abrir a página: guardamos o
 * evento para que o menu possa oferecer "Instalar app" depois.
 * No iPhone/iPad não existe esse evento: o menu mostra as instruções.
 */

interface EventoInstalacao extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let convite: EventoInstalacao | null = null
const ouvintes = new Set<() => void>()
let iniciado = false

const avisar = () => ouvintes.forEach((ouvinte) => ouvinte())

/** Começa a escutar o convite de instalação (chamar o quanto antes). */
export function iniciarCapturaInstalacao() {
  if (iniciado || typeof window === 'undefined') return
  iniciado = true
  window.addEventListener('beforeinstallprompt', (evento) => {
    evento.preventDefault() // nós decidimos quando mostrar
    convite = evento as EventoInstalacao
    avisar()
  })
  window.addEventListener('appinstalled', () => {
    convite = null
    avisar()
  })
}

export function assinarInstalacao(aoMudar: () => void) {
  ouvintes.add(aoMudar)
  return () => {
    ouvintes.delete(aoMudar)
  }
}

export const podeInstalar = () => convite !== null

/** Abre o diálogo de instalação do navegador. Retorna true se aceito. */
export async function instalar(): Promise<boolean> {
  if (!convite) return false
  const atual = convite
  convite = null
  avisar()
  await atual.prompt()
  const { outcome } = await atual.userChoice
  return outcome === 'accepted'
}

/** Já está aberto como app instalado? */
export function rodandoInstalado(): boolean {
  if (typeof window === 'undefined') return false
  const iosStandalone = (navigator as Navigator & { standalone?: boolean }).standalone === true
  return iosStandalone || window.matchMedia('(display-mode: standalone)').matches
}

/** iPhone/iPad (inclui iPad que se identifica como Mac com toque). */
export function ehIOS(): boolean {
  if (typeof navigator === 'undefined') return false
  return /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}
