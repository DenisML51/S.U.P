import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';

const production = {
  NODE_ENV: 'production',
  DATABASE_URL: 'postgres://itd_api:local-test@postgres/into_the_dark',
  JWT_SECRET: 'production-config-test-secret-not-used-for-signing',
};

describe('production configuration', () => {
  it('defaults to administrator-issued accounts, secure cookies and rate limiting', () => {
    expect(loadConfig(production)).toMatchObject({
      REGISTRATION_ENABLED: false,
      COOKIE_SECURE: true,
      RATE_LIMIT_ENABLED: true,
    });
  });

  it.each([
    ['REGISTRATION_ENABLED', 'true'],
    ['COOKIE_SECURE', 'false'],
    ['RATE_LIMIT_ENABLED', 'false'],
    ['TRUST_PROXY', 'true'],
    ['JWT_SECRET', 'change-me-to-a-long-random-string-of-48-chars'],
  ])('rejects unsafe %s', (key, value) => {
    expect(() => loadConfig({ ...production, [key]: value })).toThrow(key);
  });

  it('supports direct HTTP through exactly one proxy with administrator-issued accounts', () => {
    const directHttp = { ...production, ALLOW_INSECURE_HTTP: 'true', COOKIE_SECURE: 'false', TRUST_PROXY: '1' };
    expect(loadConfig(directHttp)).toMatchObject({
      COOKIE_SECURE: false,
      REGISTRATION_ENABLED: false,
      RATE_LIMIT_ENABLED: true,
      TRUST_PROXY: 1,
    });
    expect(() => loadConfig({ ...directHttp, TRUST_PROXY: '2' })).toThrow('ALLOW_INSECURE_HTTP');
    expect(() => loadConfig({ ...directHttp, REGISTRATION_ENABLED: 'true' })).toThrow('REGISTRATION_ENABLED');
  });
});
