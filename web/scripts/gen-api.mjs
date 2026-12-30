import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const webRoot = path.resolve(__dirname, '..')
const snapshotPath = path.join(webRoot, 'openapi', 'openapi.yaml')
const siblingPath = path.resolve(webRoot, '..', '..', 'Nexxara-core', 'api', 'openapi.yaml')
const outPath = path.join(webRoot, 'src', 'api', 'schema.d.ts')

const envPath = process.env.NEXXARA_OPENAPI_PATH
let sourcePath = ''

if (envPath && fs.existsSync(envPath)) {
  sourcePath = path.resolve(envPath)
} else if (fs.existsSync(siblingPath)) {
  sourcePath = siblingPath
  fs.mkdirSync(path.dirname(snapshotPath), { recursive: true })
  fs.copyFileSync(siblingPath, snapshotPath)
} else if (fs.existsSync(snapshotPath)) {
  sourcePath = snapshotPath
} else {
  console.error('Could not locate Nexxara-core/api/openapi.yaml or web/openapi/openapi.yaml')
  process.exit(1)
}

fs.mkdirSync(path.dirname(outPath), { recursive: true })
const bin = path.join(webRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'openapi-typescript.cmd' : 'openapi-typescript')

console.log(`[gen-api] Generating TypeScript contract from ${sourcePath}`)
execFileSync(bin, [sourcePath, '-o', outPath], { stdio: 'inherit' })
console.log(`[gen-api] Wrote ${path.relative(webRoot, outPath)}`)
