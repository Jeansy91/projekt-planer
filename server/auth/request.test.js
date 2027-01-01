import { describe, it, expect } from 'vitest';
import { createClientAddress, parseProxies } from './clientAddress.js';
import { createOriginCheck } from './origin.js';
import { codeAt, checkCode, isSecret, newSecret, openSecret, sealSecret, uriOf } from './totp.js';

describe('client address', () => {
  // As in a container of the compose stack, with a second network
  const interfaces = {
    lo: [{ internal: true, cidr: '127.0.0.1/8' }],
    eth0: [{ internal: false, cidr: '172.18.0.2/16' }, { internal: false, cidr: 'fd00::2/64' }],
    eth1: [{ internal: false, cidr: '10.0.0.5/24' }, { internal: false, cidr: null }],
  };
  const byDefault = createClientAddress(null, interfaces);

  it('ignores X-Forwarded-For of a public peer', () => {
    expect(byDefault('203.0.113.7', '198.51.100.1')).toBe('203.0.113.7');
    expect(byDefault('203.0.113.7', '10.0.0.1, 127.0.0.1')).toBe('203.0.113.7');
  });

  it.each(['192.168.1.20', '100.64.0.9', '10.8.0.3', '172.19.0.3', 'fd01::9'])(
    'ignores it of a private peer outside its networks, such as %s', (peer) => {
      expect(byDefault(peer, '198.51.100.1')).not.toBe('198.51.100.1');
    });

  it('takes the last entry of a peer in its network or on the host, which is what the proxy added', () => {
    expect(byDefault('172.18.0.3', '198.51.100.1')).toBe('198.51.100.1');
    // The client cannot choose its address by sending one of its own
    expect(byDefault('172.18.0.3', '192.0.2.99, 198.51.100.1')).toBe('198.51.100.1');
    expect(byDefault('::ffff:127.0.0.1', '::ffff:198.51.100.1')).toBe('198.51.100.1');
  });

  it('counts the peer if a proxy says nothing or nonsense', () => {
    expect(byDefault('10.0.0.2', undefined)).toBe('10.0.0.2');
    expect(byDefault('10.0.0.2', 'unknown')).toBe('10.0.0.2');
    expect(byDefault(undefined, '198.51.100.1')).toBe('unknown');
  });

  it('walks back over several listed proxies', () => {
    const address = createClientAddress(parseProxies('10.0.0.0/8, 192.0.2.10'));
    expect(address('10.0.0.2', '198.51.100.1, 192.0.2.10')).toBe('198.51.100.1');
    expect(address('10.0.0.2', '6.6.6.6, 198.51.100.1, 10.1.1.1')).toBe('198.51.100.1');
    // A private address outside the list is no proxy
    expect(address('172.18.0.3', '198.51.100.1')).toBe('172.18.0.3');
  });

  it('believes nobody with none', () => {
    expect(createClientAddress(parseProxies('none'))('127.0.0.1', '198.51.100.1')).toBe('127.0.0.1');
  });

  it('counts an IPv6 client per /64', () => {
    const one = byDefault('2001:db8:1:2:aaaa::1', undefined);
    expect(one).toBe('2001:db8:1:2::/64');
    expect(byDefault('2001:0db8:0001:0002:ffff:ffff:ffff:ffff', undefined)).toBe(one);
    expect(byDefault('2001:db8:1:3::1', undefined)).not.toBe(one);
    expect(byDefault('fd00::2', '2001:db8:1:2::5')).toBe(one);
  });

  it.each(['10.0.0.0/33', 'proxy', '10.0.0.0/8/1', '10.0.0.1/x'])('refuses the proxy %s', (value) => {
    expect(() => parseProxies(value)).toThrow('TRUSTED_PROXIES');
  });
});

describe('own origin', () => {
  it('allows http and https under a second name of an http installation', () => {
    const plain = createOriginCheck('http://192.168.1.5:8080');
    expect(plain.allows({ origin: 'http://nas.local:8080', host: 'nas.local:8080' })).toBe(true);
    expect(plain.allows({ origin: 'https://nas.example', host: 'nas.example' })).toBe(true);
  });

  const origins = createOriginCheck('https://app.example/');

  it.each([
    [{ origin: 'https://app.example' }],
    // A proxy that rewrites Host leaves the configured address
    [{ origin: 'https://app.example', host: 'app:80' }],
    // A second name of the server, such as its address in the LAN
    [{ origin: 'https://192.168.1.5:8443', host: '192.168.1.5:8443' }],
    [{ origin: 'https://other.example', host: 'other.example:443' }],
    [{ fetchSite: 'same-origin' }],
  ])('allows %o', (headers) => {
    expect(origins.allows(headers)).toBe(true);
  });

  it.each([
    [{}],
    [{ fetchSite: 'same-site' }],
    [{ fetchSite: 'none' }],
    [{ origin: 'null', host: 'app.example', fetchSite: 'same-origin' }],
    [{ origin: 'https://evil.example', host: 'app.example' }],
    [{ origin: 'https://sub.app.example', host: 'app.example' }],
    [{ origin: 'https://app.example.evil.example', host: 'app.example' }],
    [{ origin: 'http://app.example', host: 'app:80' }],
    // Plain http of an https installation: the Secure cookie would be dropped
    [{ origin: 'http://192.168.1.5:8080', host: '192.168.1.5:8080' }],
    [{ origin: 'https://192.168.1.5/path', host: '192.168.1.5' }],
    [{ origin: 'file://app', host: 'app' }],
  ])('refuses %o', (headers) => {
    expect(origins.allows(headers)).toBe(false);
  });

  it('names the address to open in the refusal', () => {
    expect(origins.refusal()).toContain('https://app.example (PROJEKT_PLANER_URL)');
  });
});

describe('codes of authenticator apps', () => {
  const key = 'k'.repeat(40);

  it('stores secrets encrypted and reads them again', async () => {
    const secret = newSecret();
    expect(isSecret(secret)).toBe(true);
    const sealed = await sealSecret(key, secret);
    expect(sealed).not.toContain(secret);
    expect(await openSecret(key, sealed)).toBe(secret);
    await expect(openSecret('x'.repeat(40), sealed)).rejects.toThrow();
  });

  it('accepts the code of now and nothing else', async () => {
    const secret = newSecret();
    const code = await codeAt(secret);
    expect(await checkCode(secret, code)).toBe(true);
    expect(await checkCode(secret, String((Number(code) + 500000) % 1000000).padStart(6, '0'))).toBe(false);
    expect(await checkCode(secret, ` ${code}`)).toBe(false);
  });

  // The test vector of RFC 6238 for SHA-1
  it('agrees with RFC 6238', async () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    const now = Date.now;
    Date.now = () => 59000;
    try {
      expect(await codeAt(secret)).toBe('287082');
    } finally {
      Date.now = now;
    }
    expect(uriOf(secret, 'a@b.de')).toBe(`otpauth://totp/Projekt-Planer:a%40b.de?secret=${secret}&issuer=Projekt-Planer&digits=6&period=30`);
  });
});
