import * as z from "zod";
import { ask, forgetTypedAhead } from "./ask.js";
import { askLastDay, signingKey, signLicense } from "./issue-license.js";

const privateKey = signingKey();
const TextSchema = z.string().min(1);
const userId = TextSchema.parse(await ask("User ID: "));
const host = TextSchema.parse(new URL(await ask("APP_URL of the api, with https://: ")).host);
const expiresOn = await askLastDay(new Date().toISOString().slice(0, 10));
const licenseKey = signLicense({ version: 2, userId, host, expiresOn }, privateKey);
console.log(`\nFor ACCOUNT_LICENSE_KEY on the api of ${host}:\n\n  ${licenseKey}\n`);
forgetTypedAhead();
