import { Buffer } from "node:buffer";
import * as z from "zod";

const LicenseSchema = z.object({
  version: z.literal(1),
  licensee: z.string().min(1),
  issuedOn: z.iso.date(),
  expiresOn: z.iso.date(),
});

export type License = z.infer<typeof LicenseSchema>;

function canonicalBytes(encoded: string): Buffer<ArrayBuffer> {
  const bytes = Buffer.from(encoded, "base64url");

  if (bytes.toString("base64url") !== encoded) {
    throw new Error("Not canonical base64url");
  }

  return bytes;
}

export async function openSignedContent(licenseKey: string, publicKey: string): Promise<unknown> {
  const [payload = "", signature = "", ...rest] = licenseKey.split(".");

  if (rest.length > 0) {
    throw new Error("Not a payload and a signature");
  }

  const content = canonicalBytes(payload);
  const signedBy = await crypto.subtle.importKey(
    "raw",
    canonicalBytes(publicKey),
    "Ed25519",
    false,
    ["verify"],
  );
  const isSigned = await crypto.subtle.verify(
    "Ed25519",
    signedBy,
    canonicalBytes(signature),
    Buffer.from(payload),
  );

  if (!isSigned) {
    throw new Error("Not signed with the private key of this public key");
  }

  return JSON.parse(content.toString());
}

export async function openLicenseKey(licenseKey: string, publicKey: string): Promise<License> {
  return LicenseSchema.parse(await openSignedContent(licenseKey, publicKey));
}
