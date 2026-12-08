/** In-memory limits: the app runs in a single container. */
import { isIPv6 } from 'node:net'

export interface LimitRule {
  /** Events allowed within the window; reaching it blocks the key. */
  max: number
  windowMs: number
  blockMs: number
}

export type LimitDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number }

interface KeyState {
  events: number[]
  blockedUntil: number
  /** Attempts started and not finished yet: they may still count. */
  inFlight: number
}

/** Prunes old keys at most this often, so a check is not a walk of the whole map. */
const PRUNE_EVERY_MS = 10_000

/**
 * Counts events per key (an IP or an email) and blocks the key when they pile
 * up. An attempt counts from its start (see start), so attempts sent at the
 * same time cannot all pass before any of them has failed.
 */
export class RateLimiter {
  private readonly keys = new Map<string, KeyState>()
  private lastPrune = Number.NEGATIVE_INFINITY

  constructor(private readonly rule: LimitRule) {}

  check(key: string, now: number): LimitDecision {
    this.prune(now)
    const state = this.keys.get(key)
    if (!state) return { allowed: true }
    if (state.blockedUntil > now) {
      return { allowed: false, retryAfterSeconds: Math.ceil((state.blockedUntil - now) / 1000) }
    }
    const recent = state.events.filter((t) => t > now - this.rule.windowMs).length
    if (recent + state.inFlight >= this.rule.max) {
      return { allowed: false, retryAfterSeconds: Math.ceil(this.rule.blockMs / 1000) }
    }
    return { allowed: true }
  }

  /**
   * Checks the key and, if allowed, takes one attempt in progress at once
   * (before any await); finish() says whether it counts.
   */
  start(key: string, now: number): LimitDecision {
    const decision = this.check(key, now)
    if (decision.allowed) this.state(key).inFlight++
    return decision
  }

  /** The attempt taken with start() ended: a failed one counts against the key. */
  finish(key: string, now: number, failed: boolean): void {
    const state = this.keys.get(key)
    if (state) state.inFlight = Math.max(0, state.inFlight - 1)
    if (failed) this.hit(key, now)
  }

  hit(key: string, now: number): void {
    const state = this.state(key)
    state.events = state.events.filter((t) => t > now - this.rule.windowMs)
    state.events.push(now)
    if (state.events.length >= this.rule.max) {
      state.blockedUntil = now + this.rule.blockMs
      state.events = []
    }
  }

  clear(key: string): void {
    const state = this.keys.get(key)
    if (!state) return
    state.events = []
    state.blockedUntil = 0
  }

  private state(key: string): KeyState {
    let state = this.keys.get(key)
    if (!state) {
      state = { events: [], blockedUntil: 0, inFlight: 0 }
      this.keys.set(key, state)
    }
    return state
  }

  private prune(now: number): void {
    if (now - this.lastPrune < PRUNE_EVERY_MS && now >= this.lastPrune) return
    this.lastPrune = now
    for (const [key, state] of this.keys) {
      state.events = state.events.filter((t) => t > now - this.rule.windowMs)
      if (state.events.length === 0 && state.blockedUntil <= now && state.inFlight === 0) {
        this.keys.delete(key)
      }
    }
  }
}

/** The eight groups of an IPv6 address, written out (an IPv4 tail as two groups). */
function ipv6Groups(address: string): string[] {
  const [head = '', tail] = address.split('::')
  const groups = (text: string) =>
    text === ''
      ? []
      : text.split(':').flatMap((group) => (group.includes('.') ? ['0', '0'] : [group]))
  const first = groups(head)
  const last = tail === undefined ? [] : groups(tail)
  const zeros = tail === undefined ? [] : Array(8 - first.length - last.length).fill('0')
  return [...first, ...zeros, ...last].map((group) => group.padStart(4, '0'))
}

/**
 * Who an IP is for the limits. An IPv6 address counts by its /64: one
 * connection usually gets a whole /64, so each of its addresses is the same
 * visitor.
 */
export function ipLimitKey(ip: string): string {
  let address = ip.trim().toLowerCase()
  const zone = address.indexOf('%')
  if (zone >= 0) address = address.slice(0, zone)
  // An IPv4 written as IPv6 («::ffff:192.0.2.1») is that IPv4.
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address)
  if (mapped?.[1]) return mapped[1]
  if (!isIPv6(address)) return address
  return `${ipv6Groups(address).slice(0, 4).join(':')}::/64`
}

const MINUTE = 60 * 1000

export interface AuthLimiters {
  /** Failed logins from one IP: 5 in 15 minutes block it for 15 minutes. */
  loginByIp: RateLimiter
  /** Failed logins on one account: 10 in 15 minutes block it for 15 minutes. */
  loginByAccount: RateLimiter
  /** Attempts to create an account from one IP (an email already taken too): 5 in an hour block it for an hour. */
  signupByIp: RateLimiter
  /**
   * Invitation codes that open nothing, from one IP: 10 in 15 minutes block it
   * for 15 minutes (to see an invitation, join or sign up with one).
   */
  invitesByIp: RateLimiter
  /** OAuth clients registered from one IP: 10 in an hour block it for an hour. */
  oauthRegisterByIp: RateLimiter
  /**
   * OAuth clients registered from anywhere: 100 in an hour stop registration
   * for an hour. IPs can be many (or forged, see clientIp); rows cannot.
   */
  oauthRegisterAll: RateLimiter
}

export function defaultAuthLimiters(): AuthLimiters {
  return {
    loginByIp: new RateLimiter({ max: 5, windowMs: 15 * MINUTE, blockMs: 15 * MINUTE }),
    loginByAccount: new RateLimiter({ max: 10, windowMs: 15 * MINUTE, blockMs: 15 * MINUTE }),
    signupByIp: new RateLimiter({ max: 5, windowMs: 60 * MINUTE, blockMs: 60 * MINUTE }),
    invitesByIp: new RateLimiter({ max: 10, windowMs: 15 * MINUTE, blockMs: 15 * MINUTE }),
    oauthRegisterByIp: new RateLimiter({ max: 10, windowMs: 60 * MINUTE, blockMs: 60 * MINUTE }),
    oauthRegisterAll: new RateLimiter({ max: 100, windowMs: 60 * MINUTE, blockMs: 60 * MINUTE }),
  }
}
