const TO_AUTH_TYPE = "to-auth";

export const TO_AUTH = [TO_AUTH_TYPE];
export const TO_AUTH_FROM_HERO_FIELD = [TO_AUTH_TYPE, "from-hero-field"];

export const sharedOnTheWayToAuth = { [TO_AUTH_TYPE]: "auto", default: "none" } as const;
