import Link from 'next/link'
import TelaAviso, { classeBotaoPrincipal } from '@/app/components/TelaAviso'

export const metadata = { title: 'Página não encontrada · Finance' }

export default function NaoEncontrada() {
  return (
    <div className="flex min-h-screen flex-1 flex-col bg-slate-50 dark:bg-slate-950">
      <TelaAviso
        icone="search"
        titulo="Página não encontrada"
        acoes={
          <Link href="/" className={classeBotaoPrincipal}>
            Ir para o início
          </Link>
        }
      >
        O endereço pode ter mudado ou estar incorreto.
      </TelaAviso>
    </div>
  )
}
