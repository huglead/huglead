import { generateKeyPairSync, sign } from "node:crypto";
import * as z from "zod";
import type { License } from "../../src/lib/license-key.js";

const PublicJwkSchema = z.object({ x: z.string() });

export interface LicenseSigner {
  issue: (terms?: Partial<License>) => string;
  publicKey: string;
  sign: (content: string) => string;
}

export function newLicenseSigner(): LicenseSigner {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const { x } = PublicJwkSchema.parse(publicKey.export({ format: "jwk" }));

  const signContent = (content: string): string => {
    const payload = Buffer.from(content).toString("base64url");
    const signature = sign(null, Buffer.from(payload), privateKey);

    return `${payload}.${signature.toString("base64url")}`;
  };

  return {
    issue: (terms) =>
      signContent(
        JSON.stringify({
          version: 1,
          licensee: "Acme Studio",
          issuedOn: "2026-03-01",
          expiresOn: "2027-03-01",
          ...terms,
        }),
      ),
    publicKey: x,
    sign: signContent,
  };
}
