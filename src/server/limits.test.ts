import { describe, expect, it } from 'vitest'
import { ipLimitKey, RateLimiter } from './limits'

const rule = { max: 3, windowMs: 60_000, blockMs: 120_000 }

describe('RateLimiter', () => {
  it('blocks a key when its failures pile up within the window, and only that key', () => {
    const limiter = new RateLimiter(rule)
    for (let i = 0; i < 3; i++) {
      expect(limiter.start('a', 0)).toEqual({ allowed: true })
      limiter.finish('a', 0, true)
    }
    expect(limiter.check('a', 1_000)).toEqual({ allowed: false, retryAfterSeconds: 119 })
    expect(limiter.check('b', 1_000)).toEqual({ allowed: true })
    expect(limiter.check('a', 120_001)).toEqual({ allowed: true })
  })

  it('counts attempts in progress, so many at once cannot all pass', () => {
    const limiter = new RateLimiter(rule)
    const decisions = Array.from({ length: 5 }, () => limiter.start('a', 0).allowed)
    expect(decisions).toEqual([true, true, true, false, false])
  })

  it('does not count what went well, nor forgets failures because of it', () => {
    const limiter = new RateLimiter(rule)
    for (let i = 0; i < 2; i++) {
      limiter.start('a', 0)
      limiter.finish('a', 0, true)
    }
    limiter.start('a', 0)
    limiter.finish('a', 0, false)
    expect(limiter.start('a', 0)).toEqual({ allowed: true })
    limiter.finish('a', 0, true)
    expect(limiter.check('a', 0).allowed).toBe(false)
  })

  it('forgets failures older than the window', () => {
    const limiter = new RateLimiter(rule)
    for (let i = 0; i < 2; i++) limiter.hit('a', 0)
    limiter.hit('a', 60_001)
    expect(limiter.check('a', 60_002)).toEqual({ allowed: true })
  })
})

describe('ipLimitKey', () => {
  it.each([
    ['203.0.113.7', '203.0.113.7'],
    [' 203.0.113.7 ', '203.0.113.7'],
    ['::ffff:203.0.113.7', '203.0.113.7'],
    ['2001:db8:1:2:3:4:5:6', '2001:0db8:0001:0002::/64'],
    ['2001:DB8:1:2::ff', '2001:0db8:0001:0002::/64'],
    ['2001:db8::1', '2001:0db8:0000:0000::/64'],
    ['2001:db8:1:2::1%eth0', '2001:0db8:0001:0002::/64'],
    ['::1', '0000:0000:0000:0000::/64'],
    ['64:ff9b::192.0.2.1', '0064:ff9b:0000:0000::/64'],
    ['unknown', 'unknown'],
  ])('%s → %s', (ip, key) => {
    expect(ipLimitKey(ip)).toBe(key)
  })

  it('puts every address of one /64 together, and other /64 apart', () => {
    expect(ipLimitKey('2001:db8:1:2:aaaa::1')).toBe(ipLimitKey('2001:db8:1:2:bbbb::2'))
    expect(ipLimitKey('2001:db8:1:2::1')).not.toBe(ipLimitKey('2001:db8:1:3::1'))
  })
})
