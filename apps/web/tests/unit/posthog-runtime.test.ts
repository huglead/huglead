import fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnalyticsLanding, AnalyticsRuntime } from "../../src/lib/analytics";
import {
  CONSENT_COOKIE_NAME,
  CONSENT_REGION_COOKIE_NAME,
  type ConsentChoices,
  type ConsentUpdateListener,
  NECESSARY_ONLY_CONSENT,
  serializeConsentCookieValue,
} from "../../src/lib/consent";
import { storageKeys } from "../../src/lib/storage-keys";

type BeforeSend = (result: { event: string } | null) => { event: string } | null;

interface PosthogInitConfig {
  before_send: BeforeSend[];
  consent_persistence_name: string;
  loaded: () => void;
}

interface CaptureCall {
  event: string;
  options: unknown;
  properties: Record<string, unknown>;
}

interface IdentifyCall {
  consentEntry: string | null;
  id: string;
  landingUrl: string | undefined;
  properties: Record<string, string>;
}

const fake = vi.hoisted(() => ({
  captures: [] as CaptureCall[],
  config: null as PosthogInitConfig | null,
  consentListeners: [] as ConsentUpdateListener[],
  distinctId: "anon-1",
  identifyCalls: [] as IdentifyCall[],
  optedIn: false,
  recording: false,
  resets: 0,
  sessionId: "session-1",
  sessionProperties: {} as Record<string, string>,
  userState: "anonymous",
}));

vi.mock("posthog-js", () => ({
  default: {
    capture: (event: string, properties: Record<string, unknown>, options: unknown) => {
      syncCookielessIdentity();
      fake.captures.push({ event, options, properties });
    },
    clear_opt_in_out_capturing: () => {
      fake.optedIn = false;
      storages.local.removeItem(loadedConfig().consent_persistence_name);
    },
    get_distinct_id: () => fake.distinctId,
    get_property: (name: string) => (name === "$user_state" ? fake.userState : undefined),
    get_session_id: () => fake.sessionId,
    getSessionProperty: (name: string) => fake.sessionProperties[name],
    identify: (id: string, properties: Record<string, string>) => {
      fake.identifyCalls.push({
        consentEntry: posthogConsentEntry(),
        id,
        landingUrl: fake.sessionProperties["landing_url"],
        properties,
      });

      if (!syncCookielessIdentity()) {
        fake.distinctId = id;
        fake.userState = "identified";
      }
    },
    init: (_key: string, config: PosthogInitConfig) => {
      fake.config = config;
    },
    opt_in_capturing: () => {
      fake.optedIn = true;
      storages.local.setItem(loadedConfig().consent_persistence_name, "1");
    },
    opt_out_capturing: () => {
      fake.optedIn = false;
      storages.local.setItem(loadedConfig().consent_persistence_name, "0");
      syncCookielessIdentity();
    },
    register_for_session: (properties: Record<string, string>) => {
      Object.assign(fake.sessionProperties, properties);
    },
    reset: () => {
      fake.resets += 1;
      fake.distinctId = `anon-${String(fake.resets + 1)}`;
      fake.sessionId = `session-${String(fake.resets + 1)}`;
      fake.sessionProperties = {};
      fake.userState = "anonymous";
      storages.local.removeItem(loadedConfig().consent_persistence_name);
    },
    startSessionRecording: () => {
      fake.recording = true;
    },
    stopSessionRecording: () => {
      fake.recording = false;
    },
  },
}));

vi.mock("../../src/lib/consent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/consent")>()),
  subscribeConsentUpdates: (listener: ConsentUpdateListener) => {
    fake.consentListeners.push(listener);
    return () => undefined;
  },
}));

const { startPosthogRuntime } = await import("../../src/lib/posthog-runtime");

const KEY = "phc_test";
const USER = { email: "ada@example.com", id: "user-1", name: "Ada" };
const OTHER_USER = { email: "bob@example.com", id: "user-2", name: "Bob" };
const LANDING = { referrer: "", url: "https://huglead.com/pricing?utm_source=x" };

class MemoryStorage {
  public getItem(name: string): string | null {
    const value: unknown = Reflect.get(this, name);
    return typeof value === "string" ? value : null;
  }

  public removeItem(name: string): void {
    Reflect.deleteProperty(this, name);
  }

  public setItem(name: string, value: string): void {
    Reflect.set(this, name, value);
  }
}

interface Storages {
  local: MemoryStorage;
  session: MemoryStorage;
}

function stubBrowser(pathname: string, storages: Storages | "blocked"): void {
  const blocked = (): never => {
    throw new Error("SecurityError");
  };

  vi.stubGlobal("document", Object.assign(new EventTarget(), { cookie: "" }));
  vi.stubGlobal(
    "window",
    storages === "blocked"
      ? {
          get localStorage(): never {
            return blocked();
          },
          location: { pathname },
          get sessionStorage(): never {
            return blocked();
          },
        }
      : { localStorage: storages.local, location: { pathname }, sessionStorage: storages.session },
  );
}

function setPath(pathname: string): void {
  vi.stubGlobal("window", { ...window, location: { pathname } });
}

interface ConsentCookies {
  analytics: boolean | null;
  region: "opt-in" | "opt-out" | null;
}

function setConsentCookies({ analytics, region }: ConsentCookies): void {
  const cookies: string[] = [];

  if (analytics !== null) {
    const value = serializeConsentCookieValue({ ...NECESSARY_ONLY_CONSENT, analytics });
    cookies.push(`${CONSENT_COOKIE_NAME}=${value}`);
  }

  if (region !== null) {
    cookies.push(`${CONSENT_REGION_COOKIE_NAME}=${region}`);
  }

  document.cookie = cookies.join("; ");
}

function allowAnalytics(): void {
  setConsentCookies({ analytics: true, region: null });
}

function withdrawAnalyticsInAnotherTab(): void {
  setConsentCookies({ analytics: false, region: null });
}

function returnToTab(): void {
  document.dispatchEvent(new Event("visibilitychange"));
}

function emitConsent(analytics: boolean): void {
  const choices: ConsentChoices = { ...NECESSARY_ONLY_CONSENT, analytics };

  setConsentCookies({ analytics, region: null });

  for (const listener of fake.consentListeners) {
    listener(choices);
  }
}

function loadedConfig(): PosthogInitConfig {
  if (fake.config === null) {
    throw new Error("posthog.init was not called");
  }

  return fake.config;
}

function posthogConsentEntry(): string | null {
  return storages.local.getItem(loadedConfig().consent_persistence_name);
}

function syncCookielessIdentity(): boolean {
  const cookieless = posthogConsentEntry() !== "1";

  if (cookieless) {
    fake.distinctId = "$posthog_cookieless";
    fake.sessionId = "";
    fake.userState = "anonymous";
  }

  return cookieless;
}

function start(landing: AnalyticsLanding | null = null) {
  const identified: boolean[] = [];
  const runtime = startPosthogRuntime({
    key: KEY,
    landing,
    onIdentifiedChange: (value) => identified.push(value),
  });

  loadedConfig().loaded();

  return { identified, runtime };
}

let storages: Storages;

function openPage(): void {
  Object.assign(fake, {
    captures: [],
    config: null,
    consentListeners: [],
    distinctId: "anon-1",
    identifyCalls: [],
    optedIn: false,
    recording: false,
    resets: 0,
    sessionId: "session-1",
    sessionProperties: {},
    userState: "anonymous",
  });
  storages = { local: new MemoryStorage(), session: new MemoryStorage() };
  stubBrowser("/pricing", storages);
}

beforeEach(openPage);

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("startPosthogRuntime consent", () => {
  it("persists granted consent and records replay on a funnel page", () => {
    allowAnalytics();

    const { identified } = start();

    expect(storages.local.getItem(storageKeys.posthogConsent)).toBe("1");
    expect(fake.recording).toBe(true);
    expect(identified).toEqual([false]);
  });

  it("clears stored consent and never records without consent", () => {
    storages.local.setItem(storageKeys.posthogConsent, "1");

    start();

    expect(storages.local.getItem(storageKeys.posthogConsent)).toBeNull();
    expect(fake.recording).toBe(false);
  });

  it("starts with blocked storage without throwing", () => {
    stubBrowser("/pricing", "blocked");
    allowAnalytics();

    expect(() => start()).not.toThrow();

    emitConsent(false);

    expect(fake.optedIn).toBe(false);
  });

  it("opts in and identifies the held user when consent is granted later", () => {
    const { identified, runtime } = start({
      referrer: "",
      url: "https://huglead.com/?utm_source=x&utm_medium=&gclid=g1",
    });

    runtime.identify(USER);

    expect(fake.identifyCalls).toEqual([]);

    emitConsent(true);

    expect(fake.optedIn).toBe(true);
    expect(fake.sessionProperties).toEqual({
      gclid: "g1",
      landing_url: "https://huglead.com/?utm_source=x&utm_medium=&gclid=g1",
      utm_source: "x",
    });
    expect(fake.identifyCalls).toEqual([
      {
        consentEntry: "1",
        id: USER.id,
        landingUrl: "https://huglead.com/?utm_source=x&utm_medium=&gclid=g1",
        properties: { email: USER.email, name: USER.name },
      },
    ]);
    expect(fake.recording).toBe(true);
    expect(identified.at(-1)).toBe(true);
  });

  it("keeps the first landing of the session", () => {
    fake.sessionProperties = { landing_url: "https://huglead.com/first" };
    allowAnalytics();

    start({ referrer: "", url: "https://huglead.com/second?utm_source=y" });

    expect(fake.sessionProperties).toEqual({ landing_url: "https://huglead.com/first" });
  });

  it("ignores a consent update that changes nothing", () => {
    allowAnalytics();
    const { identified } = start();

    emitConsent(true);

    expect(identified).toEqual([false]);
  });

  it("opts out and removes only PostHog storage when consent is withdrawn", () => {
    allowAnalytics();
    storages.local.setItem(`ph_${KEY}_posthog`, "state");
    storages.local.setItem("unrelated", "keep");
    storages.session.setItem(`ph_${KEY}_window_id`, "w");
    const { identified, runtime } = start();
    runtime.identify(USER);

    emitConsent(false);

    expect(fake.optedIn).toBe(false);
    expect(fake.recording).toBe(false);
    expect(storages.local.getItem(`ph_${KEY}_posthog`)).toBeNull();
    expect(storages.local.getItem(storageKeys.posthogConsent)).toBeNull();
    expect(storages.local.getItem("unrelated")).toBe("keep");
    expect(storages.session.getItem(`ph_${KEY}_window_id`)).toBeNull();
    expect(identified.at(-1)).toBe(false);
  });

  it("grants consent with no held user without identifying", () => {
    start();

    emitConsent(true);

    expect(fake.identifyCalls).toEqual([]);
  });
});

describe("startPosthogRuntime consent withdrawn in another tab", () => {
  it("sends no user once a refusal is stored, and holds them until analytics is allowed", () => {
    allowAnalytics();
    const { identified, runtime } = start();
    withdrawAnalyticsInAnotherTab();

    runtime.identify(USER);

    expect(fake.identifyCalls).toEqual([]);
    expect(storages.local.getItem(storageKeys.posthogConsent)).toBeNull();
    expect(fake.recording).toBe(false);
    expect(runtime.sessionId()).toBeUndefined();

    emitConsent(true);

    expect(fake.distinctId).toBe(USER.id);
    expect(identified.at(-1)).toBe(true);
  });

  it("stops tracking when the visitor comes back to the tab", () => {
    allowAnalytics();
    storages.local.setItem(`ph_${KEY}_posthog`, "state");
    const { identified, runtime } = start();
    runtime.identify(USER);
    withdrawAnalyticsInAnotherTab();

    returnToTab();

    expect(fake.recording).toBe(false);
    expect(fake.distinctId).not.toBe(USER.id);
    expect(runtime.sessionId()).toBeUndefined();
    expect(storages.local.getItem(storageKeys.posthogConsent)).toBeNull();
    expect(storages.local.getItem(`ph_${KEY}_posthog`)).toBeNull();
    expect(identified.at(-1)).toBe(false);

    emitConsent(true);

    expect(fake.distinctId).toBe(USER.id);
  });

  it("withdraws nothing when the cookie of an opt-out region expires", () => {
    setConsentCookies({ analytics: null, region: "opt-out" });
    const { runtime } = start();
    setConsentCookies({ analytics: null, region: null });

    returnToTab();
    runtime.identify(USER);

    expect(fake.recording).toBe(true);
    expect(fake.distinctId).toBe(USER.id);
    expect(runtime.sessionId()).toBe("session-1");
  });
});

describe("startPosthogRuntime replay and funnel filter", () => {
  it("stops replay off the funnel and drops off-funnel events", () => {
    allowAnalytics();
    const { runtime } = start();
    const [beforeSend] = loadedConfig().before_send;
    const event = { event: "$pageview" };

    expect(beforeSend?.(event)).toBe(event);

    setPath("/huglead/settings");
    runtime.syncRoute();

    expect(fake.recording).toBe(false);
    expect(beforeSend?.(event)).toBeNull();
  });
});

describe("startPosthogRuntime identity", () => {
  it("resets the old identity but not consent before identifying a different user", () => {
    allowAnalytics();
    const { runtime } = start();

    runtime.identify(USER);
    runtime.identify(USER);

    expect(fake.resets).toBe(0);

    runtime.identify(OTHER_USER);

    expect(fake.resets).toBe(1);
    expect(fake.identifyCalls.at(-1)).toEqual({
      consentEntry: "1",
      id: OTHER_USER.id,
      properties: { email: OTHER_USER.email, name: OTHER_USER.name },
    });
    expect(fake.distinctId).toBe(OTHER_USER.id);
  });

  it.each<[string, ConsentCookies]>([
    ["a stored choice", { analytics: true, region: null }],
    ["an opt-out region", { analytics: null, region: "opt-out" }],
  ])("forgets the user on a reset but keeps the consent of %s", (_source, cookies) => {
    setConsentCookies(cookies);
    const { identified, runtime } = start();
    runtime.identify(USER);

    runtime.reset();

    expect(storages.local.getItem(storageKeys.posthogConsent)).toBe("1");
    expect(fake.distinctId).toBe("anon-2");
    expect(identified.at(-1)).toBe(false);

    runtime.capture(
      "signup_completed",
      { invited: false, method: "email" },
      { currentUrl: null, timestamp: new Date("2026-12-30T00:00:00Z") },
    );

    expect(runtime.sessionId()).toBe("session-2");
  });

  it("ends a reset as a withdrawal when the cookies no longer allow analytics", () => {
    allowAnalytics();
    storages.local.setItem(`ph_${KEY}_posthog`, "state");
    const { identified, runtime } = start();
    runtime.identify(USER);
    withdrawAnalyticsInAnotherTab();

    runtime.reset();

    expect(storages.local.getItem(storageKeys.posthogConsent)).toBeNull();
    expect(storages.local.getItem(`ph_${KEY}_posthog`)).toBeNull();
    expect(fake.distinctId).not.toBe(USER.id);
    expect(fake.recording).toBe(false);
    expect(runtime.sessionId()).toBeUndefined();
    expect(identified.at(-1)).toBe(false);
  });

  it("registers the landing again for the session after a reset", () => {
    allowAnalytics();
    const { runtime } = start(LANDING);
    runtime.identify(USER);

    runtime.reset();

    expect(runtime.sessionId()).toBe("session-2");
    expect(fake.sessionProperties).toEqual({ landing_url: LANDING.url, utm_source: "x" });
  });

  it("registers the landing again before identifying a different user", () => {
    allowAnalytics();
    const { runtime } = start(LANDING);
    runtime.identify(USER);

    runtime.identify(OTHER_USER);

    expect(fake.resets).toBe(1);
    expect(fake.identifyCalls.at(-1)).toMatchObject({ id: OTHER_USER.id, landingUrl: LANDING.url });
    expect(fake.sessionProperties).toEqual({ landing_url: LANDING.url, utm_source: "x" });
  });

  it.each<[string, ConsentCookies]>([
    ["hold a refusal", { analytics: false, region: null }],
    ["have expired", { analytics: null, region: null }],
  ])("holds a different user back while the cookies %s", (_state, cookies) => {
    allowAnalytics();
    const { identified, runtime } = start();
    runtime.identify(USER);
    setConsentCookies(cookies);

    runtime.identify(OTHER_USER);

    expect(fake.identifyCalls.map(({ id }) => id)).toEqual([USER.id]);
    expect(storages.local.getItem(storageKeys.posthogConsent)).toBeNull();
    expect(runtime.sessionId()).toBeUndefined();
    expect(identified.at(-1)).toBe(false);

    emitConsent(true);

    expect(fake.distinctId).toBe(OTHER_USER.id);
    expect(identified.at(-1)).toBe(true);
  });

  it("holds PostHog's consent after any reset exactly when the cookies allow analytics", () => {
    const resets: Array<(runtime: AnalyticsRuntime) => void> = [
      (runtime) => runtime.reset(),
      (runtime) => runtime.syncSessionUser(null),
      (runtime) => runtime.syncSessionUser(OTHER_USER.id),
      (runtime) => runtime.identify(OTHER_USER),
    ];

    fc.assert(
      fc.property(
        fc.constantFrom(...resets),
        fc.record({
          analytics: fc.constantFrom(true, false, null),
          region: fc.constantFrom("opt-in" as const, "opt-out" as const, null),
        }),
        (reset, cookies) => {
          openPage();
          allowAnalytics();
          const { runtime } = start();
          runtime.identify(USER);
          setConsentCookies(cookies);

          reset(runtime);

          const allowed = cookies.analytics ?? cookies.region === "opt-out";
          expect(storages.local.getItem(storageKeys.posthogConsent)).toBe(allowed ? "1" : null);
        },
      ),
    );
  });

  it("resets with blocked storage without throwing", () => {
    stubBrowser("/pricing", "blocked");
    allowAnalytics();
    const { runtime } = start();

    expect(() => runtime.reset()).not.toThrow();

    withdrawAnalyticsInAnotherTab();

    expect(() => runtime.reset()).not.toThrow();
    expect(runtime.sessionId()).toBeUndefined();
  });

  it("does nothing on reset without consent", () => {
    const { identified, runtime } = start();

    runtime.reset();

    expect(fake.resets).toBe(0);
    expect(identified).toEqual([false]);
  });

  it("resets when the session user changes away from the identified user", () => {
    allowAnalytics();
    const { runtime } = start();
    runtime.identify(USER);

    runtime.syncSessionUser(USER.id);

    expect(fake.resets).toBe(0);

    runtime.syncSessionUser(null);

    expect(fake.resets).toBe(1);
  });

  it("forgets a held user whose session ended before consent", () => {
    const { runtime } = start();
    runtime.identify(USER);

    runtime.syncSessionUser(USER.id);
    runtime.syncSessionUser(OTHER_USER.id);
    emitConsent(true);

    expect(fake.identifyCalls).toEqual([]);
  });

  it("leaves an anonymous visitor alone on a session sync", () => {
    allowAnalytics();
    const { runtime } = start();

    runtime.syncSessionUser(null);

    expect(fake.resets).toBe(0);
  });
});

describe("startPosthogRuntime capture", () => {
  it("captures with the current url when known and without it otherwise", () => {
    allowAnalytics();
    const { runtime } = start();
    const timestamp = new Date("2026-12-13T00:00:00Z");

    runtime.capture(
      "signup_completed",
      { invited: false, method: "email" },
      {
        currentUrl: "https://huglead.com/signup",
        timestamp,
      },
    );
    runtime.capture(
      "signup_completed",
      { invited: false, method: "email" },
      { currentUrl: null, timestamp },
    );

    expect(fake.captures).toEqual([
      {
        event: "signup_completed",
        options: { timestamp },
        properties: {
          $current_url: "https://huglead.com/signup",
          invited: false,
          method: "email",
        },
      },
      {
        event: "signup_completed",
        options: { timestamp },
        properties: { invited: false, method: "email" },
      },
    ]);
  });
});

describe("startPosthogRuntime session id", () => {
  it("is the PostHog session only while the visitor consents", () => {
    const { runtime } = start();

    expect(runtime.sessionId()).toBeUndefined();

    emitConsent(true);

    expect(runtime.sessionId()).toBe("session-1");
  });

  it("is absent while PostHog has no session yet", () => {
    allowAnalytics();
    fake.sessionId = "";

    const { runtime } = start();

    expect(runtime.sessionId()).toBeUndefined();
  });
});
