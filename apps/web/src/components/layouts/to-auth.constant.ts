const TO_AUTH_TYPE = "to-auth";

export const TO_AUTH = [TO_AUTH_TYPE];
export const TO_AUTH_FROM_HERO_BUTTON = [TO_AUTH_TYPE, "from-hero-button"];

export const sharedOnTheWayToAuth = { [TO_AUTH_TYPE]: "auto", default: "none" } as const;
