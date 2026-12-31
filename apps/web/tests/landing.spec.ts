import {
  DOCS_URL,
  emails,
  GITHUB_REPOSITORY_URL,
  launchStage,
  limits,
  MCP_URL,
  routes,
} from "@huglead/shared/constants";
import type { JSHandle, Locator, Page } from "@playwright/test";
import { expect, test } from "./fixtures";
import { webOrigin } from "./ports";
import {
  expectMcpPage,
  expectPublicConnectPage,
  openConnectFromSiteHeader,
  sidebarMcpLink,
} from "./support/connect-page";
import { stubDemoFilm } from "./support/demo-film";
import { expectHydrated } from "./support/react-hydration";
import { openTab, tab, tabPanel } from "./support/tabs";

const HOME_LINK = /^Huglead(?:, beta)? home$/u;
const SIGNED_OUT = { cookies: [], origins: [] };
const LAST_CHAPTER_START = 11.1;
const PRICE_REGION = "One plan, no limit on leads";
const IS_BETA = launchStage === "beta";
const NEEDS_PAYMENTS = "Huglead takes no payments during the beta";
const NEEDS_BETA = "Only the beta has no price";
const SIGNUP_TITLE = "Create your Huglead account";
const LOGIN_TITLE = "Log in to your Huglead account";
const WEBSITE = "acme.example";
const SIGNUP_WITH_WEBSITE = `${routes.signup}?website=${WEBSITE}`;

interface Move {
  animates: boolean;
  title: string | undefined;
}

function heroConnectButton(page: Page): Locator {
  return page.getByRole("button", { name: "Connect Huglead" }).first();
}

function websiteField(page: Page): Locator {
  return page.getByRole("textbox", { name: "Your website" });
}

function filmPicture(page: Page): Locator {
  return page.getByRole("img", { name: /an 18-second film/ });
}

function filmsRequested(page: Page): Set<string> {
  const films = new Set<string>();
  page.on("request", (request) => {
    const name = /\/(demo-[a-z]+)\.[^/]+\.mp4$/u.exec(request.url())?.[1];

    if (name !== undefined) {
      films.add(name);
    }
  });

  return films;
}

async function expectDocsLink(scope: Locator): Promise<void> {
  const docs = scope.getByRole("link", { name: "Docs", exact: true });

  await expect(docs).toBeVisible();
  await expect(docs).toHaveAttribute("href", DOCS_URL);
  await expect(docs).toHaveAttribute("target", "_blank");
  await expect(docs).toHaveAttribute("rel", "noopener");
}

async function expectFilmPaused(page: Page, paused: boolean): Promise<void> {
  const film = page.getByRole("main").locator("video");

  await expect
    .poll(() => film.evaluate((video) => video instanceof HTMLVideoElement && video.paused))
    .toBe(paused);
}

async function watchMoves(page: Page): Promise<JSHandle<Move[]>> {
  return page.evaluateHandle(() => {
    const moves: Move[] = [];
    const start = document.startViewTransition.bind(document);

    document.startViewTransition = (options) => {
      const move = start(options);

      void move.ready.then(() => {
        const animates = document
          .getAnimations()
          .some(
            ({ effect }) =>
              effect instanceof KeyframeEffect &&
              effect.pseudoElement?.startsWith("::view-transition") === true &&
              Number(effect.getTiming().duration) > 0,
          );
        moves.push({ animates, title: document.querySelector("h1")?.textContent });
      });

      return move;
    };

    return moves;
  });
}

async function holdRequests(page: Page, urls: Parameters<Page["route"]>[0]): Promise<() => void> {
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route(urls, async (route) => {
    await promise;
    await route.continue();
  });

  return resolve;
}

async function holdCardCode(
  page: Page,
  title: string,
): Promise<{ release: () => void; requested: Promise<void> }> {
  const held = Promise.withResolvers<void>();
  const requested = Promise.withResolvers<void>();
  await page.route("**/_next/static/chunks/*.js", async (route) => {
    const response = await route.fetch();
    const code = await response.text();

    if (code.includes(title)) {
      requested.resolve();
      await held.promise;
    }

    await route.fulfill({ response });
  });

  return { release: held.resolve, requested: requested.promise };
}

test.beforeEach(async ({ page }) => {
  await stubDemoFilm(page);
});

test.describe("landing page", () => {
  test.use({ storageState: SIGNED_OUT });

  test("leads from every section with a button to sign up", async ({ page }) => {
    await page.goto(routes.home);

    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();

    const main = page.getByRole("main");
    for (const [region, button] of [
      ["Start with your website, see who to write to", "Find my leads"],
      IS_BETA
        ? [
            `Free while we're in beta, ${limits.MAX_BETA_LEADS_PER_ACCOUNT} people checked for you`,
            "Find my leads",
          ]
        : [PRICE_REGION, "Get started"],
      ["See who is asking for what you sell", "Find my leads"],
    ] as const) {
      const section = main.getByRole("region", { name: region });
      await expect(section.getByRole("link", { name: button })).toHaveAttribute(
        "href",
        routes.signup,
      );
    }
  });

  for (const { film, width } of [
    { film: "demo-desktop", width: 1280 },
    { film: "demo-phone", width: 390 },
  ]) {
    test(`plays only the ${film} film on a ${width}px screen, until the visitor pauses it`, async ({
      page,
    }) => {
      const films = filmsRequested(page);
      await page.setViewportSize({ width, height: 900 });
      await page.goto(routes.home);
      await filmPicture(page).scrollIntoViewIfNeeded();

      const pause = page.getByRole("button", { name: "Pause the film" });
      await expect(pause).toBeVisible();
      await expectFilmPaused(page, false);

      await pause.click();
      await expect(page.getByRole("button", { name: "Play the film" })).toBeVisible();
      await expectFilmPaused(page, true);
      expect([...films]).toEqual([film]);
    });
  }

  test("keeps the film still for a visitor who prefers less motion, until they play it", async ({
    page,
  }) => {
    const films = filmsRequested(page);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(routes.home);

    const play = page.getByRole("button", { name: "Play the film" });
    await expect(play).toBeVisible();
    expect([...films]).toEqual([]);

    await play.click();
    await expect(page.getByRole("button", { name: "Pause the film" })).toBeVisible();
    await expectFilmPaused(page, false);
  });

  test(
    "a chapter plays the film from its scene, also for a visitor who prefers less motion",
    { tag: "@browsers" },
    async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(routes.home);

      const chapters = page.getByRole("list", { name: "Chapters of the film" });
      const chapter = chapters.getByRole("button", { name: "Send the message" });
      await expectHydrated(chapter, "the chapters");
      await expect(chapters.locator("[aria-current=true]")).toHaveCount(0);

      await chapter.click();
      await expect(chapters.locator("[aria-current=true]")).toHaveText("Send the message");
      await expectFilmPaused(page, false);
      await expect
        .poll(() =>
          page
            .getByRole("main")
            .locator("video")
            .evaluate((film) => film instanceof HTMLVideoElement && film.currentTime),
        )
        .toBeGreaterThan(LAST_CHAPTER_START);
    },
  );

  test("keeps the picture and offers the film again when it does not load", async ({ page }) => {
    await page.route("**/demo-*.mp4", (route) => route.abort());
    await page.goto(routes.home);

    await expect(page.getByRole("button", { name: "Play the film" })).toBeVisible();
    await expect(filmPicture(page)).toBeVisible();
    await expect(page.getByRole("main").locator("video")).toHaveCount(0);
  });

  test("keeps the homepage with the price at an address search engines leave out", async ({
    page,
  }) => {
    await page.goto(routes.homeOld);

    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      "noindex, nofollow",
    );
    const price = page.getByRole("region", { name: PRICE_REGION });
    await expect(price.getByRole("link", { name: "Get started" })).toHaveAttribute(
      "href",
      routes.signup,
    );

    await price.getByRole("link", { name: /refund/i }).click();
    await expect(page).toHaveURL(IS_BETA ? routes.terms : routes.refunds);
  });

  test("leads old links to the pricing and refund pages elsewhere", async ({ page }) => {
    test.skip(!IS_BETA, NEEDS_BETA);

    await page.goto(routes.pricing);
    await expect(page).toHaveURL(routes.home);

    await page.goto(routes.refunds);
    await expect(page).toHaveURL(routes.terms);
  });

  test("names the outreach section as something that comes soon", async ({ page }) => {
    await page.goto(routes.home);

    await expect(
      page.getByRole("region", { name: "Soon: Your agent reaches out on your behalf" }),
    ).toBeVisible();
  });

  test(
    "a tapped question joins the chat with its answer and leaves the row below",
    { tag: "@browsers" },
    async ({ page }) => {
      await page.goto(routes.home);

      const faq = page.getByRole("region", { name: "Questions to ask before you sign up" });
      const chat = faq.getByRole("list").first();
      const assistants = faq.getByRole("button", { name: "Which assistants can I use?" });
      const cost = faq.getByRole("button", { name: "What does it cost?" });
      await expect(chat.getByRole("heading")).toHaveCount(3);
      await expectHydrated(assistants, "the first question to ask");

      await assistants.click();
      await expect(chat.getByRole("heading")).toHaveCount(4);
      await expect(chat.getByRole("heading").last()).toHaveText("Which assistants can I use?");
      await expect(chat.getByText("Claude, ChatGPT, the Gemini app")).toBeVisible();
      await expect(assistants).toHaveCount(0);
      await expect(cost).toBeFocused();

      await page.keyboard.press("Enter");
      await expect(chat.getByRole("heading").last()).toHaveText("What does it cost?");
      await expect(
        faq.getByRole("button", {
          name: IS_BETA
            ? `What happens after ${limits.MAX_BETA_LEADS_PER_ACCOUNT} people are checked?`
            : "Is Huglead open source?",
        }),
      ).toBeFocused();
    },
  );

  test("gives every element its own id, so each logo finds its own mask", async ({ page }) => {
    await page.goto(routes.home);
    await expect(heroConnectButton(page)).toBeVisible();

    const repeated = await page.locator("[id]").evaluateAll((elements) => {
      const ids = elements.map(({ id }) => id);

      return ids.filter((id, index) => ids.indexOf(id) !== index);
    });
    expect(repeated).toEqual([]);
  });

  for (const width of [430, 600]) {
    test(`the closing photo reaches both edges of a ${width}px screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(routes.home);

      const closing = page.getByRole("region", { name: "See who is asking for what you sell" });
      const { left, right } = await closing
        .getByRole("img")
        .first()
        .evaluate((photo) => {
          const box = photo.getBoundingClientRect();

          return { left: box.left, right: box.right };
        });
      expect(left).toBeLessThanOrEqual(0);
      expect(right).toBeGreaterThanOrEqual(width);
    });
  }

  test("links the header to the product pages, GitHub and the auth pages", async ({ page }) => {
    await page.goto(routes.home);

    const header = page.getByRole("navigation", { name: "Primary" });
    await expect(header.getByRole("link", { name: HOME_LINK })).toHaveAttribute(
      "href",
      routes.home,
    );
    await expect(header.getByRole("link", { name: "Connect" })).toHaveAttribute(
      "href",
      routes.connect,
    );
    await expectDocsLink(header);
    await expect(header.getByRole("link", { name: "Changelog" })).toHaveAttribute(
      "href",
      routes.changelog,
    );
    await expect(header.getByRole("link", { name: "Star Huglead on GitHub" })).toHaveAttribute(
      "href",
      GITHUB_REPOSITORY_URL,
    );
    await expect(header.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      routes.login,
    );
    await expect(header.getByRole("link", { name: "Get started" })).toHaveAttribute(
      "href",
      routes.signup,
    );
  });

  test("the header keeps only the home and auth links once the page scrolls", async ({ page }) => {
    await page.goto(routes.home);

    const header = page.getByRole("navigation", { name: "Primary" });
    const connect = header.getByRole("link", { name: "Connect" });
    const stars = header.getByRole("link", { name: "Star Huglead on GitHub" });
    await expect(connect).toBeVisible();
    await expectHydrated(connect, "the header");
    await connect.focus();

    await test.step("scroll down", async () => {
      await page.mouse.wheel(0, 600);
      await expect(connect).toHaveCount(0);
      await expect(stars).toHaveCount(0);
      await expect(header.getByRole("link", { name: HOME_LINK })).toBeFocused();
      await expect(header.getByRole("link", { name: "Sign in" })).toBeVisible();
      await expect(header.getByRole("link", { name: "Get started" })).toBeVisible();
    });

    await test.step("scroll back to the top", async () => {
      await page.mouse.wheel(0, -600);
      await expect(connect).toBeVisible();
      await expect(stars).toBeVisible();
    });
  });

  test("on a phone the header stands still, with its button in view, until the page scrolls", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(routes.home);

    const header = page.getByRole("navigation", { name: "Primary" });
    const home = header.getByRole("link", { name: HOME_LINK });
    const getStarted = header.getByRole("link", { name: "Get started" });
    await expect(getStarted).toBeVisible();
    await expectHydrated(home, "the header");
    const slides = await home.evaluateHandle((link) => {
      const started: string[] = [];
      link.addEventListener("transitionrun", (event) => {
        const isOnLink = event.target === link;

        if (isOnLink && event instanceof TransitionEvent && event.pseudoElement === "") {
          started.push(event.propertyName);
        }
      });

      return started;
    });

    await test.step("change only the width, as a phone does at first paint", async () => {
      await page.setViewportSize({ width: 430, height: 844 });
      await page.waitForFunction(() => window.innerWidth === 430);
      expect(await home.evaluate((link) => link.getAnimations().length)).toBe(0);
      expect(await slides.jsonValue()).toEqual([]);
    });

    await test.step("scroll down", async () => {
      await page.mouse.wheel(0, 600);
      await expect.poll(() => slides.jsonValue()).toEqual(["translate"]);
      await expect(getStarted).toBeVisible();
    });
  });

  test(
    "a phone gets the header links in a menu that Escape, a tap outside or a choice closes",
    { tag: "@browsers" },
    async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(routes.home);

      const header = page.getByRole("navigation", { name: "Primary" });
      const menuButton = header.getByRole("button", { name: "Menu" });
      const changelog = header.getByRole("link", { name: "Changelog" });
      await expect(changelog).toHaveCount(0);

      await expectHydrated(menuButton, "the menu button");
      await menuButton.click();
      await expect(changelog).toBeVisible();
      await expect(header.getByRole("link", { name: "Connect" })).toBeVisible();
      await expectDocsLink(header);
      await expect(header.getByRole("link", { name: "Sign in" })).toBeVisible();
      await expect(header.getByRole("link", { name: "Get started" })).toHaveCount(1);

      await page.keyboard.press("Escape");
      await expect(changelog).toHaveCount(0);
      await expect(menuButton).toBeFocused();

      await menuButton.click();
      await page.getByRole("main").click({ position: { x: 195, y: 700 } });
      await expect(changelog).toHaveCount(0);
      await expect(menuButton).toBeFocused();

      await menuButton.click();
      await changelog.click();
      await expect(page).toHaveURL(routes.changelog);
    },
  );

  test(
    "the connect menu answers the keyboard and leads to an assistant's steps",
    { tag: "@browsers" },
    async ({ page }) => {
      await page.goto(routes.home);

      const button = heroConnectButton(page);
      const menu = page.getByRole("menu", { name: "Connect Huglead" });
      const row = (name: string) => menu.getByRole("menuitem", { name });

      await test.step("open it with the down arrow and close it with Escape", async () => {
        await button.press("ArrowDown");
        await expect(row("Claude")).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(menu).toHaveCount(0);
        await expect(button).toBeFocused();
      });

      await test.step("move through the rows", async () => {
        await page.keyboard.press("Enter");
        await expect(row("Claude")).toBeFocused();
        await page.keyboard.press("ArrowUp");
        await expect(row("Copy prompt for another agent")).toBeFocused();
        await page.keyboard.press("Home");
        await page.keyboard.press("ArrowDown");
        await expect(row("ChatGPT")).toBeFocused();
      });

      await test.step("choose ChatGPT", async () => {
        await page.keyboard.press("Enter");
        await expect(page).toHaveURL(`${routes.connect}#chatgpt`);
        await expect(tabPanel(page, "ChatGPT")).toBeVisible();
      });
    },
  );

  test("the connect menu copies a prompt for an agent that is not on the list", async ({
    context,
    page,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(routes.home);

    await heroConnectButton(page).click();
    await page.getByRole("menuitem", { name: "Copy prompt for another agent" }).click();

    await expect(page.getByRole("menuitem", { name: "Copied" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "Copied" })).toHaveCount(1);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
      `Add this remote MCP server to yourself, named huglead: ${MCP_URL}\n`,
    );
  });

  test("shows the prompt when the browser refuses the clipboard", async ({ context, page }) => {
    await context.grantPermissions([]);
    await page.goto(routes.home);

    await heroConnectButton(page).click();
    await page.getByRole("menuitem", { name: "Copy prompt for another agent" }).click();

    await expect(page.getByRole("status").filter({ hasText: "copy it by hand" })).toHaveCount(1);
    await expect
      .poll(() => page.evaluate(() => window.getSelection()?.toString()))
      .toContain(MCP_URL);
  });

  test("links the footer to the product and legal pages, GitHub and the mail addresses", async ({
    page,
  }) => {
    await page.goto(routes.home);

    const footer = page.getByRole("navigation", { name: "Footer" });
    await expect(footer.getByRole("link", { name: "Privacy" })).toHaveAttribute(
      "href",
      routes.privacy,
    );
    await expect(footer.getByRole("link", { name: "Terms" })).toHaveAttribute("href", routes.terms);
    await expect(footer.getByRole("link", { name: "Connect" })).toHaveAttribute(
      "href",
      routes.connect,
    );
    await expectDocsLink(footer);
    await expect(footer.getByRole("link", { name: "Changelog" })).toHaveAttribute(
      "href",
      routes.changelog,
    );
    await expect(footer.getByRole("link", { name: "GitHub" })).toHaveAttribute(
      "href",
      GITHUB_REPOSITORY_URL,
    );
    for (const email of [emails.hello, emails.support]) {
      await expect(footer.getByRole("link", { name: email })).toHaveAttribute(
        "href",
        `mailto:${email}`,
      );
    }
    await expect(footer.getByRole("button", { name: "Cookie settings" })).toBeVisible();

    const credit = page.getByRole("link", { name: "Powered by Context.dev" });
    await expect(credit).toHaveCount(1);
    await expect(page.getByRole("contentinfo").filter({ has: credit })).toBeVisible();
    await expect(credit).toHaveAttribute("href", "https://context.dev");
    await expect(credit).toHaveAttribute("target", "_blank");
  });

  test(
    "the website typed into the hero moves into the signup page",
    { tag: "@browsers" },
    async ({ page }) => {
      await page.goto(routes.home);

      const field = websiteField(page);
      await expectHydrated(field, "the website field");
      await expect(field).toHaveValue("");
      await expect(field).not.toBeFocused();
      const moves = await watchMoves(page);
      await field.fill(WEBSITE);
      await field.press("Enter");

      await expect(page).toHaveURL(SIGNUP_WITH_WEBSITE);
      await expect(page.getByRole("heading", { name: SIGNUP_TITLE })).toBeVisible();
      await expect(page.getByRole("main").getByText(WEBSITE)).toBeVisible();
      await expect.poll(() => moves.jsonValue()).toEqual([{ animates: true, title: SIGNUP_TITLE }]);
    },
  );

  test("the website is still in the hero after Change and after Back", async ({ page }) => {
    await page.goto(routes.home);

    const field = websiteField(page);
    await expectHydrated(field, "the website field");
    await field.fill(WEBSITE);
    await page.getByRole("button", { name: "Find my leads" }).click();
    await expect(page).toHaveURL(SIGNUP_WITH_WEBSITE);

    await test.step("Change", async () => {
      await page.getByRole("link", { name: "Change" }).click();
      await expect(page).toHaveURL(routes.homeWebsite);
      await expect(field).toHaveValue(WEBSITE);
      await expect(field).toBeFocused();
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    });

    await test.step("Back", async () => {
      await field.press("Enter");
      await expect(page).toHaveURL(SIGNUP_WITH_WEBSITE);
      await page.goBack();
      await expect(page).toHaveURL(routes.homeWebsite);
      await expect(field).toHaveValue(WEBSITE);
    });
  });

  test(
    "the hero still moves when the cookie popup arrives after the website is sent",
    { tag: "@browsers" },
    async ({ context, page }) => {
      await context.clearCookies();
      const releaseConsentRegion = await holdRequests(page, "**/api/consent-region");
      const releaseSignup = await holdRequests(
        page,
        ({ pathname, searchParams }) => pathname === routes.signup && searchParams.has("_rsc"),
      );
      await page.goto(routes.home);

      const field = websiteField(page);
      await expectHydrated(field, "the website field");
      const moves = await watchMoves(page);
      await field.fill(WEBSITE);
      await field.press("Enter");

      releaseConsentRegion();
      await expect(page.getByRole("complementary", { name: "Cookie consent" })).toBeVisible();
      await expect(page).toHaveURL(routes.home);

      releaseSignup();
      await expect(page).toHaveURL(SIGNUP_WITH_WEBSITE);
      await expect.poll(() => moves.jsonValue()).toEqual([{ animates: true, title: SIGNUP_TITLE }]);
    },
  );

  for (const { link, path, title } of [
    { link: "Get started", path: routes.signup, title: SIGNUP_TITLE },
    { link: "Sign in", path: routes.login, title: LOGIN_TITLE },
  ]) {
    test(`the landing page stays in use until ${path} has the code to fill its card`, async ({
      page,
    }) => {
      const cardCode = await holdCardCode(page, title);
      await page.goto(routes.home, { waitUntil: "domcontentloaded" });
      await filmPicture(page).scrollIntoViewIfNeeded();

      const button = page.getByRole("banner").getByRole("link", { name: link });
      await expectHydrated(button, `the ${link} link`);
      await cardCode.requested;
      const moves = await watchMoves(page);
      await button.click();

      await page.getByRole("button", { name: "Pause the film" }).click();
      await expect(page.getByRole("button", { name: "Play the film" })).toBeVisible();
      await expect(page).toHaveURL(routes.home);

      cardCode.release();
      await expect(page).toHaveURL(path);
      await expect.poll(() => moves.jsonValue()).toEqual([{ animates: true, title }]);
    });
  }

  test("a visitor who asks for less motion gets the signup page at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(routes.home);

    const field = websiteField(page);
    await expectHydrated(field, "the website field");
    const moves = await watchMoves(page);
    await field.fill(WEBSITE);
    await field.press("Enter");

    await expect(page).toHaveURL(SIGNUP_WITH_WEBSITE);
    await expect.poll(() => moves.jsonValue()).toEqual([{ animates: false, title: SIGNUP_TITLE }]);
  });

  test(
    "Back from the login page returns to the same section, with no move",
    { tag: "@browsers" },
    async ({ page }) => {
      await page.goto(routes.home);

      const section = page.getByRole("heading", { name: "See who is asking for what you sell" });
      const signIn = page.getByRole("banner").getByRole("link", { name: "Sign in" });
      await expectHydrated(signIn, "the sign in link");
      const moves = await watchMoves(page);
      await section.scrollIntoViewIfNeeded();
      await signIn.click();
      await expect(page).toHaveURL(routes.login);
      await expect.poll(() => moves.jsonValue()).toHaveLength(1);
      const movesThere = await moves.jsonValue();

      await page.goBack();
      await expect(page).toHaveURL(routes.home);
      await expect(section).toBeInViewport();
      expect(await moves.jsonValue()).toEqual(movesThere);
    },
  );

  test("opens the refund policy, with the address to write to, from pricing", async ({ page }) => {
    test.skip(IS_BETA, NEEDS_PAYMENTS);

    await page.goto(routes.pricing);

    await page
      .getByRole("main")
      .getByRole("link", { name: /refund/i })
      .click();

    await expect(page).toHaveURL(routes.refunds);
    await expect(
      page.getByRole("main").getByRole("link", { name: emails.support }),
    ).toHaveAttribute("href", `mailto:${emails.support}`);
  });
});

test.describe("landing page without JavaScript", () => {
  test.use({ javaScriptEnabled: false, storageState: SIGNED_OUT });

  test("shows every question with its answer", async ({ page }) => {
    await page.goto(routes.home);

    const faq = page.getByRole("region", { name: "Questions to ask before you sign up" });
    const answered = faq.getByRole("listitem").filter({ has: page.getByRole("heading") });
    await expect(answered).toHaveCount(IS_BETA ? 7 : 6);
    for (const entry of await answered.all()) {
      await expect(entry.getByRole("paragraph")).toBeVisible();
    }
    await expect(faq.getByRole("button")).toHaveCount(0);
  });

  test("carries the website to sign-up and leads to the assistants", async ({ page }) => {
    await page.goto(routes.home);

    await expect(
      page.getByRole("main").getByRole("link", { name: "Connect Huglead" }).first(),
    ).toHaveAttribute("href", routes.connect);

    await websiteField(page).fill(WEBSITE);
    await page.getByRole("button", { name: "Find my leads" }).click();
    await expect(page).toHaveURL(SIGNUP_WITH_WEBSITE);
  });
});

test.describe("connect page, signed out", () => {
  test.use({ storageState: SIGNED_OUT });

  test("opens from the header and copies the MCP URL from the step that asks for it", async ({
    context,
    page,
  }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(routes.home);

    await test.step("open Connect in the header", async () => {
      await openConnectFromSiteHeader(page);
      await expect(page).toHaveURL(routes.connect);
    });

    await test.step("copy the URL", async () => {
      const step = page.getByRole("listitem").filter({ hasText: "Paste this URL" });
      const copy = step.getByRole("button", { name: "Copy URL" });
      await expect(step.getByText(MCP_URL, { exact: true })).toBeVisible();
      await expectHydrated(copy, "the Copy URL button");
      await copy.click();

      await expect(step.getByRole("status")).toHaveText("Copied");
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(MCP_URL);
    });
  });

  test("selects the MCP URL when the browser refuses the clipboard", async ({ context, page }) => {
    await context.grantPermissions([]);
    await page.goto(routes.connect);

    const copy = page.getByRole("button", { name: "Copy URL" });
    await expectHydrated(copy, "the Copy URL button");
    await copy.click();

    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe(MCP_URL);
    await expect(page.getByRole("status").filter({ hasText: "copy it by hand" })).toBeVisible();
  });

  test("still opens for a browser whose session is no longer valid", async ({ context, page }) => {
    await context.addCookies([
      { name: "better-auth.session_token", url: webOrigin, value: "ended-session" },
    ]);
    await page.goto(routes.connect);

    await expectPublicConnectPage(page);
    await expect(tabPanel(page, "Claude")).toBeVisible();
  });

  test("shows one assistant's steps at a time, picked by click, keyboard or the URL hash", async ({
    page,
  }) => {
    await test.step("Claude comes first", async () => {
      await page.goto(routes.connect);
      await expect(tabPanel(page, "Claude")).toBeVisible();
      await expect(tabPanel(page, "ChatGPT")).toHaveCount(0);
      await expectHydrated(tab(page, "Claude"), "the Claude tab");
    });

    await test.step("click ChatGPT", async () => {
      await openTab(page, "ChatGPT");
      await expect(tabPanel(page, "Claude")).toHaveCount(0);
      await expect(page).toHaveURL(`${routes.connect}#chatgpt`);
    });

    await test.step("press the right arrow, then Enter", async () => {
      await page.keyboard.press("ArrowRight");
      await expect(tab(page, "Gemini app")).toBeFocused();
      await expect(tabPanel(page, "ChatGPT")).toBeVisible();

      await page.keyboard.press("Enter");
      await expect(tabPanel(page, "Gemini app")).toBeVisible();
      await expect(tabPanel(page, "ChatGPT")).toHaveCount(0);
      await expect(page).toHaveURL(`${routes.connect}#gemini`);
    });

    await test.step("choose Connect in the header, which has no hash", async () => {
      await openConnectFromSiteHeader(page);
      await expect(page).toHaveURL(routes.connect);
      await expect(tabPanel(page, "Claude")).toBeVisible();
    });

    await test.step("open a link to Grok", async () => {
      await page.goto("about:blank");
      await page.goto(`${routes.connect}#grok`);
      await expect(tabPanel(page, "Grok")).toBeVisible();
      await expect(tabPanel(page, "Claude")).toHaveCount(0);
    });

    await test.step("skip to the content, whose hash names no assistant", async () => {
      await page.getByRole("link", { name: "Skip to content" }).press("Enter");
      await expect(page).toHaveURL(`${routes.connect}#main`);
      await expect(tabPanel(page, "Grok")).toBeVisible();
      await expect(tabPanel(page, "Claude")).toHaveCount(0);
    });
  });
});

test.describe("public pages, signed in", () => {
  test("the MCP page opens from a link to one assistant, the sidebar and Connect in the site header", async ({
    page,
  }) => {
    await test.step("open a link to ChatGPT", async () => {
      await page.goto(`${routes.connect}#chatgpt`);
      await expectMcpPage(page);
      await expect(tabPanel(page, "ChatGPT")).toBeVisible();
      await expect(tabPanel(page, "Claude")).toHaveCount(0);
      await expect(page.getByRole("navigation", { name: "Primary" })).toHaveCount(0);
    });

    await test.step("choose MCP in the sidebar of the account page", async () => {
      await page.goto(routes.account);
      await expect(sidebarMcpLink(page)).not.toHaveAttribute("aria-current");
      await sidebarMcpLink(page).click();
      await expectMcpPage(page);
      await expect(tabPanel(page, "Claude")).toBeVisible();
    });

    await test.step("choose Connect in a public page's header once its links are prefetched", async () => {
      await page.goto(routes.changelog);
      await page.waitForLoadState("networkidle");
      await openConnectFromSiteHeader(page);
      await expectMcpPage(page);
    });
  });

  for (const path of [routes.home, routes.changelog]) {
    test(`the header of ${path} shows Dashboard in place of the links to log in and sign up`, async ({
      page,
    }) => {
      await page.goto(path);

      const header = page.getByRole("navigation", { name: "Primary" });
      const dashboard = header.getByRole("link", { name: "Dashboard" });
      await expect(dashboard).toHaveAttribute("href", routes.dashboard);
      await expect(header.getByRole("link", { name: "Account" })).toHaveCount(0);
      await expect(
        header.getByRole("link", { name: /^(?:log in|sign in|sign up|get started)$/iu }),
      ).toHaveCount(0);

      await test.step("reload without an answer about the session", async () => {
        await page.route("**/api/auth/get-session*", (route) => route.abort());
        await page.reload();
        await expect(dashboard).toBeVisible();
      });
    });
  }
});
