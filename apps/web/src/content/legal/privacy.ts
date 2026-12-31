import { emails, launchStage } from "@huglead/shared/constants";

const stageTexts = {
  beta: {
    billing: "",
    freeUse:
      "- **What limits free use:** the beta is limited, so that nobody can use it without end. For that we count the people Huglead has checked for your account. We also keep a one-way fingerprint of your email address for up to a year, also after your account is deleted, the website you asked us to read for up to 30 days, and your IP address for up to a day.",
    lastUpdated: "December 31, 2026",
    processor: "",
    purpose: "",
  },
  paid: {
    billing: "- **Billing:** your billing address and transaction ids. Paddle holds your card.\n",
    freeUse:
      "- **What limits free use:** what you can do before you pay is limited, so that nobody can use it without end. For that we keep a one-way fingerprint of your email address for up to a year, also after your account is deleted. We also keep the website you asked us to read for up to 30 days, and your IP address for up to a day.",
    lastUpdated: "December 31, 2026",
    processor: "- **Paddle:** payments.\n",
    purpose: "take payments, ",
  },
};

const { billing, freeUse, lastUpdated, processor, purpose } = stageTexts[launchStage];

export const PRIVACY_CONTENT = `Aaron Delasy, an individual based in Ukraine, operates Huglead and is responsible for the personal data Huglead collects and uses (the "data controller"). In this policy, "we" and "us" mean Aaron Delasy.

This policy speaks to two groups of people:

- **Customers**, who visit this site or have a Huglead account. Part 1 is for you.
- **People whose public posts or profiles we find.** Part 2 is for you, and you do not need an account to use it.

Everything after part 2 is for both.

## Part 1: Customers

### What we collect

- **Account details:** your name, email address, password and profile image.
${billing}- **Your business:** details of your product, your website and the social accounts you add. We read a social account only after you save it: its posts, and who reacts to, comments on, mentions or follows it. Remove it in settings and we stop.
- **Accounts you post from:** if you connect your LinkedIn or X account, we keep its name, an id for it, whether it is a company page and whether it is still signed in. You log in through AdaptlyPost. It holds the access to your account, and we never see your password.
- **Your posts:** the drafts, your changes, when a post should go out, and whether and where it did.
- **Your leads:** the messages and outcomes you record through your assistant.
- **Sign-ins and request logs:** such as your IP address and browser.
- **Analytics:** how you use the site. We use analytics cookies with your consent where the law requires it. Without that consent, before you choose or after you reject, we still measure visits without cookies.

### Why

We use this to run and secure Huglead, ${purpose}publish the posts you ask for, answer you and understand how the site is used.

We send account emails, and one short email on days with new leads. You can turn that one off.

## Part 2: People we find

### What we may have collected

Huglead collects public posts, public profile details and job openings from Reddit, X, LinkedIn, websites and news, directly or through the data providers listed below. You can be found without having posted anything, for example when you start a new job or follow a company:

- your name, profile picture and links to your profile;
- your role, your company, its industry and size, and where you work;
- when you recently took a new role, the month you started;
- the post itself, or a public comment, reaction, reply, mention or follow, also when it was on an account of the customer whose search found you;
- your work contact details, where found.

We also look at an account elsewhere with the same username, a website you link in a public profile or call your own in a post, and the website of that account. For a Reddit account, a language model reads your posts and profile text first, and later the profile text of the account we found. We stop and keep nothing from this search if you may be under 18, hide who you are or don't want to be contacted, if your website says that you are under 18, or if it isn't clear that a website or product is yours. We keep that account only when your website links to it, or when it names your website or product. We keep the contact details shown on the account and on these websites.

### Why

To help a customer decide whether to contact you. The legal basis is legitimate interest.

### Who gets it

The customer whose search found you, and that customer's AI assistant. We do not sell it.

### How to be removed

Email ${emails.privacy} with a link to your profile. You do not need an account.

We delete the data. We keep only a one-way fingerprint of each profile address we know for you, so that you are never stored again.

## How long we keep data

- **Findings that led nowhere** are deleted after 30 days.
- **Profile details** older than 90 days are refreshed before use. Profile details of people who are no longer a lead are deleted after 90 days.
- **Leads and other customer data** are kept while the customer's account exists, and then as the law requires.
- **Accounts you post from:** a few minutes after you disconnect one, we remove it at AdaptlyPost and delete its name here. Its id is gone within two days.
- **Posts you discard** are deleted after a day or two, together with a draft that is still at AdaptlyPost. A post that is out stays on LinkedIn or X until you delete it there. AdaptlyPost keeps a record of it, also after your account here is deleted.
${freeUse}

## Service providers

These companies process data to run Huglead:

- **Cloudflare:** hosting, storage and bot protection.
${processor}- **Resend:** email.
- **Google:** sign-in, when you choose it.
- **PostHog**, in the EU: analytics and error reports.
- **Mintlify**, in the US: hosting the documentation.
- **context.dev, SocialData, treg, Apify and OpenRouter:** finding, reading and grading public sources. To find work email addresses, treg asks further data providers. For your posts, context.dev finds and reads news about your market, and OpenRouter writes drafts from the news, your business details and your recent posts.
- **AdaptlyPost:** connecting your social accounts and publishing your posts. It gets the text of a post and the story link, if you add one. When you connect an account, AdaptlyPost also reads its posts from the last 180 days, and it collects their statistics while the account stays connected.

## Cookies

We use cookies for sign-in, security and bot protection. With your consent where the law requires it, we also use them for analytics and to remember your preferences. Change your choice with "Cookie settings" in the site footer.

## Your rights

You can ask for a copy of your data, have it corrected, deleted or exported, and object to its use. Email ${emails.privacy}.

If you think we handle your data wrongly, you can also complain to the data protection authority where you live or work.

Accounts are deleted by email too. Write to ${emails.support} from your account's address.

## Changes

We announce changes to customers by email and update the date at the top of this page.

## Contact

Write to Aaron Delasy at ${emails.privacy}.
`;

export const PRIVACY_TITLE = "Huglead Privacy Policy";
export const PRIVACY_PAGE_TITLE = "Privacy Policy · Huglead";
export const PRIVACY_PAGE_DESCRIPTION =
  "What Huglead collects about customers and about people whose public posts or profiles it finds, how long it is kept and how to be removed.";
export const PRIVACY_LAST_UPDATED = lastUpdated;
