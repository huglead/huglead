import { type KeyObject, sign } from "node:crypto";
import * as z from "zod";
import { LICENSE_PUBLIC_KEY } from "../src/constants/license.constant.js";
import { openLicenseKey } from "../src/lib/license-key.js";
import { ask, forgetTypedAhead } from "./ask.js";
import { PUBLIC_KEY_FILE, publicHalfOf, readPrivateKey } from "./license-pair.js";

const HOW_TO_PASS_THE_KEY =
  "Run `read -rs LICENSE_SIGNING_KEY` on its own, paste the key and press Enter. Then run:\n" +
  "  export LICENSE_SIGNING_KEY\n" +
  "  DX_FORWARD=LICENSE_SIGNING_KEY ./dx.sh bun run --silent --cwd apps/api license:issue\n" +
  "  unset LICENSE_SIGNING_KEY";

const SigningEnvSchema = z.object({ LICENSE_SIGNING_KEY: z.string().trim().min(1) });
const LastDaySchema = z.iso.date();

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function oneYearAfter(day: string): string {
  const date = new Date(day);
  date.setUTCFullYear(date.getUTCFullYear() + 1);

  return utcDay(date);
}

export function signingKey(): KeyObject {
  if (process.argv.length > 2) {
    throw new Error(
      `Don't pass anything on the command line: arguments stay in your shell history. ${HOW_TO_PASS_THE_KEY}\n` +
        "If that was the private key, make a new pair with license:keys.",
    );
  }

  const parsed = SigningEnvSchema.safeParse(process.env);

  if (!parsed.success) {
    throw new Error(`LICENSE_SIGNING_KEY, the private key, is missing. ${HOW_TO_PASS_THE_KEY}`);
  }

  const privateKey = readPrivateKey(parsed.data.LICENSE_SIGNING_KEY);

  if (privateKey === null || publicHalfOf(privateKey) !== LICENSE_PUBLIC_KEY) {
    throw new Error(
      `LICENSE_SIGNING_KEY is not the private key of the public key in ${PUBLIC_KEY_FILE}.`,
    );
  }

  return privateKey;
}

async function askLicensee(): Promise<string> {
  while (true) {
    const licensee = await ask("Licensee, the name of the company: ");

    if (licensee !== "") {
      return licensee;
    }

    console.error("  A name is needed.");
  }
}

export async function askLastDay(today: string): Promise<string> {
  const inOneYear = oneYearAfter(today);

  while (true) {
    forgetTypedAhead();
    const lastDay = (await ask(`Last day, as YYYY-MM-DD [${inOneYear}]: `)) || inOneYear;

    if (LastDaySchema.safeParse(lastDay).success && lastDay >= today) {
      return lastDay;
    }

    console.error(`  A day is needed that is not over yet, for example ${inOneYear}`);
  }
}

export function signLicense(license: object, privateKey: KeyObject): string {
  const payload = Buffer.from(JSON.stringify(license)).toString("base64url");
  return `${payload}.${sign(null, Buffer.from(payload), privateKey).toString("base64url")}`;
}

async function run(): Promise<void> {
  const privateKey = signingKey();
  const today = utcDay(new Date());
  const licensee = await askLicensee();
  const expiresOn = await askLastDay(today);
  const licenseKey = signLicense({ version: 1, licensee, issuedOn: today, expiresOn }, privateKey);
  await openLicenseKey(licenseKey, LICENSE_PUBLIC_KEY);

  console.log(`\nLicense key for ${licensee}, for LICENSE_KEY on their api:\n\n  ${licenseKey}\n`);
  console.log(
    `It lifts the lead limit through ${expiresOn} (UTC). After that day the limit is back.\n` +
      "It isn't stored anywhere, so note who you give it to.",
  );
}

try {
  if (import.meta.main) {
    await run();
  }
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  forgetTypedAhead();
}
