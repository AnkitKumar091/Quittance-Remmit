import { describe, expect, it } from 'vitest';
import { apiBaseUrl } from './config';

describe('apiBaseUrl', () => {
  it.each([undefined, '', '   '])('falls back to localhost for %j', (raw) => {
    expect(apiBaseUrl(raw)).toBe('http://localhost:4000');
  });

  it.each([
    ['https://api.example.com/', 'https://api.example.com'],
    ['https://example.com/api//', 'https://example.com/api'],
    ['http://localhost:4000', 'http://localhost:4000'],
  ])('normalises %j', (raw, expected) => {
    expect(apiBaseUrl(raw)).toBe(expected);
  });

  it('rejects malformed URLs', () => {
    expect(() => apiBaseUrl('localhost:4000/api')).toThrow(/http or https|valid URL/);
    expect(() => apiBaseUrl('not a url')).toThrow(/valid URL/);
  });

  it('rejects non-http schemes', () => {
    expect(() => apiBaseUrl('ftp://example.com')).toThrow(/http or https/);
  });
});
