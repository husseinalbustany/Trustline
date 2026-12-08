import { lookup } from 'node:dns/promises';
import { BlockList, connect, isIP, type Socket } from 'node:net';

/**
 * Where a client's own mail connection may connect (docs/specs/email.md,
 * "Per-client mail delivery", security review of mail connections, finding
 * 10): a mail service on the internet, never a service of the deployment's
 * own network. A connection's host is typed by Trustline's staff, and its
 * check answers with a code; without this, it would tell what answers on
 * `postgres:5432` or a cloud's metadata address.
 */

/**
 * `true` lets connections reach private, loopback and link-local addresses
 * and single-label names: for development and the tests, which run a mail
 * server on this machine. Never in production, whatever it says.
 */
export const ALLOW_PRIVATE_HOSTS_ENV = 'MAIL_CONNECTIONS_ALLOW_PRIVATE_HOSTS';

export const privateHostsAllowed = (env: NodeJS.ProcessEnv = process.env) =>
  env.NODE_ENV !== 'production' && env[ALLOW_PRIVATE_HOSTS_ENV]?.trim() === 'true';

/** Addresses that are not on the public internet (RFC 6890 and its kin). */
const NOT_PUBLIC = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  // 6to4 relay anycast (RFC 7526, deprecated).
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  NOT_PUBLIC.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  // Unspecified, loopback, and IPv4-compatible (deprecated, RFC 4291): an
  // IPv4 address of any kind written as IPv6 (security review of the API, L6).
  ['::', 96],
  ['::1', 128],
  ['64:ff9b::', 96],
  // Local-use IPv4/IPv6 translation (RFC 8215).
  ['64:ff9b:1::', 48],
  // Teredo (RFC 4380): a tunnel to an IPv4 address it hides.
  ['2001::', 32],
  // ORCHIDv2 (RFC 7343): identifiers, not addresses that are routed.
  ['2001:20::', 28],
  ['100::', 64],
  ['2001:db8::', 32],
  // Documentation (RFC 9637).
  ['3fff::', 20],
  // Segment routing identifiers (RFC 9602): inside one operator's network.
  ['5f00::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  // Site-local (RFC 3879, deprecated): a private network's addresses.
  ['fec0::', 10],
  ['ff00::', 8],
] as const) {
  NOT_PUBLIC.addSubnet(network, prefix, 'ipv6');
}

/** The eight 16-bit groups of an IPv6 address that `isIP` has accepted. */
function groupsOf(address: string): number[] {
  let text = address.toLowerCase().replace(/%.*$/, '');
  // A dotted IPv4 tail, as two groups.
  const tail = /(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(text);
  if (tail) {
    const [a, b, c, d] = tail.slice(1).map(Number);
    text = `${text.slice(0, tail.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, rest] = text.split('::');
  const left = head ? head.split(':') : [];
  const right = rest === undefined ? [] : rest ? rest.split(':') : [];
  const zeros = rest === undefined ? [] : Array<string>(8 - left.length - right.length).fill('0');
  return [...left, ...zeros, ...right].map((g) => parseInt(g, 16));
}

/**
 * Whether an address is on the public internet. An IPv4 address mapped
 * into IPv6 is judged as IPv4, as is the IPv4 address a 6to4 address
 * (2002::/16) carries (security review of the API, L6).
 */
export function isPublicAddress(address: string): boolean {
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (mapped) return isPublicAddress(mapped[1]);
  const family = isIP(address);
  if (family === 0) return false;
  if (family === 6 && /^::ffff:/i.test(address)) return false;
  if (family === 6) {
    const groups = groupsOf(address);
    if (groups[0] === 0x2002) {
      return isPublicAddress(`${groups[1] >> 8}.${groups[1] & 255}.${groups[2] >> 8}.${groups[2] & 255}`);
    }
  }
  return !NOT_PUBLIC.check(address, family === 4 ? 'ipv4' : 'ipv6');
}

/**
 * Whether a host may be named at all, before it is looked up: a name with a
 * dot (not `postgres`, not `localhost`), or a public address.
 */
export function hostAllowedByName(host: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (privateHostsAllowed(env)) return true;
  if (isIP(host)) return isPublicAddress(host);
  const name = host.toLowerCase().replace(/\.$/, '');
  return name.includes('.') && !name.endsWith('.localhost');
}

/** A host refused, by its code only: never what it resolved to. */
export class HostNotAllowed extends Error {
  readonly code = 'host_not_allowed';
  constructor() {
    super('Mail connection host not allowed');
    this.name = 'HostNotAllowed';
  }
}

type SocketCallback = (error: Error | null, socketOptions?: { connection: Socket }) => void;

/** Tries the addresses in turn, each for up to `timeoutMs`. */
function connectFirst(addresses: string[], port: number, timeoutMs: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    let i = 0;
    const next = (last?: Error) => {
      const address = addresses[i++];
      if (address === undefined) {
        reject(Object.assign(last ?? new Error('No address'), { code: 'ECONNECTION' }));
        return;
      }
      const socket = connect({ host: address, port });
      const timer = setTimeout(() => {
        socket.destroy();
        next(new Error('Connection timed out'));
      }, timeoutMs);
      socket.once('connect', () => {
        clearTimeout(timer);
        socket.removeAllListeners('error');
        resolve(socket);
      });
      socket.once('error', (error) => {
        clearTimeout(timer);
        socket.destroy();
        next(error);
      });
    };
    next();
  });
}

/**
 * The socket of a client's own mail connection, for nodemailer's
 * `getSocket`: the host is looked up here, every address it has is
 * checked, and the connection is made to the address checked, so that a
 * name cannot answer one address to the check and another to the connection
 * (DNS rebinding). TLS is still checked against the host's name: nodemailer
 * takes it from the host it was given, not from the socket.
 */
export function publicSocket(timeoutMs = 10_000) {
  return (options: { host?: string; port?: number }, callback: SocketCallback) => {
    void (async () => {
      const host = options.host ?? '';
      if (!hostAllowedByName(host)) throw new HostNotAllowed();
      const addresses = isIP(host) ? [host] : (await lookup(host, { all: true, verbatim: true })).map((a) => a.address);
      // Every address public, not only the first: a name with a private
      // address beside a public one is refused.
      if (!privateHostsAllowed() && (addresses.length === 0 || !addresses.every(isPublicAddress))) {
        throw new HostNotAllowed();
      }
      return connectFirst(addresses, options.port ?? 587, timeoutMs);
    })().then(
      (connection) => callback(null, { connection }),
      (error: unknown) => callback(error instanceof Error ? error : new Error('Connection failed')),
    );
  };
}
