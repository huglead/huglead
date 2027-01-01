import type { SequenceStep } from "@huglead/storage-values";
import { isSplitStep, splitOf } from "./steps.js";

const FREE_ROLES = ["idea", "story", "question", "nudge"] as const;

type TextRole = (typeof FREE_ROLES)[number] | "answered" | "close" | "first";

/** `also` is the first email to somebody who already got messages. */
export type SequenceTextRole = TextRole | "also";

interface TextsAbove {
  commentCount: number;
  isAnswered: boolean;
  isMailed: boolean;
  roles: readonly TextRole[];
}

interface TextPlace {
  above: TextsAbove;
  role: TextRole;
  side: readonly TextPlace[];
  step: SequenceStep;
}

const NOTHING_ABOVE: TextsAbove = {
  commentCount: 0,
  isAnswered: false,
  isMailed: false,
  roles: [],
};

const FIRST_COMMENT = "This is something we hear a lot. What have you tried so far?";

const OWN_COMMENTS = [
  FIRST_COMMENT,
  "Good point, {first_name}. Did anything change since then?",
  "Thanks for sharing this. How does the rest of your team see it?",
  "Interesting, {first_name}. Would you do it the same way again?",
  "We see the same elsewhere. What helped you the most?",
  "Good to read, {first_name}. How is it going at {company} now?",
];

const OWN_MESSAGES: Readonly<Record<TextRole, string>> = {
  answered: "Good to hear from you, {first_name}. Do ten minutes this week work for you?",
  close: "{first_name}, I'll leave it at this. If it comes up again, just write back.",
  first: "Hi {first_name}, your post sounded familiar. How do you handle this at {company} today?",
  idea: "Hi {first_name}, we help companies like {company} with exactly this. Want to see how it looks?",
  nudge: "Hi {first_name}, still happy to help if the timing is better now.",
  question: "{first_name}, I'm curious: who looks after this at {company}?",
  story:
    "{first_name}, one more thing: you can try it next to what you use now and only switch if you like it.",
};

const OWN_EMAILS: Readonly<Record<TextRole, string>> = {
  answered: mail("Good to hear from you. Do ten minutes this week work for you?"),
  close: mail("I'll leave it here. If it comes up again, just answer this email."),
  first: mail(
    "Your post sounded familiar. How do you handle this at {company} today?\n\nWe help companies like yours with it. Worth a quick look?",
  ),
  idea: mail(
    "In case this got buried: I can show you how other companies handle it. It takes ten minutes.",
  ),
  nudge: mail("Still happy to help if the timing is better now."),
  question: mail("I'm curious: who looks after this at {company}?"),
  story: mail(
    "One more thing: you can try it next to what you use now and only switch if you like it.",
  ),
};

const OWN_EMAIL_AFTER_MESSAGES = mail(
  "I also wrote to you on LinkedIn, so I'll keep this short.\n\nWe help companies like {company} with exactly this. Worth a quick look?",
);

export const startingTexts = {
  comment: FIRST_COMMENT,
  email: OWN_EMAILS.first,
  message: OWN_MESSAGES.first,
  note: "Hi {first_name}, I work with companies like {company}. Would be good to stay in touch.",
  subject: "An idea for {company}",
} as const;

const OWN_TEXTS: ReadonlySet<string> = new Set([
  ...OWN_COMMENTS,
  ...Object.values(OWN_MESSAGES),
  ...Object.values(OWN_EMAILS),
  OWN_EMAIL_AFTER_MESSAGES,
]);

function mail(text: string): string {
  return `Hi {first_name},\n\n${text}\n\n{sender_name}`;
}

function isWritten(step: SequenceStep): boolean {
  return step.type === "message" || step.type === "email" || step.type === "followup";
}

function roleOf(step: SequenceStep, above: TextsAbove, isLast: boolean): TextRole {
  if (above.isAnswered) {
    return "answered";
  }

  if (above.roles.length === 0 || (step.type === "email" && !above.isMailed)) {
    return "first";
  }

  const free = FREE_ROLES.find((role) => !above.roles.includes(role));
  return free === undefined || (isLast && above.roles.length > 1) ? "close" : free;
}

function ownTextOf(step: SequenceStep, role: TextRole, above: TextsAbove): string | undefined {
  switch (step.type) {
    case "comment":
      return OWN_COMMENTS[above.commentCount % OWN_COMMENTS.length];
    case "message":
      return OWN_MESSAGES[role];
    case "email":
    case "followup":
      return role === "first" && above.roles.length > 0
        ? OWN_EMAIL_AFTER_MESSAGES
        : OWN_EMAILS[role];
    default:
      return undefined;
  }
}

function textsBelow(above: TextsAbove, step: SequenceStep, role: TextRole): TextsAbove {
  if (step.type === "comment") {
    return { ...above, commentCount: above.commentCount + 1 };
  }

  return isWritten(step)
    ? {
        ...above,
        isAnswered: false,
        isMailed: above.isMailed || step.type !== "message",
        roles: [...above.roles, role],
      }
    : above;
}

function placesIn(steps: readonly SequenceStep[], start: TextsAbove): TextPlace[] {
  const lastId = steps.findLast(isWritten)?.id;
  let above = start;

  return steps.map((step) => {
    const place = { above, role: roleOf(step, above, step.id === lastId), step };
    above = textsBelow(above, step, place.role);
    const side = isSplitStep(step)
      ? placesIn(step.side, { ...above, isAnswered: splitOf(step).main === "no" })
      : [];

    return { ...place, side };
  });
}

function fitPlace({ above, role, side, step }: TextPlace): SequenceStep {
  const text = ownTextOf(step, role, above);
  const fitted =
    text !== undefined && "text" in step && OWN_TEXTS.has(step.text) ? { ...step, text } : step;

  return isSplitStep(fitted) ? { ...fitted, side: side.map(fitPlace) } : fitted;
}

export function fitTexts(steps: readonly SequenceStep[]): SequenceStep[] {
  return placesIn(steps, NOTHING_ABOVE).map(fitPlace);
}

function withSides(place: TextPlace): TextPlace[] {
  return [place, ...place.side.flatMap(withSides)];
}

/** What a message or an email is there for, by the texts that lead to it. */
export function textRoleOf(steps: readonly SequenceStep[], id: string): SequenceTextRole {
  const place = placesIn(steps, NOTHING_ABOVE)
    .flatMap(withSides)
    .find(({ step }) => step.id === id);
  const role = place?.role ?? "first";

  return role === "first" && place !== undefined && place.above.roles.length > 0 ? "also" : role;
}
