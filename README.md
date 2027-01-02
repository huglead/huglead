# Huglead

**Huglead finds people asking for what you sell, and drafts a message to each one.**

[![Huglead turns a website address into a list of people asking for that product, then shows one person's post and a drafted message to copy and send.](.github/assets/demo.gif)](https://huglead.com)

Give it your website. It works out who buys from you, then looks through Reddit, X, LinkedIn and the news for people who need something like it now. For each one you see what they wrote, why now is a good time to write, and a score. Huglead never writes to a lead on its own: you decide what goes out.

It is for founders and teams who would rather write to people with a real need than work through a list of names. Use it on the website, or from Claude, ChatGPT, Gemini and other AI assistants.

Huglead is in beta and free, and needs no card. **[Try it](https://huglead.com)** or [read the docs](https://docs.huglead.com).

## Development

You need git and [Docker](https://docs.docker.com/get-started/get-docker/). Everything else runs in a container. On macOS, use Docker Desktop 4.34 or later and turn on **Settings → Resources → Network → Enable host networking**.

```sh
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
./dx.sh bun install
./dx.sh bun run --cwd packages/db db:migrate:dev
./dx.sh bun run dev
```

Huglead now runs at http://localhost:26440. The sign-up form doesn't work without keys, so create your account in a second terminal:

```sh
./dx.sh bun run --cwd packages/db db:mint-login-link you@example.com
./dx.sh bun run --cwd apps/api seed:leads <organization slug>
```

The first command prints a login link to open and the slug of your organization. The second fills that organization with invented leads.

- **Real leads need real keys.** The app starts with the example files as they are. Their comments say what each key turns on.
- **Scheduled jobs don't run on their own locally**, even with keys. To run the ones due every 5 minutes: `curl 'http://localhost:27440/cdn-cgi/local/scheduled?cron=*/5+*+*+*+*'`
- **The container asks for 8 CPUs** and doesn't start on a machine with fewer. Lower the limit in `docker-compose.yml` if you need to.

## Host it yourself

Huglead runs on your own Cloudflare account, under your own domain and with your own API keys. Each vendor bills you directly. In Cloudflare, add a domain that you use for nothing else, because the setup changes HTTPS, header and email rules for all of it. Then open **Workers & Pages** once, or the first deploy fails, and switch to the Workers Paid plan: the free one allows too little computing time to sign in.

1. Fork this repository and turn on GitHub Actions in the fork. In its settings, create an environment named `production` that only `main` can deploy to.
2. Replace huglead.com with your domain in the [production Terraform](packages/iac/environments/prod) and the [shared constants](packages/shared/src/constants), and huglead/huglead with your fork. Remove the DNS records for docs.huglead.com. Keep the addresses of the docs and of the license, which is where you ask for a key. Use your own name, logo and [legal pages](apps/web/src/content/legal). Some tests name the old values, and they run before every deploy.
3. Create an R2 bucket for the Terraform state and an R2 API token that can write to it. Enter the bucket and your account ID in `backend.hcl`, and save the token's S3 keys as the default profile in `~/.aws/credentials`.
4. Copy `terraform.tfvars.example` to `terraform.tfvars` and fill it in. The descriptions in `variables.tf` say where each value comes from and which ones are optional. Leave the Paddle values as they are.
5. Run `./dx.sh bun run --cwd packages/iac apply:prod`, then push to `main` to deploy. The first time, do both twice: your domain can only be attached to an app that is already deployed, so the first round ends with errors. The second time there is nothing to push, so run the **Deploy** workflow by hand on the fork's Actions page.

Campaign sequences, which write to leads on their own, stay hidden until you create the PostHog flag `campaign-sequence`. Only people with both that flag and `send-from-huglead` see them. Both flags work within a minute, without a deploy. Switching `campaign-sequence` off stops every sequence, and leads keep their place, but an answer that comes in meanwhile may not be stored. Before you turn both on for everyone:

- Correct what says that Huglead never writes by itself: the top of this README, the [terms and the privacy policy](apps/web/src/content/legal), the [landing page](apps/web/src/content/marketing-copy.ts), the [docs](apps/docs), the [setup guide](packages/shared/src/setup-guide/index.ts), the [instructions for AI assistants](apps/api/src/mcp/instructions.ts) and the dialog that connects an account. The privacy policy also has to say that a lead's new email can be stored, and that every member sees the connection requests of a sequence.
- Ask a lawyer about cold email, which often needs an address and a way to opt out. LinkedIn forbids automation and may close an account that uses it.

Without a license key, Huglead stops at 500 people checked for each account and 2 active campaigns for each organization. To lift the limits, email hello@huglead.com with the name of your company.

When someone asks you to delete what Huglead stored about them, run `./dx.sh bun run --cwd apps/api person:remove`. It explains each step, but it needs the setup under [Development](#development) and current builds: run `./dx.sh bun run turbo run build --filter='@huglead/api^...'` before the first time and after every pull.

## Getting help

- **Your account or using Huglead:** email support@huglead.com.
- **A bug or an idea:** [open an issue](https://github.com/huglead/huglead/issues/new/choose). Issues are public, so leave out personal data and secrets.
- **A security problem:** report it privately, as the [security policy](.github/SECURITY.md) describes.

## Contributing

Fixes, features and documentation are welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md).

## License

Copyright (C) 2026 Aaron Delasy

Huglead is open source under the [GNU Affero General Public License, version 3 only](LICENSE). If you run a modified version as a network service, you must offer its users the modified source code.

The license does not cover the Huglead name and logo, so give your version its own. The landing page's photos have [their own licenses](apps/web/src/components/landing/photos/README.md).
