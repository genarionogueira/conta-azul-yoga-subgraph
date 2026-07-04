export type WaitPolicy = 'block' | { maxWaitMs: number }

export interface RateGateConfig {
  keyPrefix: string
  requestsPerSecond: number
  requestsPerMinute: number
  waitPolicy: WaitPolicy
}

export interface RateGate {
  acquire(scopeKey: string): Promise<void>
}
