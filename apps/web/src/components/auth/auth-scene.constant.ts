import type { SceneStep } from "../living-range/steps";

export const authSceneSteps = {
  "approve-email-done": "auth",
  "approve-email-failed": "error",
  "approve-email-request": "auth",
  "forgot-email": "auth",
  "forgot-sent": "inbox",
  "login-choice": "login",
  "login-email": "login",
  "login-link-sent": "inbox",
  "login-password": "login",
  "reset-done": "auth",
  "reset-form": "auth",
  "reset-invalid": "error",
  "signup-choice": "login",
  "signup-email": "login",
  "signup-profile": "signupProfile",
  "signup-review": "signupTerms",
  "signup-success": "inbox",
} as const satisfies Readonly<Record<string, SceneStep>>;

export type AuthStepKey = keyof typeof authSceneSteps;
