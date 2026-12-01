// Roda o vitest a partir do caminho canônico da pasta do projeto.
//
// No Windows, alguns terminais (ex.: Git Bash) iniciam o Node com a letra
// do drive em minúsculo ("c:\finance-app"). O vitest 5 normaliza para
// "C:/" e acaba carregado duas vezes ("Cannot read properties of undefined
// (reading 'config')"). realpathSync.native devolve o caminho com a grafia
// real ("C:\finance-app"). Em Linux/macOS o caminho já é o mesmo.
//
// Uso: npm test                  (todos os testes)
//      npm test -- tests/x.test  (argumentos repassados ao vitest)
import { spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { join } from 'node:path'

const cwd = realpathSync.native(process.cwd())
const vitest = join(cwd, 'node_modules', 'vitest', 'vitest.mjs')

const resultado = spawnSync(process.execPath, [vitest, 'run', ...process.argv.slice(2)], { cwd, stdio: 'inherit' })
process.exit(resultado.status ?? 1)
