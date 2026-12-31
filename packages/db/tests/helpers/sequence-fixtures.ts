import type { SequenceStep } from "@huglead/storage-values";

const WAIT = { kind: "now", max: 2, min: 1, n: 1, unit: "days" } as const;

export const VISIT: SequenceStep = {
  id: "0b0ad7ff-3c0f-4b7a-9f0e-0a4a3a3f1c01",
  type: "visit",
  wait: WAIT,
};

export const EMAIL_WITH_MESSAGE: SequenceStep = {
  format: "text",
  html: null,
  id: "0b0ad7ff-3c0f-4b7a-9f0e-0a4a3a3f1c02",
  mode: "ai",
  side: [
    {
      id: "0b0ad7ff-3c0f-4b7a-9f0e-0a4a3a3f1c03",
      mode: "own",
      side: [],
      text: "type",
      type: "message",
      wait: WAIT,
      within: 3,
    },
  ],
  subject: "Hello",
  text: "Hello {first_name}",
  type: "email",
  wait: WAIT,
  within: 3,
};
