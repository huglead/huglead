import { newLicensePair, PUBLIC_KEY_FILE } from "./license-pair.js";

const { privateKey, publicKey } = newLicensePair();

console.log(`Public key. Commit it as LICENSE_PUBLIC_KEY in ${PUBLIC_KEY_FILE}:

  ${publicKey}

Private key. Keep it in a password manager, and never commit it or send it to anybody:

  ${privateKey}

This was not saved anywhere, and the private key can't be shown again. Once the new public key is
deployed, no license key signed with an earlier private key counts any more.`);
