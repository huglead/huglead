import type { SequenceStepType } from "@huglead/storage-values";
import { limits } from "../constants/limits.constant.js";

export interface SequenceDailyLimit {
  count: number;
  many: string;
  name: string;
  one: string;
}

const EMAILS: SequenceDailyLimit = {
  count: limits.MAX_FIRST_EMAILS_PER_DAY,
  many: "emails",
  name: "email",
  one: "email",
};

export const sequenceDailyLimits: Readonly<Record<SequenceStepType, SequenceDailyLimit>> = {
  comment: { count: limits.MAX_COMMENTS_PER_DAY, many: "comments", name: "reply", one: "comment" },
  connect: {
    count: limits.MAX_CONNECTION_REQUESTS_PER_DAY,
    many: "invitations",
    name: "request",
    one: "invitation",
  },
  email: EMAILS,
  follow: { count: limits.MAX_FOLLOWS_PER_DAY, many: "follows", name: "follow", one: "follow" },
  followup: EMAILS,
  like: { count: limits.MAX_LIKES_PER_DAY, many: "likes", name: "like", one: "like" },
  message: {
    count: limits.MAX_FIRST_LINKEDIN_MESSAGES_PER_DAY,
    many: "messages",
    name: "direct",
    one: "message",
  },
  visit: {
    count: limits.MAX_PROFILE_VISITS_PER_DAY,
    many: "profile visits",
    name: "visit",
    one: "profile visit",
  },
  withdraw: {
    count: limits.MAX_WITHDRAWALS_PER_DAY,
    many: "withdrawals",
    name: "withdraw",
    one: "withdrawal",
  },
};
