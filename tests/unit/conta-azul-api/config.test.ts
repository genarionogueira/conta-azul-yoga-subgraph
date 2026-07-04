import { describe, expect, it } from 'vitest'
import {
  contaAzulAcquireMaxWaitMs,
  contaAzulRpm,
  contaAzulRps,
} from '../../../src/lib/conta-azul-api/config.js'

describe('conta-azul-api config', () => {
  it('GivenDefaults_WhenReading_ThenUsesPlanValues', () => {
    delete process.env.CONTA_AZUL_RPS
    delete process.env.CONTA_AZUL_RPM
    delete process.env.CONTA_AZUL_ACQUIRE_MAX_WAIT_MS
    expect(contaAzulRps()).toBe(9)
    expect(contaAzulRpm()).toBe(550)
    expect(contaAzulAcquireMaxWaitMs()).toBe(15_000)
  })

  it('GivenEnv_WhenReading_ThenParsesIntegers', () => {
    process.env.CONTA_AZUL_RPS = '7'
    process.env.CONTA_AZUL_RPM = '400'
    process.env.CONTA_AZUL_ACQUIRE_MAX_WAIT_MS = '5000'
    expect(contaAzulRps()).toBe(7)
    expect(contaAzulRpm()).toBe(400)
    expect(contaAzulAcquireMaxWaitMs()).toBe(5000)
    delete process.env.CONTA_AZUL_RPS
    delete process.env.CONTA_AZUL_RPM
    delete process.env.CONTA_AZUL_ACQUIRE_MAX_WAIT_MS
  })
})
