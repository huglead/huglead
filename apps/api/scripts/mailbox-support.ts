import { type CompanyCheck, type Domain, DomainStatus, repositories } from "@huglead/db";
import { disconnectDatabase, remoteDatabaseId } from "@huglead/db/node";
import { parseWebUrl } from "../src/engine/web-url.js";
import { ask, sayWhenStopped } from "./ask.js";

const HOW_TO_USE_PRODUCTION =
  "For production, press Ctrl+C, export CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_DATABASE_ID and\n" +
  "CLOUDFLARE_D1_TOKEN with its values and pass them with DX_FORWARD. Type the token with `read -rs`,\n" +
  "so it stays out of your shell history.\n";

let whatChanged = "Nothing was changed.";

async function choose(question: string, choices: readonly string[]): Promise<number> {
  console.log(
    [`\n${question}`, ...choices.map((choice, index) => `  ${index + 1}  ${choice}`)].join("\n"),
  );

  while (true) {
    const chosen = Number(await ask(`1 to ${choices.length}: `));

    if (Number.isInteger(chosen) && chosen >= 1 && chosen <= choices.length) {
      return chosen - 1;
    }
  }
}

async function pick<T>(question: string, items: readonly T[], choices: string[]): Promise<T> {
  const item = items[await choose(question, choices)];

  if (item === undefined) {
    throw new Error("Nothing was picked.");
  }

  return item;
}

async function organizationName(organizationId: string | null): Promise<string> {
  const organization =
    organizationId === null ? null : await repositories.organization.findById(organizationId);

  return organization?.name ?? "a deleted organization";
}

async function describeCheck({ organizationId, userId, website }: CompanyCheck): Promise<string> {
  const user = userId === null ? null : await repositories.user.findById(userId);
  const loginEmail = user?.email ?? "a deleted account";

  return `${await organizationName(organizationId)}: login ${loginEmail}, website ${website}`;
}

async function describeDomain({ name, orderedAt, organizationId }: Domain): Promise<string> {
  const ordered = orderedAt?.toISOString() ?? "never";
  return `${name}: ${await organizationName(organizationId)}, ordered ${ordered}`;
}

async function passCheck(): Promise<void> {
  const waiting = await repositories.companyCheck.listWaiting();

  if (waiting.length === 0) {
    console.log("\nNo organization waits for its company check.");
    return;
  }

  const check = await pick(
    "Which organization?",
    waiting,
    await Promise.all(waiting.map(describeCheck)),
  );
  const typed = await ask(
    `\nOpen ${check.website} and make sure the company is theirs. To let it pass, paste that address: `,
  );

  if (parseWebUrl(typed)?.href !== check.website) {
    return;
  }

  const hasPassed = await repositories.companyCheck.mark(check, "passedAt", new Date());
  whatChanged = hasPassed
    ? "The organization passed. They get an email within five minutes."
    : "Nothing was changed: they asked again for another website, or somebody else let them pass.";
}

async function freePlace(): Promise<void> {
  const stuck = await repositories.domain.listStuck();

  if (stuck.length === 0) {
    console.log("\nNo domain is stuck.");
    return;
  }

  const domain = await pick("Which domain?", stuck, await Promise.all(stuck.map(describeDomain)));
  const isThere = await choose(
    `Look for ${domain.name} under Domains in the InboxKit dashboard. We may have paid for it, so\n` +
      "free its place only when it isn't there.",
    ["It isn't there: free the place, and another domain can be bought", "It's there: keep it"],
  );
  const status = isThere === 1 ? DomainStatus.ordering : DomainStatus.failed;
  const hasMoved = await repositories.domain.moveOn(domain, { status });
  const ending =
    status === DomainStatus.ordering
      ? `${domain.name} is kept. The next check, within five minutes, takes it over.`
      : `The place of ${domain.name} is free.`;
  whatChanged = hasMoved ? ending : "Nothing was changed: somebody else was faster.";
}

const TASKS = [
  { run: passCheck, title: "Let an organization pass its company check" },
  { run: freePlace, title: "Free the place of a stuck domain" },
];

async function main(): Promise<void> {
  sayWhenStopped(() => whatChanged);
  console.log("Mailbox support: answer a company check, or free the place of a stuck domain.\n");
  console.log(
    `Database: ${remoteDatabaseId === null ? "local (this checkout)" : `production (${remoteDatabaseId})`}\n`,
  );

  if (remoteDatabaseId === null) {
    console.log(HOW_TO_USE_PRODUCTION);
  }

  console.log(
    "This output names a person, so never paste it into an issue, a pull request or a log.",
  );

  const task = await pick(
    "What do you want to do?",
    TASKS,
    TASKS.map(({ title }) => title),
  );
  await task.run();
  console.log(`\n${whatChanged}`);
}

main()
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err);
    console.error(whatChanged);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
    process.exit(process.exitCode ?? 0);
  });
