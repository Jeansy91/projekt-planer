// The address the limits count by. A forwarded address is only believed from a
// proxy: anyone else could send any value.
import { BlockList, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';

const LOOPBACK = [['127.0.0.0', 8], ['::1', 128]];

// The networks the server is directly part of: in the compose stack that of its
// containers, including the gateway through which the host reaches it
const attached = (interfaces) => Object.values(interfaces).flat()
  .filter((entry) => !entry.internal && entry.cidr)
  .map(({ cidr }) => {
    const [address, bits] = cidr.split('/');
    return [address.split('%')[0], Number(bits)];
  });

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
  return text.split(',').map((entry, index) => {
    const [address, bits, rest] = entry.trim().split('/');
    const length = isIP(address) === 6 ? 128 : 32;
    if (!isIP(address) || rest !== undefined || (bits !== undefined && !(/^\d+$/.test(bits) && Number(bits) <= length))) {
      throw new Error(`TRUSTED_PROXIES: entry ${index + 1} is no address or range.`);
    }
    return [address, bits === undefined ? undefined : Number(bits)];
  });
};

/**
 * `proxies` null (the default): the peer is taken for a proxy if it is the host
 * itself or in a network of the server, and the last entry of X-Forwarded-For,
 * which it added, counts. With a list, only those are proxies, also several in
 * a row.
 */
export const createClientAddress = (proxies = null, interfaces = networkInterfaces()) => {
  const trusted = listOf(proxies ?? [...LOOPBACK, ...attached(interfaces)]);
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
