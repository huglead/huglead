import fc from "fast-check";
import { BlockList } from "node:net";
import { describe, expect, it } from "vitest";
import { isPrivateIpv6 } from "../../../../src/lib/web/ssrf.js";

const RESERVED_IPV6_CIDRS = ["::/80", "64:ff9b::/96", "fc00::/7", "fe80::/10"] as const;

const IPV6_GROUPS = 8;
const NUM_RUNS = 2000;

const reservedIpv6 = new BlockList();

for (const cidr of RESERVED_IPV6_CIDRS) {
  const [network = "", prefix = ""] = cidr.split("/");
  reservedIpv6.addSubnet(network, Number(prefix), "ipv6");
}

const hextet = fc.oneof(
  fc.integer({ min: 0, max: 0xffff }),
  fc.constantFrom(0, 0x64, 0xff9b, 0xffff, 0xfbff, 0xfc00, 0xfdff, 0xfe00, 0xfe7f, 0xfe80, 0xfebf),
);

const ipv6Groups = fc.oneof(
  fc.array(hextet, { minLength: IPV6_GROUPS, maxLength: IPV6_GROUPS }),
  fc
    .tuple(fc.integer({ min: 0, max: IPV6_GROUPS }), fc.array(hextet, { minLength: IPV6_GROUPS }))
    .map(([zeros, tail]) =>
      [...Array.from({ length: zeros }, () => 0), ...tail].slice(0, IPV6_GROUPS),
    ),
);

function fullIpv6(groups: readonly number[]): string {
  return groups.map((group) => group.toString(16)).join(":");
}

function urlIpv6(groups: readonly number[]): string {
  return new URL(`http://[${fullIpv6(groups)}]/`).hostname.slice(1, -1);
}

describe("isPrivateIpv6 against node's BlockList", () => {
  it("blocks exactly the addresses a CIDR list of the reserved IPv6 blocks holds, in either spelling", () => {
    fc.assert(
      fc.property(ipv6Groups, (groups) => {
        const expected = reservedIpv6.check(fullIpv6(groups), "ipv6");

        expect(isPrivateIpv6(fullIpv6(groups)), fullIpv6(groups)).toBe(expected);
        expect(isPrivateIpv6(urlIpv6(groups)), urlIpv6(groups)).toBe(expected);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
