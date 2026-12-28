import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  type KeyObject,
} from "node:crypto";
import * as z from "zod";

const PublicJwkSchema = z.object({ x: z.string() });

export const PUBLIC_KEY_FILE = "apps/api/src/constants/license.constant.ts";

export interface LicensePair {
  privateKey: string;
  publicKey: string;
}

export function publicHalfOf(privateKey: KeyObject): string {
  return PublicJwkSchema.parse(createPublicKey(privateKey).export({ format: "jwk" })).x;
}

export function newLicensePair(): LicensePair {
  const { privateKey } = generateKeyPairSync("ed25519");

  return {
    privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url"),
    publicKey: publicHalfOf(privateKey),
  };
}

export function readPrivateKey(encoded: string): KeyObject | null {
  try {
    const der = Buffer.from(encoded, "base64url");
    const key = createPrivateKey({ format: "der", key: der, type: "pkcs8" });
    return key.asymmetricKeyType === "ed25519" ? key : null;
  } catch {
    // The error could quote the key, so the caller says only that it can't be read.
    return null;
  }
}
