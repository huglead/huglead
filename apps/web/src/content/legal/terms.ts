import { emails, launchStage, limits, routes } from "@huglead/shared/constants";
import { PLAN_MONTHLY_PRICE } from "../plan-price";

const stageTexts = {
  beta: {
    cost: `## 7. The beta

Huglead is in beta and free to use. Each account can have up to ${limits.MAX_BETA_LEADS_PER_ACCOUNT} people checked, counted over all its organizations. A person or company counts once Huglead stores them as a possible lead, so those who turn out not to fit, those you reject and those in a deleted organization count too. After that Huglead stops looking for new people. The leads you have stay in your account.

We may change or end the beta. We never charge you for using it.

## 8. Refunds

There is nothing to refund, because the beta is free.`,
    lastUpdated: "December 31, 2026",
    pageDescription:
      "What Huglead does, what the free beta includes, and what you are responsible for.",
    role: "operated",
  },
  paid: {
    cost: `## 7. Price and payment

Huglead costs ${PLAN_MONTHLY_PRICE}, charged in advance every month until you cancel. Tax may be added at checkout.

Paddle is our reseller and the merchant of record. It sells you the subscription, takes the payment, handles tax and sends the invoice. Aaron Delasy provides Huglead to you under these terms.

You can cancel in billing at any time. Cancelling takes effect at the end of the month you have paid for.

We announce a price change by email at least 30 days ahead.

## 8. Refunds

The [refund policy](${routes.refunds}) says when you get your money back and how to ask.`,
    lastUpdated: "December 31, 2026",
    pageDescription:
      "What Huglead does, what it costs, how to cancel, and what you are responsible for.",
    role: "operated and sold",
  },
};

const { cost, lastUpdated, pageDescription, role } = stageTexts[launchStage];

export const TERMS_CONTENT = `Huglead is ${role} by Aaron Delasy, an individual based in Ukraine ("we", "us"). These terms are an agreement between you and Aaron Delasy. You accept them when you create an account or use the service.

## 1. What Huglead does

Huglead finds public signs of buying interest, prepares leads and messages, and hands them to an AI assistant you connect. It can also write posts from news about your market and publish them.

## 2. Messages to leads

You decide whom to write to and what the message says. Huglead never writes to a lead on its own.

If you connect your mailbox or LinkedIn account, Huglead sends an email, connection request, comment or message from that account when you press the button for it. It does that through Unipile, a separate service. The rules of LinkedIn or your mail provider apply too. Every other message you send yourself or through your assistant.

LinkedIn may restrict or close an account that uses tools like this, and a mail provider may block a mailbox. You connect an account at your own risk.

You are responsible for every message you send, with Huglead, yourself or through your assistant. That includes having the right to write to a person, stopping when they don't want to hear from you, and following the laws and platform rules that apply, including those on marketing messages.

## 3. Your posts

If you connect a social account, Huglead publishes a post there when you post or schedule it. It does that through AdaptlyPost, a separate service. AdaptlyPost's terms and the rules of the network apply too.

An AI writes the drafts from news, and they can be wrong. Read each one before it goes out. You are responsible for what you publish.

## 4. Your assistant

Your assistant is a separate service with its own terms. What it does with leads is governed by your agreement with its provider.

## 5. Leads

Leads come from public sources and may be wrong or out of date. We do not promise a number of leads or replies.

## 6. Acceptable use

You may not:

- send spam, harass or discriminate against people, or profile them unlawfully;
- resell the data;
- use Huglead in a way that breaks another service's rules;
- try to break or overload the service.

${cost}

## 9. Ending your account

To close your account, email ${emails.support}. We may suspend an account that breaks these terms.

## 10. Your content

You keep your content. You let us store and process it to run the service for you.

## 11. Liability

The service is provided "as is". Our liability is limited as far as the law allows.

## 12. Changes to these terms

We announce changes by email and update the date at the top of this page.

## 13. Contact

Write to Aaron Delasy at ${emails.legal}.
`;

export const TERMS_TITLE = "Huglead Terms of Service";
export const TERMS_PAGE_TITLE = "Terms of Service · Huglead";
export const TERMS_PAGE_DESCRIPTION = pageDescription;
export const TERMS_LAST_UPDATED = lastUpdated;
