type Ipv4Octets = readonly [number, number, number, number];

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

export function parseIpv4Octets(ip: string): Ipv4Octets | null {
  const match = IPV4_PATTERN.exec(ip);

  if (match === null) {
    return null;
  }

  const octets: Ipv4Octets = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
  ];

  if (!octets.every((octet) => octet >= 0 && octet <= 255)) {
    return null;
  }

  return octets;
}

export function isPrivateIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip);

  if (octets === null) {
    return true;
  }

  const [a, b, c] = octets;

  if (a === 0) {
    return true;
  }

  if (a === 127) {
    return true;
  }

  if (a === 10) {
    return true;
  }

  if (a === 100 && b >= 64 && b <= 127) {
    return true;
  }

  if (a === 172 && b >= 16 && b <= 31) {
    return true;
  }

  if (a === 192 && b === 0 && c === 0) {
    return true;
  }

  if (a === 192 && b === 168) {
    return true;
  }

  if (a === 198 && b >= 18 && b <= 19) {
    return true;
  }

  if (a === 169 && b === 254) {
    return true;
  }

  if (a >= 224 && a <= 239) {
    return true;
  }

  if (a >= 240) {
    return true;
  }

  return false;
}
