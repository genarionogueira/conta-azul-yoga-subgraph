export { createRateGate } from './create-rate-gate.js'
export { HttpRateLimitError, RateGateTimeoutError } from './errors.js'
export { ACQUIRE_LUA, redisAcquireSlot, scopeKeys } from './redis-acquire.js'
export type { RateGate, RateGateConfig, WaitPolicy } from './types.js'
