import fc from "fast-check";
import { BlockList } from "node:net";
import { describe, expect, it } from "vitest";
import { isPrivateIpv4 } from "../../src/utils/private-ipv4.util.js";

const RESERVED_IPV4_CIDRS = [
  "0.0.0.0/8",
  "10.0.0.0/8",
  "100.64.0.0/10",
  "127.0.0.0/8",
  "169.254.0.0/16",
  "172.16.0.0/12",
  "192.0.0.0/24",
  "192.168.0.0/16",
  "198.18.0.0/15",
  "224.0.0.0/4",
  "240.0.0.0/4",
] as const;

const IPV4_BITS = 32;
const NUM_RUNS = 2000;

const reservedIpv4 = new BlockList();

for (const cidr of RESERVED_IPV4_CIDRS) {
  const [network = "", prefix = ""] = cidr.split("/");
  reservedIpv4.addSubnet(network, Number(prefix), "ipv4");
}

function ipv4FromNumber(value: number): string {
  return [24, 16, 8, 0].map((shift) => Math.floor(value / 2 ** shift) % 256).join(".");
}

function ipv4Number(address: string): number {
  return address.split(".").reduce((value, octet) => value * 256 + Number(octet), 0);
}

const ipv4EdgeNumbers = fc.constantFrom(...RESERVED_IPV4_CIDRS).chain((cidr) => {
  const [network = "", prefix = ""] = cidr.split("/");
  const first = ipv4Number(network);
  const last = first + 2 ** (IPV4_BITS - Number(prefix)) - 1;

  return fc.constantFrom(first - 1, first, first + 1, last - 1, last, last + 1);
});

const ipv4Address = fc
  .oneof(fc.integer({ min: 0, max: 2 ** IPV4_BITS - 1 }), ipv4EdgeNumbers)
  .filter((value) => value >= 0 && value < 2 ** IPV4_BITS)
  .map(ipv4FromNumber);

describe("isPrivateIpv4 against node's BlockList", () => {
  it("blocks exactly the addresses a CIDR list of the reserved IPv4 blocks holds", () => {
    fc.assert(
      fc.property(ipv4Address, (address) => {
        expect(isPrivateIpv4(address), address).toBe(reservedIpv4.check(address, "ipv4"));
      }),
      { numRuns: NUM_RUNS },
    );
  });
});

describe("isPrivateIpv4 defensive guard", () => {
  it.each([
    ["1.2.3", "too few octets"],
    ["1.2.3.4.5", "too many octets"],
    ["1.2.3.999", "octet out of range"],
    ["1.2.3.-1", "negative octet"],
    ["1.2.3.x", "non-numeric octet"],
  ])("rejects the malformed address %s (%s)", (ip) => {
    expect(isPrivateIpv4(ip)).toBe(true);
  });
});
