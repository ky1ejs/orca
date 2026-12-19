import { describe, expect, it } from 'vitest';
import { isPublicAddress, webhookUrlProblem } from './url-policy.js';

const strict = { allowPrivate: false };

describe('webhookUrlProblem', () => {
  it.each([
    'https://example.com/hook',
    'https://hooks.example.org:8443/a?b=c',
    'https://8.8.8.8/hook',
    'https://[2606:4700:4700::1111]/hook',
  ])('accepts %s', (url) => {
    expect(webhookUrlProblem(url, strict)).toBeNull();
  });

  it.each([
    ['not a url', 'not a valid'],
    ['http://example.com/hook', 'https'],
    ['ftp://example.com/hook', 'https'],
    ['https://user:pass@example.com/hook', 'user name'],
    ['https://example.com/hook#frag', 'fragment'],
    ['https://localhost/hook', 'fully qualified'],
    ['https://intranet/hook', 'fully qualified'],
    ['https://foo.localhost/hook', '.localhost'],
    ['https://orca-db.internal/hook', '.internal'],
    ['https://app.flycast/hook', '.flycast'],
    ['https://printer.local./hook', '.local'],
    ['https://router.home.arpa/hook', '.arpa'],
    ['https://127.0.0.1/hook', 'private'],
    ['https://2130706433/hook', 'private'],
    ['https://0x7f.0.0.1/hook', 'private'],
    ['https://10.1.2.3/hook', 'private'],
    ['https://169.254.169.254/latest', 'private'],
    ['https://172.20.0.1/hook', 'private'],
    ['https://192.168.1.1/hook', 'private'],
    ['https://100.100.1.1/hook', 'private'],
    ['https://[::1]/hook', 'private'],
    ['https://[fdaa::3]/hook', 'private'],
    ['https://[fe80::1]/hook', 'private'],
    ['https://[::ffff:10.0.0.1]/hook', 'private'],
    ['https://[2002:a00:1::]/hook', 'private'],
    [`https://example.com/${'a'.repeat(2000)}`, 'longer'],
  ])('refuses %s', (url, reason) => {
    expect(webhookUrlProblem(url, strict)).toContain(reason);
  });

  it('allows http and private addresses only when told to', () => {
    expect(webhookUrlProblem('http://127.0.0.1:3000/hook', { allowPrivate: true })).toBeNull();
    expect(webhookUrlProblem('ftp://127.0.0.1/hook', { allowPrivate: true })).toContain('https');
  });
});

describe('isPublicAddress', () => {
  it.each(['1.1.1.1', '93.184.216.34', '2606:4700::6810:84e5'])('%s is public', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    '0.0.0.0',
    '127.0.0.1',
    '10.0.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    'fc00::1',
    'ff02::1',
    '2001:db8::1',
    '::ffff:127.0.0.1',
    'example.com',
  ])('%s is not', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});
