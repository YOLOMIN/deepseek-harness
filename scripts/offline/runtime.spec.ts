import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { it, expect } from 'vitest'
const root = process.env.DSH_DELIVERY_RUNTIME
it.skipIf(root === undefined)('loads Gateway and log plugins using plain Node from the deployed runtime', () => {
  execFileSync(process.execPath, ['--input-type=module', '--eval', 'await import("@deepseek-ai/dsh-gateway"); await import("@deepseek-ai/dsh-aiops-log-controller")'], { cwd: root, stdio: 'pipe', timeout: 30000 })
})
it.skipIf(root === undefined)('includes RAG plugin in the Web resolver dependency list', () => {
  const manifest = resolve(root ?? '.', 'node_modules/@deepseek-ai/dsh-web-app/package.json')
  expect(existsSync(manifest)).toBe(true)
  const result = execFileSync(process.execPath, ['--input-type=module', '--eval', 'import {readFileSync} from "node:fs";const p=JSON.parse(readFileSync("node_modules/@deepseek-ai/dsh-web-app/package.json"));if(!p.dependencies["@deepseek-ai/dsh-aiops-rag-controller"])process.exit(1)'], { cwd: root, stdio: 'pipe', timeout: 30000 })
  expect(result.toString()).toBe('')
})

it.skipIf(root === undefined)('ships the merged native Gateway and compiled CLI without a separate runtime package', () => {
  expect(existsSync(resolve(root ?? '.', 'node_modules/@deepseek-ai/dsh-gateway/lib/index.js'))).toBe(true)
  expect(existsSync(resolve(root ?? '.', 'node_modules/@deepseek-ai/dsh-aiops-operations-runtime'))).toBe(false)
  expect(existsSync(resolve(root ?? '.', 'node_modules/@deepseek-ai/dsh/lib/bin.js'))).toBe(true)
})
