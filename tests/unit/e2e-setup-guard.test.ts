import { describe, expect, it } from 'vitest'

/**
 * Regression guard: E2E tests must never point at the dev Mongo instance.
 *
 * The dev Mongo container publishes 27018 on the host (per compose.dev.yaml),
 * while the E2E stack uses its own isolated Mongo. If someone accidentally sets
 * E2E_MONGO_URL to the dev host port, E2E seed data would pollute the dev
 * database (the root cause of the mcp-cursor-test sale-1/sale-2 pollution).
 *
 * This test fails fast in the E2E environment if that misconfiguration returns.
 */
describe('E2E setup isolation guard', () => {
  it('GivenE2eMongoUrl_WhenChecked_ThenDoesNotPointAtDevHostPort27018', () => {
    const url = process.env.E2E_MONGO_URL ?? ''
    if (!url) {
      // Unit environment — guard only applies when E2E_MONGO_URL is set.
      return
    }

    // The dev stack publishes Mongo on host port 27018. The E2E stack uses a
    // different port (27017 inside its own compose network, or a mapped port
    // that must not be 27018).
    expect(url).not.toMatch(/:27018\b/)

    // Also reject localhost/127.0.0.1 with the dev port — E2E must use the
    // compose service name or a non-dev mapped port.
    expect(url).not.toMatch(/(localhost|127\.0\.0\.1):27018/)
  })
})
