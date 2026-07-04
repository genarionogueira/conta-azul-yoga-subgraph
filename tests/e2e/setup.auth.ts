import { DockerComposeEnvironment, Wait } from 'testcontainers'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')

let compose: Awaited<ReturnType<InstanceType<typeof DockerComposeEnvironment>['up']>>

export async function setup(): Promise<void> {
  compose = await new DockerComposeEnvironment(ROOT, [
    'compose.yaml',
    'compose.override.e2e-auth.yaml',
  ])
    .withWaitStrategy('redis', Wait.forHealthCheck())
    .withWaitStrategy('mongo', Wait.forHealthCheck())
    .withWaitStrategy('yoga-subgraph', Wait.forHealthCheck())
    .up()

  const yogaContainer = compose.getContainer('yoga-subgraph-1')
  const port = yogaContainer.getMappedPort(4000)
  process.env.E2E_BASE_URL = `http://localhost:${port}`
  process.env.E2E_JWT_SECRET = 'e2e-jwt-secret'
}

export async function teardown(): Promise<void> {
  await compose?.down({ removeVolumes: true })
}
