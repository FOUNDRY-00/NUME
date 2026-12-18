import { describe, expect, it } from 'vitest';
import { backoffSeconds, isPermanentBounceError, MAX_ATTEMPTS } from '../src/emails.js';

describe('email retry backoff (Phase 16)', () => {
  it('doubles from the base and caps at one hour', () => {
    expect(backoffSeconds(1)).toBe(30);
    expect(backoffSeconds(2)).toBe(60);
    expect(backoffSeconds(3)).toBe(120);
    expect(backoffSeconds(4)).toBe(240);
    expect(backoffSeconds(9)).toBe(3600);
  });

  it('exposes the terminal attempt count', () => {
    expect(MAX_ATTEMPTS).toBe(5);
  });

  it('detects permanent SMTP bounce codes for suppression', () => {
    expect(isPermanentBounceError(new Error('550 5.1.1 User unknown'))).toBe(true);
    expect(isPermanentBounceError('554 permanent failure')).toBe(true);
    expect(isPermanentBounceError(new Error('421 service temporarily unavailable'))).toBe(false);
    expect(isPermanentBounceError(new Error('ETIMEDOUT'))).toBe(false);
  });
});
