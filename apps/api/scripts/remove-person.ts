import { disconnectDatabase, remoteDatabaseId } from "@huglead/db/node";
import * as z from "zod";
import {
  findStoredPerson,
  removableProfileUrl,
  type StoredPerson,
  type StoredRecords,
} from "../src/engine/person-lookup.js";
import { removeStoredPerson } from "../src/engine/person-removal.js";
import { addressKey } from "../src/engine/sending/mail-identity.js";
import { env } from "../src/env.js";
import { ask, sayWhenStopped } from "./ask.js";

const EXAMPLE_LINK = "https://www.linkedin.com/in/robin-example";
const YES = ["y", "yes"];
const HOW_TO_USE_PRODUCTION =
  "For production, press Ctrl+C, export these with its values and pass them with DX_FORWARD:\n" +
  "  CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_DATABASE_ID, CLOUDFLARE_D1_TOKEN, CDN_URL, R2_ACCOUNT_ID,\n" +
  "  R2_PUBLIC_BUCKET, R2_PUBLIC_ACCESS_KEY_ID and R2_PUBLIC_SECRET_ACCESS_KEY\n" +
  "Type the token and the two keys with `read -rs`, so they stay out of your shell history.\n";
const COMPARE_THE_BUCKET =
  "Compare the bucket and the account with production's: with a wrong one, the picture stays public.\n";
const LEFT_BEHIND = [
  "what other people's posts, notes and messages say about them",
  "the text of a message to them that was sent outside Huglead, on somebody else's lead",
  "leads from other websites that have none of these links",
];
const NEW_EMAILS =
  "\nThe removed list holds links, not email addresses. So a new email from them in a conversation\n" +
  "with somebody else is stored again, until the next run.";
const ADDRESS_OR_LINK = /\S@\S|:\/\/|\w\.\w+\//;
const EmailSchema = z.email();

const LABELS: ReadonlyArray<readonly [keyof StoredRecords, string]> = [
  ["leads", "leads of theirs, with everything on them"],
  ["signals", "posts"],
  ["people", "person records and places on lists of employees"],
  ["messages", "messages to or from them on other leads"],
  ["connections", "LinkedIn connections on other leads"],
  ["texts", "texts written to them on other leads (the leads stay)"],
  ["typedEmails", "email addresses of theirs on other leads (the leads stay)"],
  [
    "mentions",
    "addresses of theirs, and unclear messages to them, kept with messages to or from others\n" +
      "       (those messages stay)",
  ],
];

const typed = { emails: new Set<string>(), links: new Set<string>(), name: "" };
const refused = new Set<string>();
let typing: "all" | "none" | "some" = "none";
let whatChanged = "Nothing was changed.";

async function agrees(question: string): Promise<boolean> {
  return YES.includes((await ask(`${question} [y/N] `)).toLowerCase());
}

async function askAddresses(): Promise<Set<string>> {
  const unusual = new Set<string>();

  while (true) {
    const line = await ask("Link or email address: ");
    const email = addressKey(line);
    typing = "some";

    if (line === "" && typed.links.size > 0) {
      return unusual;
    }

    if (EmailSchema.safeParse(email).success) {
      typed.emails.add(email);
      continue;
    }

    const link = await removableProfileUrl(line, async (profileUrl) => {
      unusual.add(profileUrl);
      return true;
    });

    if (link !== null) {
      typed.links.add(link);
      continue;
    }

    if (line !== "") {
      refused.add(line);
    }

    console.error(
      `  ${line === "" ? "The list has no link yet." : `Not added: ${line}`}\n` +
        "  An email address or a link to a person's LinkedIn, X or Reddit profile is needed. " +
        `Paste the full link, for example ${EXAMPLE_LINK}`,
    );
  }
}

async function askName(): Promise<string> {
  while (true) {
    const name = await ask("Name (leave empty if you don't know it): ");

    if (!ADDRESS_OR_LINK.test(name)) {
      return name;
    }

    refused.add(name);
    console.error(
      `  Not a name: ${name}\n` +
        "  An empty line ended the list, so this address is not searched for. To add it, press Ctrl+C\n" +
        "  and start again without an empty line before it.",
    );
  }
}

async function askTyped(): Promise<void> {
  console.log(
    "Paste the links and email addresses that are known to be theirs, one per line, with at least\n" +
      "one link to a LinkedIn, X or Reddit profile. An empty line ends the list.",
  );
  const unusual = await askAddresses();
  typed.name = await askName();
  typing = "all";

  for (const link of unusual) {
    console.log(`  ${link}`);

    const isMeant = await agrees(
      "  This link has unusual characters and nothing is stored under it. " +
        "Is it exactly the link they sent?",
    );

    if (!isMeant) {
      typed.links.delete(link);
      throw new Error("Start again with the right link.");
    }
  }
}

function printList(title: string, lines: readonly string[]): void {
  const shown = lines.length === 0 ? ["nothing"] : lines;
  console.log([`\n${title}`, ...shown.map((line) => `  ${line}`)].join("\n"));
}

function printRecords(title: string, records: StoredRecords): void {
  printList(
    title,
    LABELS.map(([kind, label]) => `${String(records[kind]).padStart(3)}  ${label}`),
  );
}

function printOthers({
  beside,
  linkedProfiles,
  names,
  sameNameProfiles,
  typedBeside,
}: StoredPerson): void {
  if (linkedProfiles.length > 0) {
    printList(
      "Other links of the same person. Leads and posts under them are deleted too, messages are\n" +
        "not. To delete the messages as well, start again with these added:",
      linkedProfiles,
    );
  }

  printList(
    "Other links and addresses found beside them. Nothing was searched under these:",
    beside,
  );

  if (typedBeside.length > 0) {
    printList("Typed on other leads beside their address, not deleted:", typedBeside);
  }

  if (typed.name === "" && names.length === 0) {
    console.log("\nNo name is typed or stored, so links with the same name were not looked for.");
  } else {
    printList("Stored under the same name, not deleted:", sameNameProfiles);
  }
}

function linesToPaste(): string {
  const lines = [...typed.links, ...typed.emails, "", typed.name];
  const left = ["\n\nNot in these lines, because they were refused:", ...refused];

  return (
    `Start the script again and paste these lines:\n\n${lines.join("\n")}` +
    (refused.size === 0 ? "" : left.join("\n  "))
  );
}

function howItEnded(): string {
  switch (typing) {
    case "all":
      return `${whatChanged} ${linesToPaste()}`;
    case "none":
      return whatChanged;
    case "some":
      return `${whatChanged} Start the script again with all your lines.`;
  }
}

async function run(): Promise<void> {
  if (remoteDatabaseId !== null && env.E2E) {
    throw new Error("E2E is on, so stored pictures would stay. Turn it off.");
  }

  console.log(
    "Remove a person: find what is stored under their links and addresses, and delete it.\n",
  );
  console.log(
    `Database: ${remoteDatabaseId === null ? "local (this checkout)" : `production (${remoteDatabaseId})`}`,
  );
  console.log(`Pictures: ${env.CDN_URL}`);
  console.log(
    `          in bucket ${env.R2_PUBLIC_BUCKET}, ${env.R2_ENDPOINT ?? `R2 account ${env.R2_ACCOUNT_ID}`}\n`,
  );
  console.log(remoteDatabaseId === null ? HOW_TO_USE_PRODUCTION : COMPARE_THE_BUCKET);
  console.log(
    "This output names a person, so never paste it into an issue, a pull request or a log. After\n" +
      "restoring the database to an earlier point, run every removal made since then again.\n",
  );

  await askTyped();
  console.log("\nLooking…");
  const given = { emails: [...typed.emails], links: [...typed.links] };
  const person = await findStoredPerson(given, typed.name);

  printList("Searched for:", [
    ...given.links,
    ...given.emails,
    typed.name === "" ? "no name" : `the name ${typed.name}`,
    ...[...refused].map((line) => `NOT for ${line}, which was refused`),
  ]);
  console.log(`\nStored names: ${person.names.join(", ") || "none"}`);
  console.log(`Removed list: ${person.isRemoved ? "already on it" : "not on it"}`);
  printRecords("Found:", person.records);
  printOthers(person);
  console.log("\nIf one of these is theirs, answer no and start again with it added.");
  const answer = await ask(
    "To delete what was found and put their links on the removed list, type delete: ",
  );

  if (answer.toLowerCase() !== "delete") {
    console.log(`\n${howItEnded()}`);
    return;
  }

  whatChanged = "The run ended early, and a part can be deleted already.";
  const deleted = await removeStoredPerson(person);

  printRecords("Deleted:", deleted);
  printOthers(person);
  printList("On the removed list, so no new lead or post is stored under them:", [
    ...person.addresses.links,
    ...person.linkedProfiles,
  ]);
  printList("Left behind, because it is not searched for:", LEFT_BEHIND);
  console.log(NEW_EMAILS);
  console.log(
    "\nRun it once more tomorrow, for messages that were on their way during this run.\n" +
      linesToPaste(),
  );
}

function printError(err: unknown): void {
  if (err instanceof Error && err.cause !== undefined) {
    printError(err.cause);
  }

  console.error(err instanceof Error ? err.message : err);
}

async function main(): Promise<void> {
  sayWhenStopped(howItEnded);

  if (process.argv.length > 2) {
    throw new Error(
      "Don't pass anything on the command line: arguments stay in your shell history. " +
        `Start the script without them and paste the link when asked, for example ${EXAMPLE_LINK}`,
    );
  }

  await run();
}

main()
  .catch((err: unknown) => {
    printError(err);
    console.error(howItEnded());
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
    process.exit(process.exitCode ?? 0);
  });
