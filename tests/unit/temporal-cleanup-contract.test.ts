import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const repoRoot = path.join(import.meta.dirname, '../..')
const srcRoot = path.join(repoRoot, 'src')

function walkTsFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...walkTsFiles(full))
    } else if (entry.name.endsWith('.ts')) {
      files.push(full)
    }
  }
  return files
}

describe('temporal cleanup contract', () => {
  it('GivenProductionSrc_WhenScanned_ThenEnqueueJobIsNotExportedFromJobStream', () => {
    const jobStream = fs.readFileSync(
      path.join(srcRoot, 'lib/jobs/job-stream.ts'),
      'utf8'
    )
    expect(jobStream).not.toMatch(/export async function enqueueJob/)
  })

  it('GivenProductionSrc_WhenScanned_ThenJobStreamKeyIsNotDefined', () => {
    const config = fs.readFileSync(
      path.join(srcRoot, 'lib/conta-azul-api/config.ts'),
      'utf8'
    )
    expect(config).not.toMatch(/export function jobStreamKey/)
    expect(config).not.toMatch(/JOB_STREAM_KEY/)
  })

  it('GivenProductionSrc_WhenScanned_ThenCleanupStoreDataClientIsAbsent', () => {
    const cleanupPath = path.join(srcRoot, 'lib/worker-client/cleanup-store-data.ts')
    expect(fs.existsSync(cleanupPath)).toBe(false)
  })

  it('GivenSyncSchema_WhenParsed_ThenHardDeleteMutationsAreAbsent', () => {
    const schema = fs.readFileSync(
      path.join(srcRoot, 'schema/sync/schema.graphql'),
      'utf8'
    )
    expect(schema).not.toContain('disconnectStoreData(')
    expect(schema).not.toContain('deleteStoreSaleItemsPhase(')
    expect(schema).not.toContain('deleteStoreSalesPhase(')
    expect(schema).not.toContain('deleteStoreCategoriesPhase(')
    expect(schema).not.toContain('deleteStoreVendedoresPhase(')
    expect(schema).not.toContain('type DisconnectStoreDataResult')
    expect(schema).not.toContain('type DeletePhaseResult')
  })

  it('GivenDeployYml_WhenParsed_ThenTemporalSecretsAreConfigured', () => {
    const deploy = fs.readFileSync(path.join(repoRoot, 'config/deploy.yml'), 'utf8')
    expect(deploy).toContain('- TEMPORAL_ADDRESS')
    expect(deploy).toContain('- TEMPORAL_NAMESPACE')
    expect(deploy).toContain('- TEMPORAL_TASK_QUEUE')
  })

  it('GivenProductionSrc_WhenScanned_ThenNoExecutorAutoDrainComments', () => {
    const srcFiles = walkTsFiles(srcRoot)
    const combined = srcFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n')
    expect(combined).not.toMatch(/executor auto-drains/i)
  })
})
