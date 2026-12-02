import { access, readFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { isAbsolute, relative, resolve, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export function validateEnvironment(env) {
  const errors = []
  const required = ['DSH_CONFIG_DIR', 'DSH_HOME', 'DSH_PLATFORM_ORIGIN', 'DSH_CONSOLE_ORIGIN', 'DSH_PLATFORM_SERVICE_TOKEN', 'DSH_GATEWAY_AUTH_TOKENS', 'DEEPSEEK_API_KEY', 'DSH_REGISTRY_ORIGIN', 'DSH_RAG_ORIGIN', 'DSH_RAG_AUTH_ORIGIN', 'DSH_RAG_USERNAME', 'DSH_RAG_PASSWORD']
  for (const key of required) if (!env[key]?.trim()) errors.push(`${key}: required for the shipped full operations profile`)
  for (const key of ['DSH_CONFIG_DIR', 'DSH_HOME', 'DSH_DIAGNOSIS_WORKSPACE', 'DSH_AGENTS_HOME']) {
    if (env[key] && !isAbsolute(env[key])) errors.push(`${key}: must be an absolute path`)
  }
  for (const key of ['DSH_PLATFORM_ORIGIN', 'DSH_CONSOLE_ORIGIN', 'DSH_REGISTRY_ORIGIN', 'DSH_NACOS_CONSOLE_ORIGIN', 'DSH_RAG_ORIGIN', 'DSH_RAG_AUTH_ORIGIN']) {
    if (!env[key]) continue
    try {
      const url = new URL(env[key])
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('origin')
    } catch { errors.push(`${key}: must be an HTTP(S) origin without credentials, path, query or fragment`) }
  }
  for (const [key, fallback] of [['DSH_PORT', '3080'], ['DSH_GATEWAY_PORT', '3081']]) {
    const value = env[key] || fallback
    if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535) errors.push(`${key}: must be an integer from 1 to 65535`)
  }
  if (Number(env.DSH_PORT || 3080) === Number(env.DSH_GATEWAY_PORT || 3081)) errors.push('DSH_GATEWAY_PORT: must differ from DSH_PORT')
  if (env.DSH_CONFIG_DIR && env.DSH_HOME) {
    const a = resolve(env.DSH_CONFIG_DIR); const b = resolve(env.DSH_HOME)
    const inside = (parent, child) => { const path = relative(parent, child); return path === '' || (!path.startsWith('..') && !isAbsolute(path)) }
    if (inside(a, b) || inside(b, a)) errors.push('DSH_CONFIG_DIR / DSH_HOME: must not overlap')
  }
  return errors
}

async function main() {
  const errors = validateEnvironment(process.env)
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  try {
    const manifest = JSON.parse(await readFile(resolve(root, 'manifest.json'), 'utf8'))
    if (manifest.platform !== process.platform || manifest.arch !== process.arch) errors.push('Runtime platform/architecture does not match manifest')
  } catch { errors.push('Cannot read delivery manifest.json') }
  if (process.env.DSH_CONFIG_DIR) {
    for (const file of ['gateway.patch.yml', 'aiops.patch.yml', 'aiops-headless.patch.yml']) {
      try { await access(resolve(process.env.DSH_CONFIG_DIR, file), constants.R_OK) }
      catch { errors.push(`DSH_CONFIG_DIR: missing or unreadable ${file}`) }
    }
  }
  if (process.env.DSH_HOME) {
    try { await access(process.env.DSH_HOME, constants.R_OK | constants.W_OK | constants.X_OK) }
    catch { errors.push('DSH_HOME: directory must exist and be readable/writable by the service account') }
  }
  for (const error of errors) console.error(error)
  if (errors.length) process.exitCode = 1
  else console.log('Configuration preflight passed. Network, credentials and business workflows still require integration acceptance.')
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
