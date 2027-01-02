import { emails, launchStage } from "@huglead/shared/constants";

const stageTexts = {
  beta: {
    billing: "",
    freeUse:
      "- **What limits free use:** the beta is limited, so that nobody can use it without end. For that we count the people Huglead has checked for your account. We also keep a one-way fingerprint of your email address for up to a year, also after your account is deleted, the website you asked us to read for up to 30 days, and your IP address for up to a day.",
    lastUpdated: "January 1, 2027",
    processor: "",
    purpose: "",
  },
  paid: {
    billing: "- **Billing:** your billing address and transaction ids. Paddle holds your card.\n",
    freeUse:
      "- **What limits free use:** what you can do before you pay is limited, so that nobody can use it without end. For that we keep a one-way fingerprint of your email address for up to a year, also after your account is deleted. We also keep the website you asked us to read for up to 30 days, and your IP address for up to a day.",
    lastUpdated: "January 1, 2027",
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
- **Accounts you send from:** if you connect your mailbox or LinkedIn account, we keep its name or address, an id for it, which service it is with and whether it is still signed in. You log in on a page of Unipile. It holds the access to your account, and we never see your password.
- **What we read there:** that access covers the whole mailbox or LinkedIn account. Unipile passes every new email, LinkedIn message and connection on to us. From the mailbox, we store the answers to emails you sent from Huglead, and whether one came back. From LinkedIn, once you sent a lead a message or a connection request from Huglead, we store whether they accepted the request and every message they send you in your one-to-one chat from then on, also about other things, until you disconnect the account. We drop the rest at once. When you open a lead, we also look up whether you two are connected on LinkedIn. We may look for a message among those you sent, to check that it went out. Of that we keep only the result.
- **Messages to your leads:** what you send from Huglead, to whom, when, and whether it went out. Members of your organization can read these messages, but only you see your connection requests. Your assistant gets the first message you sent.
- **Messages from your leads:** who wrote, when, the first 10,000 characters of the text, the subject of an email and how many files were attached, but not the files. We keep automatic replies too. Members of your organization can read all these messages, also those on LinkedIn about other things. Your assistant learns that a lead answered, but it doesn't get the text. What you write back stays in your browser tab until you press send.
- **Your leads:** the messages and outcomes you record through your assistant.
- **Sign-ins and request logs:** such as your IP address and browser.
- **Analytics:** how you use the site. We use analytics cookies with your consent where the law requires it. Without that consent, before you choose or after you reject, we still measure visits without cookies.

### Why

We use this to run and secure Huglead, ${purpose}publish the posts and send the messages you ask for, show you your leads' replies, answer you and understand how the site is used. We never sell what we read in an account you send from, or use it for ads or to train AI.

We send account emails, and one short email on days with new leads. You can turn that one off.

## Part 2: People we find

### What we may have collected

Huglead collects public posts, public profile details and job openings from Reddit, X, LinkedIn, websites and news, directly or through the data providers listed below. You can be found without having posted anything, for example when you start a new job or follow a company:

- your name, profile picture and links to your profile;
- for a Reddit account, its karma, when it was created and whether it is suspended;
- your role, your company, its industry and size, and where you work;
- when you recently took a new role, the month you started;
- the post itself, or a public comment, reaction, reply, mention or follow, also when it was on an account of the customer whose search found you;
- your work contact details, where found.

We also look at an account elsewhere with the same username, a website you link in a public profile or call your own in a post, and the website of that account. For a Reddit account, a language model reads your posts and profile text first, and later the profile text of the account we found. We stop and keep nothing from this search if you may be under 18, hide who you are or don't want to be contacted, if your website says that you are under 18, or if it isn't clear that a website or product is yours. We keep that account only when your website links to it, or when it names your website or product. We keep the contact details shown on the account and on these websites.

If a customer with a connected LinkedIn account opens what we found about you, we store whether you two are connected there or one of you has asked to connect.

If a customer writes to you with Huglead, we store the message. After an email, we also store what you or a colleague answers. After a LinkedIn message or a connection request, we store whether you accepted the request and every message you send that customer in your one-to-one chat from then on, also about other things, until the customer disconnects the account. We keep automatic replies too.

### Why

To help a customer decide whether to contact you, and to show the customer what you write to them. The legal basis is legitimate interest.

### Who gets it

The customer whose search found you, and that customer's AI assistant. Others in the customer's organization can read the messages between you too. The assistant gets the first message to you and learns that you answered, but doesn't get what you wrote. We do not sell any of it.

### How to be removed

Email ${emails.privacy} with a link to your profile. If a customer wrote to you or you answered one, tell us that too, with the email address you used. You do not need an account.

We delete the data we find under your profile, with the messages between you and a customer. Messages can also be stored with someone else, for example when you answered for a colleague, or when the customer has since chosen another contact. We look for those by your profile link and email address, and delete them too. What others wrote about you stays, for example a quote in someone else's answer or a customer's note. What is in the customer's own mailbox or LinkedIn account stays there too. We keep only a one-way fingerprint of each profile address we know for you, so that nothing is stored under your profile again.

## How long we keep data

- **Findings that led nowhere** are deleted after 30 days.
- **Profile details** older than 90 days are refreshed before use. Profile details of people who are no longer a lead are deleted after 90 days.
- **Leads, the messages to and from them and other customer data** are kept while the customer's account exists, and then as the law requires.
- **Accounts you post from:** a few minutes after you disconnect one, we remove it at AdaptlyPost and delete its name here. Its id is gone within two days.
- **Posts you discard** are deleted after a day or two, together with a draft that is still at AdaptlyPost. A post that is out stays on LinkedIn or X until you delete it there. AdaptlyPost keeps a record of it, also after your account here is deleted.
- **Accounts you send from:** when you disconnect one, are no longer in the organization, or it is deleted, we delete the account at Unipile and then its name and id here. If that fails, we try again every day. The messages stay with the lead, with the address or id they were sent from.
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
- **Unipile**, in France: connecting the mailbox or LinkedIn account you send from, sending your messages and passing on what arrives. It gets what you send and to whom, and every new email, LinkedIn message and connection in the account. LinkedIn traffic may pass through proxies in other countries. Unipile keeps the access to the account, encrypted, until we delete the account there. For a mailbox that isn't with Google or Outlook, that includes your password. It keeps what it passes on to us for up to seven days, also after you disconnect.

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
