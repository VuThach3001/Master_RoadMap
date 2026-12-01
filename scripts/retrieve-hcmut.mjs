import { execFileSync } from 'node:child_process'
import { createDecipheriv, generateKeyPairSync, privateDecrypt, randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout } from 'node:timers/promises'

const repository = 'VuThach3001/Master_RoadMap'
const workflow = 'hcmut-sign-in-check.yml'
const output = process.argv[2]

function gh(...args) {
  return execFileSync('gh', [...args, '--repo', repository], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: args[1] === 'watch' ? 600_000 : 30_000,
  }).trim()
}

function decryptReport(privateKey, path) {
  const { wrappedKey, iv, tag, ciphertext } = JSON.parse(readFileSync(path, 'utf8'))
  const key = privateDecrypt({ key: privateKey, oaepHash: 'sha256' }, Buffer.from(wrappedKey, 'base64'))
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'))
  decipher.setAuthTag(Buffer.from(tag, 'base64'))
  return JSON.parse(Buffer.concat([decipher.update(Buffer.from(ciphertext, 'base64')), decipher.final()]))
}

async function main() {
  if (!output) {
    console.error('Usage: node scripts/retrieve-hcmut.mjs path-to-private-report.json')
    process.exitCode = 1
    return
  }
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 3072 })
  const publicKeyText = publicKey.export({ format: 'der', type: 'spki' }).toString('base64')
  const requestId = 'hcmut-report-' + randomUUID()
  gh('workflow', 'run', workflow, '--ref', 'main',
    '-f', 'report_request_id=' + requestId, '-f', 'report_public_key=' + publicKeyText)

  let runId
  for (let attempt = 0; attempt < 15 && !runId; attempt += 1) {
    const runs = JSON.parse(gh('run', 'list', '--workflow', workflow, '--event', 'workflow_dispatch',
      '--limit', '25', '--json', 'displayTitle,databaseId'))
    runId = runs.find((run) => run.displayTitle === requestId)?.databaseId
    if (!runId) await setTimeout(4_000)
  }
  if (!runId) throw new Error('GitHub did not list the dispatched run.')
  console.error('Waiting for GitHub Actions run ' + runId)
  gh('run', 'watch', String(runId), '--exit-status', '--interval', '8')

  const dir = mkdtempSync(join(tmpdir(), 'hcmut-report-'))
  const encryptedFile = join(dir, 'hcmut-monitor-sample.enc.json')
  try {
    gh('run', 'download', String(runId), '--name', 'hcmut-encrypted-sample', '--dir', dir)
    const report = decryptReport(privateKey, encryptedFile)
    writeFileSync(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    console.error('Wrote the decrypted report to ' + output)
  } finally {
    try { unlinkSync(encryptedFile) } catch (error) { if (error.code !== 'ENOENT') throw error }
    rmdirSync(dir)
  }
}

main().catch((error) => {
  console.error(error.code === 'EEXIST'
    ? 'The report file already exists. Choose a new path.'
    : 'Could not retrieve the report. Check the GitHub CLI connection and the workflow run.')
  process.exitCode = 1
})
