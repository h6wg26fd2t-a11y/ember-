// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { sanitizeThemeColor } from '../../src/business/websiteSafety.ts';

describe('website theme colour safety', () => {
  it('accepts six-digit hexadecimal colours', () => {
    expect(sanitizeThemeColor('#12aBcF')).toBe('#12aBcF');
  });

  it('falls back for malformed, non-string, and CSS-injection values', () => {
    for (const value of ['red', '#123', '#12345678', ');}</style><script>alert(1)</script>', null, 42]) {
      expect(sanitizeThemeColor(value, '#287b59')).toBe('#287b59');
    }
  });
});
