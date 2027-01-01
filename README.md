# Huglead

Huglead finds people who show buying intent in public and hands them to your own AI assistant. It runs entirely on Cloudflare:

- `apps/web`: Next.js on Workers through OpenNext. It serves the landing page, the assistant setup steps (`/connect`, and `/[organizationSlug]/settings/mcp` inside the app, which also lists the apps a person connected and disconnects them), auth screens, checkout (`/onboarding`), account settings and billing, organizations (switcher, general, members and invites, company profile, goals, campaigns, targeting, signals, keywords, competitors), the changelog, and the terms, privacy and refund pages. While Huglead is a free beta, `/` has no price, `/pricing` and `/refunds` redirect, and `/home-old` keeps the homepage of the paid stage, outside search engines and every menu.
- `apps/api`: a Hono Worker with Better Auth (password, magic link, Google), an MCP server that AI assistants sign in to with OAuth (`https://mcp.huglead.com/mcp` in production, where that hostname serves nothing else, and `/mcp` on the api port locally), Prisma on D1, Paddle billing, Resend email, Turnstile, R2 for avatars and organization logos, and PostHog error tracking.
- `apps/state-worker`: a Worker that holds the Durable Objects.
- `apps/docs`: short pages for people who use Huglead, written in MDX for Mintlify, which publishes them at https://docs.huglead.com.
- `packages/*`: shared code (`auth`, `db`, `emails`, `rpc`, `shared`, `ui`, configs), `iac`, the Terraform for the Cloudflare account and the GitHub repo settings, and [`demo-video`](packages/demo-video/README.md), the landing page's demo videos in code.

Bun workspaces and Turborepo tie it together. GitHub Actions runs CI on pull requests and deploys `main`.

## Prerequisites

- Docker Engine on Linux, or Docker Desktop 4.34 or later on macOS with **Settings → Resources → Network → Enable host networking** turned on. The dev container uses `network_mode: host`.
- `git` and `jq`.

Node, Bun, Terraform, actionlint, shellcheck and Playwright's Chromium come from the dev container, so you don't install them on the host.

## First-time setup

Create the env files, install, set up the local database and start everything:

```sh
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
./dx.sh bun install
./dx.sh bun run --cwd apps/web playwright install chromium
./dx.sh bun run turbo run build --filter=@huglead/db
./dx.sh bun run --cwd packages/db db:migrate:dev
./dx.sh bun run --cwd packages/db db:seed
./dx.sh bun run dev
```

The comments in each `.env.example` explain what each key does. To try billing, email or Google sign-in locally, fill in sandbox or test credentials. Each `./dx.sh` run appends any key a newer `.env.example` adds and never touches existing lines. `scripts/sync-env.sh` runs the same check by hand. Rerun `db:migrate:dev` after pulling new migrations.

To see the leads page with data, run `./dx.sh bun run --cwd apps/api seed:leads <organization slug>`. It adds 34 invented leads to that organization in the local database, with photos when `apps/api/.env` has real R2 keys.

Codex's default sign-in works only against production: chatgpt.com refuses the request the local api makes for Codex's client metadata.

The brand images show the logo drawn in `Logo.tsx` and `Wordmark.tsx` in `packages/ui/src/components/`: `apps/web/src/app/icon.svg` and `favicon.ico`, plus `packages/iac/assets/email/logo.png` and `packages/iac/assets/images/og.jpg`, which Terraform uploads to the CDN bucket. The CDN caches those two for good, so when you replace one, also change its `?v=` in `packages/emails/src/BaseEmailLayout.tsx` or `apps/web/src/lib/site-url.ts`. The share image repeats the landing page's heading.

## Ports

| Service                | Main checkout |
| ---------------------- | ------------- |
| docs preview           | 23440         |
| fake AdaptlyPost (e2e) | 24440         |
| demo video studio      | 25440         |
| web                    | 26440         |
| api Worker             | 27440         |
| state Worker           | 28440         |
| api inspector          | 29440         |
| state Worker inspector | 30440         |
| fake Unipile (e2e)     | 31440         |

`DEV_PORT_BASE` in `scripts/port-offset.sh` sets the web port. The docs preview is at -3000, the fake AdaptlyPost at -2000, the demo video studio at -1000, and the other services follow at +1000 to +5000. Linux gives outgoing connections the ports from 32768 up, so an e2e server there sometimes fails to start with `EADDRINUSE`: `apps/web/tests/ports.ts` refuses one. Each worktree adds its own offset of 100 to 999 to every port (1 to 99 for one outside this repo's folder). `./dx.sh printenv WEB_PORT API_PORT STATE_PORT` prints the current checkout's ports.

`./dx.sh bun run dev` leaves the docs out. To preview them, run `./dx.sh bun run --cwd apps/docs dev`. The first start downloads Mintlify's client.

## Running commands: `./dx.sh`

`./dx.sh <command…>` runs a command inside this checkout's dev container, in your current directory. The first call builds the image from `Dockerfile.dev` and starts the container. The image is tagged with a hash of that file and shared by all checkouts.

```sh
./dx.sh bun run type-check
./dx.sh bun run lint
./dx.sh bun run --cwd apps/api test
./dx.sh bun run test:e2e
./dx.sh bun run --cwd apps/web test:e2e:browsers
./dx.sh terraform -chdir=packages/iac/environments/dev init -backend=false
```

- `test:e2e:browsers` runs the few flows tagged `@browsers` in Firefox and WebKit. CI runs Chromium only. Install the two browsers once with `./dx.sh bun run --cwd apps/web playwright install firefox webkit`.
- The container runs as your UID with host networking, and the repo is mounted at the same path as on the host. It exists for reproducibility and resource caps. It is not a sandbox.
- Each checkout gets its own Compose project: `huglead-main` for the main checkout and `huglead-<name>` for a worktree. The named volumes `huglead-bun-cache`, `huglead-pw-browsers` and `huglead-tf-plugin-cache` are shared between checkouts.
- `dx.sh` exports `WEB_PORT`, `API_PORT` and `STATE_PORT`, but it execs without a shell, so a `$VAR` in your arguments expands on the host. Pass literal values instead, for example `./dx.sh agent-browser open http://localhost:26440`.
- Only a short, non-secret list of host variables reaches the container. Forward others per call with `DX_FORWARD=NAME1,NAME2 ./dx.sh …`. The host's `~/.aws` is mounted read-only for Terraform's R2 state backend.
- `DX_NATIVE=1` runs the command on the host instead. That only works if the host has the container's toolchain installed.

## Worktrees

```sh
path=$(scripts/worktree.sh create my-task)
scripts/worktree.sh list
scripts/worktree.sh remove my-task
```

A worktree lives in `.worktrees/<name>` on branch `worktree-<name>`. It gets its own ports, dev container and `.wrangler/state` database, so `./dx.sh bun run dev` runs beside other checkouts. Creating one copies the `.env` files from the main checkout, installs dependencies, builds the packages, and migrates and seeds the database. `remove` refuses dirty or unmerged work unless you pass `--force`.

For a linked worktree that another tool created outside this repo's folder, run `scripts/worktree.sh adopt` inside it once. It gets the same setup, with a port offset of 1 to 99 kept in its gitignored `.env.ports`. Its container mounts that worktree and the shared `.git`, not the main checkout. `list`, `remove` and `gc` don't cover it: before deleting it, remove its container with `docker rm -f huglead-ext_<name>-dev-1` (`docker ps` shows the full name).

## CI and deploys

- Pull requests run `.github/workflows/ci.yml`: type-check, lint, the unit tests the diff affects, and Terraform validation. They also run `e2e.yml` (Playwright, sharded) when the PR carries the `e2e` label. CI skips draft PRs. `scripts/ci-scope.sh` decides from the diff whether unit tests, e2e and the deploy need to run.
- A push to `main` runs `main.yml`. Unless the push is docs- or tooling-only, it reuses or reruns CI and e2e, then:
  1. points the Worker bindings at the real D1 database and KV namespace;
  2. builds the Workers, and uploads the browser and api source maps to PostHog so error reports show the original code (a failed upload never stops the deploy);
  3. deploys the state Worker;
  4. applies D1 migrations;
  5. deploys the api Worker, then the web Worker, each tagged with the git SHA;
  6. smoke-tests the public hostnames.
- No workflow deploys the docs: Mintlify's GitHub App publishes `apps/docs` at https://docs.huglead.com on every merge to `main`.
- `security.yml` audits dependencies.

Wrangler owns the Worker scripts and their bindings (`apps/*/wrangler.jsonc`). Terraform owns the account resources and publishes the GitHub Actions variables and secrets the deploy reads.

## Production checklist

1. **Cloudflare.** Add `huglead.com` as a zone, and note the account ID and zone ID. Create an account API token for Terraform that can manage the resources in `packages/iac/environments/prod`.
2. **Terraform state.** Create an R2 bucket for state, `huglead-tfstate` by default, and an R2 API token for it. Put that token's S3 credentials in a profile in `~/.aws/credentials`, and set your account ID in the `endpoints` of `packages/iac/environments/{dev,prod}/backend.hcl`. Never add a bucket lock rule to the state bucket.
3. **Resend.** Verify `mail.huglead.com`, the sending domain in `packages/shared/src/constants/email.constant.ts`, and create an API key.
4. **Paddle.** Huglead doesn't need it while `launchStage` in `packages/storage-values/src/index.ts` is `"beta"`: nobody pays, so leave the Paddle values as the example has them (see [Turn payments on](#turn-payments-on)). Work in a Paddle sandbox account first. Create one product with one recurring price: 99 USD every month, no trial, quantity 1 to 1, no country overrides, and `custom_data.lookup_key` set to `organization_month`. Checkout answers 502 for any other price; see `apps/api/src/lib/payments/paddle-price-catalog.ts`. After a price change, keep the former price (100 USD) active while a subscription or an open checkout uses it: the api recognizes it but never sells it. Approve your domain, then create:
   - an API key;
   - a client-side token;
   - a notification destination for `https://api.huglead.com/api/webhooks/paddle`, whose secret you keep.

   Use the sandbox (`paddle_environment = "sandbox"`) only for a first test deploy, with the vendor keys left empty. It accepts Paddle's test cards and sign-ups are open from the first deploy, so anyone can get full access without paying. To go live:
   - repeat this step in the live Paddle account, and put its values and `paddle_environment = "production"` in `terraform.tfvars`;
   - apply and deploy again;
   - right after that deploy, before anyone has paid, run `DELETE FROM organization_subscription; DELETE FROM paddle_address;` once in the console of the `huglead` D1 database in the Cloudflare dashboard. Sandbox subscriptions would otherwise keep their access and block a real checkout.

5. **Google OAuth.** Create a web client with the redirect URI `https://api.huglead.com/api/auth/callback/google`. For local sign-in, also add `http://localhost:27440/api/auth/callback/google`.
6. **PostHog** (optional). Copy the project token. Leaving it empty keeps analytics and error tracking off. The api then prints its errors and warnings to its Worker's logs. For readable stack traces, let the deploy upload source maps; it signs in with GitHub's OIDC token, so you store no key:
   - put your PostHog host and project ID in `posthog.json`;
   - in the PostHog project settings, under **Trusted workloads**, add a GitHub Actions workload for this repository with the deployment environment `production` and the scope `error_tracking:write`.
7. **Vendor keys** (optional). Create API keys for context.dev, SocialData, treg, OpenRouter and Apify. They go in `terraform.tfvars` as `context_dev_api_key`, `socialdata_api_key`, `treg_token`, `openrouter_api_key` and `apify_token`. A missing key only turns its source off. It never stops the Worker or a deploy. The contact search needs the treg key; without the context.dev or SocialData key, it skips the steps that use them. The check of Reddit leads needs the OpenRouter key. To add one later, apply and deploy again.

   Sending from Huglead needs [Unipile](https://dashboardv2.unipile.com), API v2: make a Production application and a Service Key, which is `unipile_api_key`. Add a webhook endpoint `https://api.huglead.com/api/webhooks/unipile` for all accounts with `email.new`, `email.new.bounce`, `message.new`, `relation.new` and every event that starts with `account.`; its signing secret is `unipile_webhook_secret`. Without both, "Sending accounts" says that sending isn't available. Only people with the PostHog flag `send-from-huglead` see that page, so this needs PostHog too. Before you turn it on for others, correct the texts that still say Huglead sends or reads no messages: the landing page's FAQ, the setup guide in `packages/shared`, the instructions for assistants in `apps/api`, and the docs in `apps/docs`. Unipile's keys expire: note the end date and replace the key before it.

   A sequence writes to a campaign's leads by itself, from the accounts of whoever started it. Only people for whom both PostHog flags `send-from-huglead` and `campaign-sequence` are on see sequences. Switching a flag works within a minute, without a deploy:
   - For one person: create the boolean flag `campaign-sequence`, targeted at them, and make sure that `send-from-huglead` is on for them too.
   - For everyone: correct the texts below and deploy them first. Then set both flags to 100%.
   - To stop every sequence: switch `campaign-sequence` off. Nothing more goes out, and every lead keeps their place for when it is on again. An answer that comes in meanwhile may not be stored, so a sequence may then write to somebody who answered.

   These texts are wrong once sequences are on for everyone, so correct them first:
   - the terms, `apps/web/src/content/legal/terms.ts`: Huglead writes to leads on its own then, as the customer set it up, from the customer's accounts and on their responsibility. LinkedIn forbids automation and may close the account;
   - the privacy policy, `apps/web/src/content/legal/privacy.ts`: a sequence also keeps a new email from a lead that answers none of ours, and every member sees its connection requests in the lead's history;
   - the landing page, `apps/web/src/content/marketing-copy.ts`: the description, and the FAQ "Does Huglead send messages for me?";
   - the docs, `apps/docs`: `introduction.mdx`, `messages.mdx`, `leads.mdx`, `privacy.mdx` and `skill.md`, and a new page about sequences;
   - the setup guide, `packages/shared/src/setup-guide/index.ts`: "Huglead never sends any";
   - the instructions for assistants, `apps/api/src/mcp/instructions.ts`, and the lead tools: an assistant has to know which leads a sequence writes to, so that it doesn't write to them as well;
   - the dialog before somebody connects an account, `ConnectAccountDialog.tsx`: sequences use the account by themselves.

   Also have a lawyer check the rules for cold email: an address and a way to opt out in every email.

   News needs the context.dev key and says so without it, and writing a post for Social posts needs the OpenRouter key. Connecting the accounts that posts go out from needs [AdaptlyPost](https://adaptlypost.com), and nothing is written before an account is connected. AdaptlyPost's one key reaches every account in a workspace, so use a workspace that holds only this Huglead's accounts, and make sure that it doesn't require approval of posts. In that workspace, create an API key with the **Admin** role, which is `adaptlypost_api_key`: a key works only in the workspace it was created in. Register the webhook once, with `POST https://post.adaptlypost.com/post/api/v1/webhooks`: its `url` is `https://api.huglead.com/api/webhooks/adaptlypost`, and its `events` are `post.published`, `post.partially_failed`, `post.failed` and `account.unauthorized`. Only the answer to that request shows the signing secret, which is `adaptlypost_webhook_secret`. Without both, the Social posts page says that connecting isn't available. A person can also change Huglead's drafts in that workspace: Huglead never writes in a draft once it is made, and publishes it as it stands. "Try again" sends the words in Huglead from a new draft, so old drafts stay there, and a person who publishes one by hand may get the post twice. It deletes the drafts of a post, changed ones too, only after the post is discarded or its organization is deleted. A draft that Huglead lost track of, for example because AdaptlyPost's answer never arrived, stays until somebody deletes it there. AdaptlyPost's plans end at a number of accounts, 20 on the smallest, so Huglead reports a warning at most once a day when somebody connects an account and there are 15 already. On a bigger plan, raise `warnFrom` under `contentAccounts` in `apps/api/src/engine/constants.ts`.

8. **GitHub.** Create an environment named `production` in the repository settings and limit its deployments to the `main` branch; the deploy job runs in it. Then create a token that can manage the repository's Actions variables and that environment's secrets.
9. **Apply.** Copy `packages/iac/environments/prod/terraform.tfvars.example` to `terraform.tfvars` and fill it in. The example's `paddle_environment` is `production`. For a first test deploy, set it to `sandbox` and leave the vendor keys empty (step 4). Then run:

   ```sh
   AWS_PROFILE=<profile> ./dx.sh bun run --cwd packages/iac plan:prod
   AWS_PROFILE=<profile> ./dx.sh bun run --cwd packages/iac apply:prod
   ```

   `dx.sh` forwards `AWS_PROFILE` itself, so you don't need `DX_FORWARD` here. `terraform.tfvars`, state and plan files hold secrets. They are gitignored, so never commit or share them. The apply creates the following:
   - D1, KV, the public R2 bucket and its CDN domain;
   - the `huglead-jobs` queue and its dead-letter queue, `huglead-jobs-dlq`;
   - Turnstile;
   - the Worker custom domains, the zone TLS settings (HTTPS only) and the CDN response headers;
   - the DMARC records (`packages/iac/modules/dmarc`). The MX, SPF, DKIM and MTA-STS records of the mail providers are managed outside Terraform;
   - the three DNS records that point docs.huglead.com to Mintlify (`packages/iac/modules/dns-records`);
   - a scoped deploy token;
   - every Actions variable and secret listed below.

   The dev environment (`plan:dev`, `apply:dev`, then `output:dev`) creates the dev bucket, Turnstile widget, D1, KV and queues, and prints the `.env` lines for the bucket and the widget.

10. **Deploy.** Merge to `main`, or run the `Deploy` workflow by hand.

    The custom domains for the web and api Workers need those Workers to exist, so the first apply may stop at `module.worker_domains`. The rest of the apply still goes through. In that case, deploy once: the deploy creates the Workers, then fails its smoke test because the hostnames don't answer yet. Run `apply:prod` again to attach the domains, then deploy again to see the smoke test pass.

Prod Terraform publishes these GitHub Actions entries, and you don't set any of them by hand.

**Secrets**, in the `production` environment:

- `CLOUDFLARE_API_TOKEN`: the deploy token.
- `WORKER_SECRETS_JSON`: the api Worker's secrets, which the deploy passes to `wrangler deploy --secrets-file`. They are `ADAPTLYPOST_API_KEY`, `ADAPTLYPOST_WEBHOOK_SECRET`, `APIFY_TOKEN`, `BETTER_AUTH_SECRET`, `CONTEXT_DEV_API_KEY`, `GOOGLE_OAUTH_CLIENT_SECRET`, `OPENROUTER_API_KEY`, `PADDLE_API_KEY`, `PADDLE_WEBHOOK_SECRET`, `R2_PUBLIC_ACCESS_KEY_ID`, `R2_PUBLIC_SECRET_ACCESS_KEY`, `RESEND_API_KEY`, `SOCIALDATA_API_KEY`, `TREG_TOKEN`, `TURNSTILE_SECRET_KEY`, `UNIPILE_API_KEY`, `UNIPILE_WEBHOOK_SECRET` and `WEBHOOK_SECRET`. Terraform generates `BETTER_AUTH_SECRET` and `WEBHOOK_SECRET`. An optional key you left empty is published as an empty string.

**Variables:**

- Cloudflare IDs: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, `CLOUDFLARE_KV_CACHE_ID`.
- Web build variables: `NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_CDN_URL`, `NEXT_PUBLIC_PADDLE_CLIENT_TOKEN`, `NEXT_PUBLIC_PADDLE_ENVIRONMENT`, `NEXT_PUBLIC_POSTHOG_KEY`, `NEXT_PUBLIC_R2_ACCOUNT_ID`, `NEXT_PUBLIC_R2_BUCKETS`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`.
- api Worker variables: `WORKER_VAR_APP_URL`, `WORKER_VAR_BASE_URL`, `WORKER_VAR_BETTER_AUTH_URL`, `WORKER_VAR_CDN_URL`, `WORKER_VAR_COOKIE_DOMAIN`, `WORKER_VAR_CORS_ORIGIN`, `WORKER_VAR_E2E`, `WORKER_VAR_GOOGLE_OAUTH_CLIENT_ID`, `WORKER_VAR_MCP_BASE_URL`, `WORKER_VAR_NODE_ENV`, `WORKER_VAR_PADDLE_ENVIRONMENT`, `WORKER_VAR_PADDLE_ORGANIZATION_PLAN_PRODUCT_ID`, `WORKER_VAR_R2_ACCOUNT_ID`, `WORKER_VAR_R2_PUBLIC_BUCKET`. `WORKER_VAR_POSTHOG_KEY` is published only when a PostHog token is set.

## Host it yourself

There are two ways to run your own Huglead:

- **On your computer**, with [First-time setup](#first-time-setup). This is for development. It searches only with the vendor keys you put in `apps/api/.env`, sends email only with a Resend key there, and doesn't run the scheduled jobs by itself, because `wrangler dev` doesn't fire cron triggers.
- **On your own Cloudflare account**, with the [production checklist](#production-checklist). This is the full installation.

The checklist is written for huglead.com. To run Huglead under your own domain:

1. Fork the repository, turn on GitHub Actions in the fork, and follow the checklist with your own domain. Skip the Paddle step.
2. Replace the values that name huglead.com:
   - In `packages/iac/environments/prod/variables.tf`, `web_hostname`, `api_hostname`, `mcp_hostname` and `cdn_hostname`, and the check on `cdn_hostname`, which only accepts `cdn.huglead.com`. Keep the api's hostname under the web app's, because the session cookie is set for `web_hostname`.
   - In `packages/iac/environments/prod/main.tf`, remove `module "dns_records"`. Its records point docs.huglead.com to Huglead's own Mintlify project. If you publish the docs yourself, replace them with the records Mintlify shows for your hostname, and change the huglead.com addresses in `apps/docs`.
   - In `packages/iac/environments/prod/backend.hcl`, the state bucket and the account ID in `endpoints`.
   - In `packages/shared/src/constants`, the files `cdn.constant.ts`, `email.constant.ts`, `github.constant.ts`, `link-rel.constant.ts` and `mcp.constant.ts`. Leave `license.constant.ts` as it is: it holds the address that answers when you need a license key. `docs.constant.ts` can stay too, unless you publish the docs yourself: the ones at docs.huglead.com describe the same software, but they show huglead.com's addresses. The right address for connecting an assistant is on your own `/connect` page.
   - `posthog.json`, if you turn PostHog on.
   - The name, which starts in `apps/web/src/lib/brand.ts`, the logo and its images (listed under [First-time setup](#first-time-setup)), and the terms and the privacy page in `apps/web/src/content/legal/`. Use your own.
   - The tests that name an old value. A push to `main` runs them before it deploys.

   If you also use the Terraform `dev` environment, change its `variables.tf` and `backend.hcl` the same way, and `CDN_URL` and `NEXT_PUBLIC_CDN_URL` in the `.env` files.

3. Create your own vendor keys. Each vendor bills you directly for the searches.

**The license key.** Without one everything works, but each account stops at 500 people checked, of whom only the ones who fit become leads, and each organization has up to 20 campaigns, 2 of them active at a time. With one there are no limits. To get a key, email hello@huglead.com with the name of your company. Then:

- on Cloudflare, once the api is deployed, export `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`, run this and paste the key when it asks:

  ```sh
  DX_FORWARD=CLOUDFLARE_ACCOUNT_ID,CLOUDFLARE_API_TOKEN ./dx.sh bun run --cwd apps/api wrangler secret put LICENSE_KEY
  ```

  It works at once, and later deploys keep it. `wrangler secret delete LICENSE_KEY` takes it away again.

- on your computer, set `LICENSE_KEY` in `apps/api/.env` and start `./dx.sh bun run dev` again.

When the key is accepted, the sidebar no longer counts the people checked. When it isn't valid or has expired, the app says so. After the key's last day the limits are back. All leads stay, and the campaigns that run go on.

The code is under the AGPL-3.0, and that license doesn't ask you for a key. The key is something the software checks.

**The model that writes Social posts.** The default is Claude Sonnet 5.6, through your OpenRouter key: $0.05 to $0.15 for a story, with its LinkedIn and its X post. To use another model, set `SOCIAL_POSTS_MODEL` to its ID on [OpenRouter](https://openrouter.ai/models), like `mistralai/mistral-5-flash`, the same way as the license key: with `wrangler secret put SOCIAL_POSTS_MODEL` on Cloudflare, or in `apps/api/.env` on your computer. The model needs structured output.

A value that can't be a model ID, like one without a `/`, stops the whole api at its start, and the message names the variable. An ID that looks right but that OpenRouter doesn't know or refuses fails only the posts, and the error names the variable and the reason: in PostHog, or in the api's log when PostHog is off.

Your model can have any price. What it costs counts toward the limit for Social posts, $10 in 30 days per organization, so a dearer model reaches it sooner. A try that gets no answer in time has no bill, so Huglead counts $0.13 for it, or the highest bill so far for that network's text when that is more. Once the limit is reached, no new post is written until older bills drop out of the 30 days. The bill of a post that has already started can go over the limit. To change it, edit `monthlyMaxMicros` under `contentWriting` in `apps/api/src/engine/constants.ts`.

The prompts were tested with the default. In our comparison, cheaper models got a fact wrong more often, so check their posts against the story. The variable changes only who writes the posts, not the models that find and grade leads.

## Turn payments on

Huglead is in a free beta: a new account starts its full search without paying, and the search stops at 500 people checked per account (`MAX_BETA_LEADS_PER_ACCOUNT` in `packages/shared/src/constants/limits.constant.ts`). `launchStage` in `packages/storage-values/src/index.ts` decides this. To charge for it:

1. Set `launchStage` to `"paid"`. An organization that joined during the beta then has to subscribe before its search goes on. The limit on people checked, the beta tag and the popup end with the beta. The homepage with the price, the pricing and refund pages, their links and the paid terms and privacy texts come back. Then set `lastUpdated` of the `paid` texts in `apps/web/src/content/legal/` to that day. In the docs, rewrite `apps/docs/limits.mdx` and the beta sentence in `apps/docs/introduction.mdx`.
2. Finish the Paddle step of the [production checklist](#production-checklist) with a live account.
3. Run the Playwright tests that the beta skips: after `./dx.sh bun run build`, `./dx.sh bun run --cwd apps/web playwright test tests/landing.spec.ts tests/onboarding.spec.ts tests/organization-billing.spec.ts tests/organization-plan.spec.ts`.
4. Deploy, and delete the sandbox rows right after, as the Paddle step says.

## Issue a license key

People who [host Huglead themselves](#host-it-yourself) write to hello@huglead.com for a license key. The api checks it with a public key, `LICENSE_PUBLIC_KEY` in `apps/api/src/constants/license.constant.ts`, and sends no request anywhere. The founder has the private key that belongs to it.

**For each email**, make a license key. `read -rs` takes the private key without showing it or leaving it in your shell history. Run it on its own, paste the private key and press Enter:

```sh
read -rs LICENSE_SIGNING_KEY
```

Then run:

```sh
export LICENSE_SIGNING_KEY
DX_FORWARD=LICENSE_SIGNING_KEY ./dx.sh bun run --silent --cwd apps/api license:issue
unset LICENSE_SIGNING_KEY
```

- It asks for the name of the company and the last day, which is one year from today if you just press Enter. The key counts through the end of that day in UTC.
- It prints the license key to send. Anybody who has it can read the name and the dates in it.
- It refuses a private key given as an argument, because arguments stay in your shell history.
- Nothing is stored, so note who got a key and until when. A single key can't be taken back before its last day.

**Replace the key pair** only when the private key is lost or somebody else has seen it. A new pair ends every license key made with the old one, as soon as an installation runs the code with the new public key, so everybody then needs a new license key.

```sh
./dx.sh bun run --silent --cwd apps/api license:keys
```

It prints both keys and saves neither. Commit the public key as `LICENSE_PUBLIC_KEY`. Keep the private key in a password manager, and never commit it or send it to anybody.

## Removing a person

The privacy page promises to delete what Huglead stored about someone who writes to privacy@huglead.com with a link to their profile. `person:remove` does that for one LinkedIn, X or Reddit profile. It deletes their leads in every organization, with messages and history, also where a member typed the link or a contact search found the person. It deletes their posts, their person record, their stored profile picture and their place on the lists of people who work for a competitor. It also puts a one-way fingerprint of the link on the removed list, so nothing is stored under that link again.

LinkedIn gives one person several links: their public name, their member ID and, in its people search, a second member ID. When a stored post, a profile lookup or the list of a competitor's employees shows more than one, the script removes them together, and it finds the person by any of them. The same goes for the X profile stored with a person. If a second link of a removed person turns up later beside the first, it is removed too. Every morning a job repeats the removals of the last 7 days, in case one was cut short.

Build the database package first, and again after pulling changes:

```sh
./dx.sh bun run turbo run build --filter=@huglead/db
```

**Rehearse on the local database.** Run the script without any Cloudflare variables, and use an invented person:

```sh
./dx.sh bun run --cwd apps/api person:remove
```

**Run it against production.** The two IDs are the GitHub Actions variables `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_D1_DATABASE_ID`. The script reads the second one as `CLOUDFLARE_DATABASE_ID`. The token is a Cloudflare API token that can edit that database.

The script also needs the public bucket, to delete the picture. `CDN_URL`, `R2_ACCOUNT_ID` and `R2_PUBLIC_BUCKET` are the GitHub Actions variables of the same name after `WORKER_VAR_`. The two keys belong to an R2 API token that can read and write that bucket. A variable you leave out comes from `apps/api/.env`. The run stops when `CDN_URL` is not where the picture is served from, but it can't tell whether the bucket behind it is the right one. With the wrong bucket the picture stays public, so compare the bucket and the R2 account it prints with the production ones.

`read -rs` takes a secret without showing it or leaving it in your shell history:

```sh
export CLOUDFLARE_ACCOUNT_ID=<account id>
export CLOUDFLARE_DATABASE_ID=<database id>
export CDN_URL=<cdn url> R2_ACCOUNT_ID=<account id> R2_PUBLIC_BUCKET=<bucket>
read -rs CLOUDFLARE_D1_TOKEN
read -rs R2_PUBLIC_ACCESS_KEY_ID
read -rs R2_PUBLIC_SECRET_ACCESS_KEY
```

Run each `read` on its own, paste the secret and press Enter. Then run:

```sh
export CLOUDFLARE_D1_TOKEN R2_PUBLIC_ACCESS_KEY_ID R2_PUBLIC_SECRET_ACCESS_KEY
DX_FORWARD=CLOUDFLARE_ACCOUNT_ID,CLOUDFLARE_DATABASE_ID,CLOUDFLARE_D1_TOKEN,CDN_URL,R2_ACCOUNT_ID,R2_PUBLIC_BUCKET,R2_PUBLIC_ACCESS_KEY_ID,R2_PUBLIC_SECRET_ACCESS_KEY ./dx.sh bun run --cwd apps/api person:remove
unset CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_DATABASE_ID CLOUDFLARE_D1_TOKEN CDN_URL R2_ACCOUNT_ID R2_PUBLIC_BUCKET R2_PUBLIC_ACCESS_KEY_ID R2_PUBLIC_SECRET_ACCESS_KEY
```

The script first says which database it uses, `production` with its ID or `local`, and which address, bucket and R2 account it deletes pictures from. It then asks for the profile link and the person's name, and shows what is stored. Nothing changes until you answer `y`.

- Paste the link when the script asks for it. It refuses a link given as an argument, because arguments stay in your shell history.
- It asks you to confirm a LinkedIn link that has unusual characters and nothing stored under it. Answer `y` only if it is exactly the link the person sent.
- It shows the other links it knows to be the same person's and removes them too. It also lists links that were typed or found on the person's leads and links that only share the name, and never deletes those itself. Check each one, and run the script again for each that is the same person.
- It doesn't find messages that are stored with someone else's lead: a colleague's answer, or messages to a contact who was replaced later. The privacy page promises to delete those too. If the person says that a customer wrote to them, look for their link and email address in `sendTo` and `sentFrom` of `lead_message` and in `address` of `lead_connection`, and delete those rows by hand.
- If a run fails, run it again for the same link. Repeating a removal is safe.
- Never paste the output into a pull request, an issue or a log. It names a person.
- After restoring the database to an earlier point, run every removal made since that point again. A restore brings the deleted data back and drops the newer fingerprints.

The script doesn't find mentions of the person inside other people's posts, and it can't recall emails that were already sent.

## Working with agents

`CLAUDE.md` is the entry point for coding agents. It covers the commands, where things live and the workflow. The rules each change must follow are in `.claude/guidance/*-rule.md`. The skills in `.claude/skills/` cover planning, building, reviewing and shipping a feature from a worktree to a merged PR.

## Getting help

- **Your account, billing or using Huglead:** email support@huglead.com.
- **A bug or an idea:** [open an issue](https://github.com/huglead/huglead/issues/new/choose). Issues are public, so leave out personal data and secrets.
- **A security problem:** report it privately, as the [security policy](.github/SECURITY.md) describes.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). You need to accept the contributor license agreement before a pull request can be merged.

## License

Copyright (C) 2026 Aaron Delasy

Huglead's source code is available under the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`). If you run a modified version as a network service, you must offer its users the modified source code.

The license does not cover the Huglead name and logo. You may say that your version is based on Huglead, but give it its own name and logo. The landing page's photos have [their own licenses](apps/web/src/components/landing/photos/README.md).
