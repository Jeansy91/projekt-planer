// The address the limits count by. A forwarded address is only believed from a
// proxy: anyone else could send any value.
import { BlockList, isIP } from 'node:net';

const PRIVATE = [
  ['127.0.0.0', 8], ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16],
  // Also the carrier grade range, which Tailscale uses
  ['100.64.0.0', 10], ['::1', 128], ['fc00::', 7], ['fe80::', 10],
];

const family = (address) => (isIP(address) === 6 ? 'ipv6' : 'ipv4');

const listOf = (ranges) => {
  const list = new BlockList();
  for (const [address, bits] of ranges) {
    if (bits === undefined) list.addAddress(address, family(address));
    else list.addSubnet(address, bits, family(address));
  }
  return list;
};

// `::ffff:192.0.2.1` is the IPv4 address
const clean = (value) => {
  const address = (value ?? '').trim().replace(/^\[(.*)\]$/, '$1').split('%')[0];
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  const result = mapped ?? address;
  return isIP(result) ? result : null;
};

// One IPv6 network is one client: it holds more addresses than any limit
const network = (address) => {
  if (isIP(address) !== 6) return address;
  const [head, tail] = address.toLowerCase().split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array(8 - left.length - right.length).fill('0'), ...right];
  return `${groups.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16)).join(':')}::/64`;
};

/** TRUSTED_PROXIES: addresses and ranges separated by commas, or `none`. */
export const parseProxies = (value) => {
  const text = (value ?? '').trim();
  if (!text) return null;
  if (text === 'none') return [];
  return text.split(',').map((entry) => {
    const [address, bits, rest] = entry.trim().split('/');
    const length = isIP(address) === 6 ? 128 : 32;
    if (!isIP(address) || rest !== undefined || (bits !== undefined && !(/^\d+$/.test(bits) && Number(bits) <= length))) {
      throw new Error(`TRUSTED_PROXIES: '${entry.trim()}' is no address or range.`);
    }
    return [address, bits === undefined ? undefined : Number(bits)];
  });
};

/**
 * `proxies` null (the default): the peer is taken for a proxy if its address is
 * private, and the last entry of X-Forwarded-For, which it added, counts.
 * With a list, only those are proxies, also several in a row.
 */
export const createClientAddress = (proxies = null) => {
  const trusted = listOf(proxies ?? PRIVATE);
  const isProxy = (address) => trusted.check(address, family(address));

  return (peerAddress, forwardedFor) => {
    const peer = clean(peerAddress);
    if (!peer) return 'unknown';
    if (!isProxy(peer)) return network(peer);
    const chain = (forwardedFor ?? '').split(',').map(clean);
    let client = peer;
    for (let i = chain.length - 1; i >= 0; i -= 1) {
      // An entry that is no address was not written by a proxy
      if (!chain[i]) break;
      client = chain[i];
      if (!proxies || !isProxy(client)) break;
    }
    return network(client);
  };
};
