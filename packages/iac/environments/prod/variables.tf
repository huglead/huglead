variable "cloudflare_account_id" {
  type        = string
  description = "32-character hex Cloudflare account ID."

  validation {
    condition     = can(regex("^[0-9a-f]{32}$", var.cloudflare_account_id))
    error_message = "cloudflare_account_id must be your 32-character hex Cloudflare account ID."
  }
}

variable "cloudflare_zone_id" {
  type        = string
  description = "Cloudflare zone ID for the huglead.com apex domain."

  validation {
    condition     = can(regex("^[0-9a-f]{32}$", var.cloudflare_zone_id))
    error_message = "cloudflare_zone_id must be your 32-character hex Cloudflare zone ID."
  }
}

variable "cloudflare_api_token" {
  description = "Cloudflare API token used by the Cloudflare provider. It has to manage everything in this environment, other API tokens included. Create it as a user token, under User settings > API credentials: Cloudflare's docs say that Turnstile doesn't support account API tokens. Set in terraform.tfvars (or via TF_VAR_cloudflare_api_token)."
  type        = string
  sensitive   = true
}

variable "github_token" {
  description = "GitHub token used by the GitHub provider. It has to manage the repository's Actions variables and the secrets of its production environment. Set in terraform.tfvars (or via TF_VAR_github_token)."
  type        = string
  sensitive   = true
}

variable "github_repository" {
  type        = string
  description = "GitHub repo (owner/repo) whose Actions variables and secrets this environment publishes."
}

variable "web_hostname" {
  type        = string
  description = "Public hostname for the web app. A worker custom domain binds it straight to the web worker; there is no origin server behind it."
  default     = "huglead.com"
}

variable "api_hostname" {
  type        = string
  description = "Public hostname for the API and its WebSocket upgrades. A worker custom domain binds it straight to the api worker. Keep it under web_hostname: the session cookie is set for that domain."
  default     = "api.huglead.com"
}

variable "mcp_hostname" {
  type        = string
  description = "Public hostname for the MCP server. A worker custom domain binds it to the api worker, which gets it as MCP_BASE_URL and answers only the MCP server's paths on it. Must match MCP_URL in packages/shared/src/constants/mcp.constant.ts, the address the site shows."
  default     = "mcp.huglead.com"
}

variable "web_worker_name" {
  type        = string
  description = "Worker script name serving web_hostname. Must match the `name` in apps/web/wrangler.jsonc — wrangler owns the script, Terraform only attaches the hostname to it."
  default     = "huglead-web"
}

variable "api_worker_name" {
  type        = string
  description = "Worker script name serving api_hostname and mcp_hostname. Must match the `name` in apps/api/wrangler.jsonc — wrangler owns the script (and its Durable Object, D1 and KV bindings), Terraform only attaches the hostnames to it."
  default     = "huglead-api"
}

variable "cdn_hostname" {
  type        = string
  description = "Public hostname for the static-asset CDN bucket. CDN_URL is \"https://<cdn_hostname>\". This value is also the cdn_domain of the cdn-response-headers module, so it defines the domain whose responses get X-Robots-Tag, X-Content-Type-Options and the sandboxing Content-Security-Policy for the whole zone — dev's bucket is covered only because dev.cdn.huglead.com is a subdomain of it. The validation below therefore pins this to the parent host rather than mirroring the rule's expression: any deeper value would serve prod correctly while narrowing cdn_domain until the other environments' hostnames fall outside the rule."
  default     = "cdn.huglead.com"

  validation {
    condition     = var.cdn_hostname == "cdn.huglead.com"
    error_message = "cdn_hostname must be exactly \"cdn.huglead.com\", the parent host. It feeds the cdn-response-headers module as cdn_domain, and that ruleset is the huglead.com zone's single response-header entrypoint, so prod's value alone defines the coverage for every environment's CDN host in the shared zone: the rule matches that domain and its subdomains (http.host eq \"cdn.huglead.com\" or ends_with(http.host, \".cdn.huglead.com\")), and every other environment sits on a subdomain of it (dev is \"dev.cdn.huglead.com\") with no ruleset of its own. Pinning the parent is what guarantees they stay covered. A deeper host (\"foo.cdn.huglead.com\") would leave prod covered while dropping every sibling hostname out of the rule, and a host outside the domain (\"evilcdn.huglead.com\", \"assets.huglead.com\") would drop them all — each still planning and applying cleanly in BOTH environments while the buckets serve user-uploaded avatars with no X-Robots-Tag, no X-Content-Type-Options, and no sandboxing Content-Security-Policy. Moving the CDN to a different parent domain means moving every environment's hostname with it and updating this check and dev's together."
  }
}

variable "d1_database_name" {
  type        = string
  description = "Name of the production D1 database. It must match the `database_name` of the d1_databases binding in packages/db/wrangler.jsonc, because that is the name `wrangler d1 migrations apply` and `wrangler d1 export` are given in CI."
  default     = "huglead"
}

variable "d1_primary_location_hint" {
  type        = string
  description = "Region hint for D1's single write leader (wnam, enam, weur, eeur, apac, oc); null lets Cloudflare place it near the first write. Read replication stays off (beta, out of scope), so this hint decides where every read is served from too."
  default     = "weur"
}

variable "google_oauth_client_id" {
  type        = string
  description = "Google OAuth client identifier for Better Auth login, deployed as a Worker var. Create a web client with the redirect URI https://<api_hostname>/api/auth/callback/google."

  validation {
    condition     = trimspace(var.google_oauth_client_id) != ""
    error_message = "google_oauth_client_id must be set: the sign-in and sign-up pages always offer Google."
  }
}

variable "google_oauth_client_secret" {
  type        = string
  description = "Google OAuth client secret for Better Auth login, deployed as a Worker secret."
  sensitive   = true

  validation {
    condition     = trimspace(var.google_oauth_client_secret) != ""
    error_message = "google_oauth_client_secret must be set: the sign-in and sign-up pages always offer Google."
  }
}

variable "paddle_api_key" {
  type        = string
  description = "Optional Paddle server API key deployed as a Worker secret. Nobody pays, so Paddle isn't needed, while launchStage in packages/storage-values/src/index.ts is \"beta\". In the change that sets it to \"paid\", also correct what no code switches: the free beta in README.md and apps/docs, and the date of the paid texts in apps/web/src/content/legal."
  sensitive   = true
  default     = ""
}

variable "paddle_webhook_secret" {
  type        = string
  description = "Optional Paddle webhook signing secret deployed as a Worker secret. It belongs to a notification destination for https://<api_hostname>/api/webhooks/paddle."
  sensitive   = true
  default     = ""
}

variable "resend_api_key" {
  type        = string
  description = "Optional Resend API key deployed as a Worker secret. Empty sends no email. Verify the domain of helloSender in packages/shared/src/constants/email.constant.ts at Resend first: the dmarc module makes other servers reject mail that fails its checks."
  sensitive   = true
  default     = ""
}

variable "context_dev_api_key" {
  type        = string
  description = "Optional context.dev API key deployed as a Worker secret. Empty turns that source off."
  sensitive   = true
  default     = ""
}

variable "socialdata_api_key" {
  type        = string
  description = "Optional SocialData API key deployed as a Worker secret. Empty turns that source off."
  sensitive   = true
  default     = ""
}

variable "treg_token" {
  type        = string
  description = "Optional treg token deployed as a Worker secret. Empty turns that source off."
  sensitive   = true
  default     = ""
}

variable "unipile_api_key" {
  type        = string
  description = "Optional Unipile Service Key (API v2) deployed as a Worker secret. Empty turns sending from Huglead off. Create it in a Production application, and replace it before it expires."
  sensitive   = true
  default     = ""
}

variable "unipile_webhook_secret" {
  type        = string
  description = "Optional signing secret of the Unipile webhook endpoint, deployed as a Worker secret. Empty turns sending from Huglead off. The endpoint is https://<api_hostname>/api/webhooks/unipile, for all accounts, with the events email.new, email.new.bounce, message.new, relation.new and every one that starts with account."
  sensitive   = true
  default     = ""
}

variable "inboxkit_api_key" {
  type        = string
  description = "Optional InboxKit API key, deployed as a Worker secret. Without it, the other two InboxKit values and domain_registrant, nobody can buy a domain or a mailbox. Create it in the InboxKit dashboard under Settings > API & MCP, for an account whose wallet has money: every domain is paid from it, up to $20 each and ten a day."
  sensitive   = true
  default     = ""
}

variable "inboxkit_workspace_id" {
  type        = string
  description = "Optional id of the InboxKit workspace that holds every domain and mailbox of this installation, deployed as a Worker secret. It is the uid of a workspace in the answer of InboxKit's POST /v1/api/workspaces/list."
  sensitive   = true
  default     = ""
}

variable "inboxkit_events_secret" {
  type        = string
  description = "Optional signing secret of InboxKit's real-time email events, deployed as a Worker secret. It starts with whsec_ and comes from the endpoint \"Get the email events signing secret\" in InboxKit's docs."
  sensitive   = true
  default     = ""
}

variable "domain_registrant" {
  type = object({
    first_name    = string
    last_name     = string
    email         = string
    phone         = string
    address_line1 = string
    city          = string
    state         = string
    country       = string
    postal_code   = string
  })
  description = "Optional legal owner of every domain that is bought, deployed as a Worker secret. Use the real contact details of whoever runs this installation: the registry can take a domain back when they are wrong, and sends its confirmation to this email address. The phone starts with + and the country code, and the country is its two-letter code."
  sensitive   = true
  default     = null
}

variable "adaptlypost_api_key" {
  type        = string
  description = "Optional AdaptlyPost API key with the Admin role, deployed as a Worker secret. Empty keeps Social posts from connecting accounts. It reaches every account in its workspace, so create it in one that holds only this installation's accounts and doesn't require approval of posts. Drafts of earlier tries stay there until the post is discarded. One that a person publishes by hand before Huglead's post goes out counts as the post; a later one is a second post."
  sensitive   = true
  default     = ""
}

variable "adaptlypost_webhook_secret" {
  type        = string
  description = "Optional signing secret of the AdaptlyPost webhook, deployed as a Worker secret. Empty keeps Social posts from connecting accounts. Register the webhook with POST https://post.adaptlypost.com/post/api/v1/webhooks, the url https://<api_hostname>/api/webhooks/adaptlypost and the events post.published, post.partially_failed, post.failed and account.unauthorized. Only the answer to that request shows the secret."
  sensitive   = true
  default     = ""
}

variable "openrouter_api_key" {
  type        = string
  description = "Optional OpenRouter API key deployed as a Worker secret. Empty turns that source off."
  sensitive   = true
  default     = ""
}

variable "apify_token" {
  type        = string
  description = "Optional Apify token deployed as a Worker secret. Empty turns that source off."
  sensitive   = true
  default     = ""
}

variable "posthog_key" {
  type        = string
  description = "PostHog project token (phc_...) for product analytics and error tracking in the browser and the api. Not a secret (it ships in the client bundle); published as the NEXT_PUBLIC_POSTHOG_KEY GitHub Actions variable for the OpenNext build and, when set, as WORKER_VAR_POSTHOG_KEY, which the deploy passes to the api Worker as POSTHOG_KEY. Empty keeps PostHog off everywhere. For readable stack traces, put your project in posthog.json and, under Trusted workloads in the PostHog project settings, add a GitHub Actions workload for this repository with the environment production and the scope error_tracking:write."
  default     = ""

  validation {
    condition     = var.posthog_key == "" || can(regex("^phc_[A-Za-z0-9]+$", var.posthog_key))
    error_message = "posthog_key must be empty or a PostHog project token: phc_ followed by letters and digits."
  }
}

variable "paddle_environment" {
  type        = string
  description = "Paddle environment for both api and web (sandbox | production). Published in the api_worker_vars output and as the NEXT_PUBLIC_PADDLE_ENVIRONMENT GitHub Actions variable. In sandbox anybody can pay with a test card. After a change from sandbox to production, deploy, and before anybody has paid run `DELETE FROM organization_subscription; DELETE FROM paddle_address;` once in the D1 console: sandbox subscriptions would keep their access and block a real checkout."
  default     = "production"

  validation {
    condition     = contains(["sandbox", "production"], var.paddle_environment)
    error_message = "paddle_environment must be \"sandbox\" or \"production\"."
  }
}

variable "paddle_client_token" {
  type        = string
  description = "Paddle client-side token (live_... or test_...) used by Paddle.js in the browser. Not a secret (it ships in the client bundle); published as the NEXT_PUBLIC_PADDLE_CLIENT_TOKEN GitHub Actions variable for the OpenNext build."
  default     = ""
}

variable "paddle_organization_plan_product_id" {
  type        = string
  description = "Paddle product id (pro_...) holding the one recurring price: 99 USD every 1 month, no trial, quantity 1-1, no country overrides, with lookup_key organization_month in its custom data. The former 100 USD price is still recognized but never sold, so keep it active while a subscription uses it; the api reports any other price. Not a secret (a product identifier); published in the api_worker_vars output. Empty or without that price, checkout returns 502."
  default     = ""
}
