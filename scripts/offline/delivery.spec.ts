import { execFileSync } from 'node:child_process'
import { it } from 'vitest'
it('isolates delivery source and preserves installed configuration', () => {
  execFileSync(process.execPath, ['--test', 'scripts/offline/layout.test.mjs', 'scripts/offline/install.test.mjs'], { cwd: process.cwd(), stdio: 'pipe', timeout: 30000 })
}, 35000)
