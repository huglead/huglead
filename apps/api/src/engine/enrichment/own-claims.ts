import { hostWithoutWww, isMailboxHost, isOnDomain } from "@huglead/shared/utils";
import { parseWebUrl } from "../web-url.js";
import { siteInBio } from "./bio.js";
import { squashed } from "./plain-terms.js";
import { siteNameOf } from "./proof.js";

// Which sites and products people may call their own in a post or bio. A claim has to lead to the very link
// or name: "I run a shop and use toggl.com" claims nothing. Whose it is after "I built" or "we run" takes
// the meaning of the whole text, so that is left to the question in author-question.ts. A site is its
// address, or its address and page: a page says nothing about the whole site.

interface Token {
  isLink: boolean;
  isMark: boolean;
  isName: boolean;
  isQuoted: boolean;
  raw: string;
  site: string | null;
  term: string;
}

interface Claim {
  end: number;
  isPossessive: boolean;
}

interface Span {
  end: number;
  name: string | null;
  start: number;
}

export interface OwnName {
  name: string;
  text: string;
}

const MAX_CLAIM_DISTANCE = 14;
const MAX_NAME_WORDS = 4;
const MAX_NAME_LENGTH = 60;
const MAX_SITE_LENGTH = 80;
const MIN_NAME_LETTERS = 4;

const MARKDOWN_LINK = /\[([^[\]]{0,300})\]\(([^()\s]{1,2000})\)/g;
const SENTENCE_ENDS = /(?<=[.!?;])\s/;
const TOKENS =
  /(?<link>https?:\/\/[^\s<>"'()[\]]+|(?<![\p{L}\p{N}_.@/-])(?:[\p{L}\p{N}-]+\.)+[\p{Ll}\p{Lo}]{2,}(?![\p{L}\p{N}_@-])(?:[/?][^\s()[\]]*)?)|(?<word>@(?=\s)|[\p{L}\p{N}][\p{L}\p{M}\p{N}'\u2019&+-]*)|(?<mark>[,:()[\]"\u201C\u201D|\u2013\u2014>*=\u2192]|(?<=\s)-(?=\s))/gu;
const LINK_END = /[.,;:!?*_~]+$/;
const LINE_BREAK = /\r?\n|\r/;
const ESCAPED_QUOTE_MARK = /&(?:amp;)*gt;/g;
const QUOTED_LINE = /^[\s*+-]*>/;
const QUOTES_OPEN = /["\u201C]/;
const QUOTES_CLOSE = /["\u201D]/;
const PAGE_EDGES = /^\/+|\/+$/g;
const LIKE_A_NAME = /^[\p{Lu}\p{Lo}]|^\p{Ll}+\p{Lu}|^\p{N}+\p{L}/u;
const POSSESSIVE = /['\u2019]s?$/;
const WE_ARE = /^we['\u2019]re$/i;
const NOT_LETTERS = /\P{L}/gu;
const NUMBER = /^\d+$/;

function wordSet(words: string): ReadonlySet<string> {
  return new Set(words.split(" "));
}

// A link to one of these is a page there, and says nothing about whose home page it is.
const PLATFORMS: ReadonlySet<string> = wordSet(
  "airtable.com amazon.com apple.com behance.net buymeacoffee.com canva.com clutch.co dev.to " +
    "discord.com dribbble.com ebay.com etsy.com eventbrite.com figma.com fiverr.com forms.gle " +
    "google.com hackernoon.com huggingface.co imgur.com indiehackers.com kickstarter.com ko-fi.com " +
    "loom.com meetup.com notion.so npmjs.com patreon.com paypal.com peerlist.io pypi.org quora.com " +
    "shopify.com skool.com slack.com spotify.com squarespace.com stackoverflow.com " +
    "steamcommunity.com steampowered.com stripe.com tally.so telegram.me twitch.tv typeform.com " +
    "udemy.com upwork.com vimeo.com whatsapp.com wa.me ycombinator.com",
);
// Here everybody gets a name of their own in front, and only the bare address is nobody's.
const SHARED_ADDRESSES = wordSet(
  "gumroad.com itch.io substack.com tumblr.com wix.com wordpress.com",
);

const SUBJECTS = wordSet("i ive im we weve");
const NOT_REAL = wordSet(
  "can cant could did didnt do does dont if imagine may might must never should would wish",
);
const FILLERS = wordSet(
  "a actually ago ahead almost already also am ages and are been couple currently days decided ended " +
    "finally first had have hours initially just last lately mostly months myself now of officially " +
    "ourselves personally proudly quickly quietly recently solo spent started still successfully the " +
    "then to up was week weekend weeks went year years",
);
const MADE = wordSet(
  "bootstrapped build building built coded cofounded create created creating develop developed " +
    "developing founded hacking launch launched launching made make making own release released " +
    "releasing run running ship shipped shipping started vibecoded working",
);
const MADE_WITHOUT_SUBJECT = wordSet(
  "building built created creating developing founded launched launching made making released " +
    "running shipped",
);
const MADE_IT = wordSet(
  "bootstrapped built coded cofounded created developed founded launched made own run shipped",
);
const NEEDS_ON = wordSet("hacking working");
const POSSESSIVES = wordSet("my our");
const OWN_KINDS = wordSet(
  "ai android beta big browser chrome earlystage first free humble indie ios landing latest little " +
    "main micro mini mobile new online open own passion personal pet recent saas second shopify side " +
    "silly simple small solo source startup tiny upcoming very web weekend",
);
const THINGS = wordSet(
  "agency api app application blog bot brand business calculator channel company consultancy " +
    "converter directory extension firm game generator homepage library marketplace newsletter " +
    "page planner platform plugin podcast portfolio product program project saas service shop site " +
    "software startup store studio tool tracker venture verifier webapp website",
);
const PAGES = wordSet("blog homepage page site website");
const EMPLOYEES = wordSet("author builder cto dev developer");
const ROLES = new Set([...EMPLOYEES, ...wordSet("ceo cofounder creator founder maker owner")]);
const BEFORE_ROLE = wordSet("a am an and as co i im proud solo sole the");
const ABOUT_THEMSELVES = wordSet("am as im");
const OF_IT = wordSet("behind of");
const NAMED = wordSet("called dubbed named");
const ARTICLES = wordSet("a an another any each every one our some that the these this those");
const POINTERS = wordSet(
  "at available be can finally found here is its link live now online out url",
);
const BLOCKED = wordSet(
  "about after against alternative alternatives and article as based because before being but by " +
    "client clients clone comment competitor competitors copy customer for from guide if in inspired " +
    "instead integration into like link list might need needs of on or over post read recommend " +
    "review similar since so template templates than that then thread through to tried try unlike " +
    "until use used uses using version via video vs when where which while who with without",
);
const NOT_THE_WHOLE = wordSet(
  "account accounts addon addons ads alternative alternatives api apps automation automations based " +
    "bot bots campaign campaigns certified clone competitor copy course customers dashboard " +
    "dashboards designs extension extensions integration integrations knockoff like migration page " +
    "pages partner partners plugin plugins replica s sites store stores style support template " +
    "templates theme themes tool tools trial tutorial type users website websites widget workflow " +
    "workflows wrapper",
);
const NEW_CLAUSE = wordSet(
  "can charges costs couldnt did didnt does doesnt gave got had has is isnt looks says seems shows was " +
    "wasnt were will works would",
);
const RELATIVES = wordSet("something that which");
const AFTER_MADE_IT = wordSet("for in it last myself over recently solo that this to");
const OBJECTS = wordSet("it that this");
const CONTRACTED = wordSet(
  "hers heres hes hows its lets ours shes thats theres theyres todays whats wheres whos yours",
);
// Everyday words. A name like Flow or Scale stands in many posts without meaning the product.
const EVERYDAY_WORDS = wordSet(
  "able about above account action active admin advice agent agents alert alpha amber anchor angel " +
    "answer apex apple arcade arch arena arrow article asset atlas audio audit aura auto automation " +
    "autopilot away back badge balance base basic beacon beam best better beyond bird black blaze " +
    "blend block blog bloom blue board bold book boost border bounce brain branch brand bread bridge " +
    "brief bright broad buddy budget buffer build builder bundle business button calendar call camp " +
    "campaign canvas capital card care cargo cart case cash cast catalyst cause center chain chance " +
    "change channel charge chart chat check choice circle city class clay clean clear click client clip " +
    "clock close cloud club coach coast code coin color comet common community company compass complete " +
    "connect contact content context control copy core corner count course cover craft create creator " +
    "crew cross crowd crystal curve custom customer cycle daily dash dashboard data date dawn deal " +
    "deck deep delta demo desk detail digital direct discover dock document dream drift drive drop " +
    "early earth easy echo edge edit editor email ember empire empower energy engage engine enter " +
    "epic event every evolve exact exchange expert express extra factor factory fair faster feed field " +
    "file filter find finder fire first flag flame flash fleet flex flight flip float floor flow focus " +
    "folder food force forge form formula forum forward founder frame free fresh friend front fuel " +
    "full fund funnel future gate gather general genius giant give glass global gold good grab grace " +
    "grade grain grand graph great green grid ground group grove grow growth guard guide habit hand " +
    "handle happy harbor hatch haven head health heart helm help here hero high hire hive home hook " +
    "horizon house human icon idea ignite image impact inbox index indie infinity ingest inner input " +
    "insight instant invoice item jump just keep kind kite knot know label lab land lane large laser " +
    "last launch layer lead leads lean leap learn level lever life lift light like line linear link " +
    "list lite live load local lock logic long loom loop love lucky lunar magic mail main maker manage " +
    "manager many map mark market marketing master match matter media meet member memo memory mention " +
    "merge mesh message meta method metric mind mint mirror mission mobile mode model modern moment " +
    "money monitor moon more motion mountain move much music name native near need nest network next " +
    "nice night node north note notes notice notion number ocean office online open optimal orbit order " +
    "origin outreach over pace pack page paint panel paper park part partner pass path pay peak people " +
    "perfect person phase phone photo pick piece pilot pipe pipeline pivot pixel place plain plan " +
    "planet planner plant plate platform play plaza plug plus pocket point polar pool port portal post " +
    "power press price prime print prism pro process product profile profit program project prompt proof " +
    "public pulse pump pure push quest question quick quiet radar rain raise ramp range rank rapid reach " +
    "read ready real record recruit reef relay remote report research reserve rest result retain review " +
    "ride right ring rise river road robin rocket room root round route rules running sales same sand " +
    "save scale scan scene schedule school scope score scout screen script seat search second secure " +
    "seed select send sense series serve service session shape share sheet shelf shift shine ship shop " +
    "short show side sight sign signal silver simple site sketch skill small smart smooth snap social " +
    "software solid solution some sonic sort sound source south space spark speak speed spend spin " +
    "spirit split spot spring sprint square stack staff stage standard star start startup state station " +
    "stay steam steel stellar step stone store storm story stream street stride strike strong studio " +
    "style suite summit support sure surface surge swift switch sync system table tactic take talent " +
    "talk target task team tech tell template test text then there thing think thread thrive ticket tide " +
    "time tiny title toast today together token tool tools topic torch total touch tower track tracker " +
    "trade traffic trail train travel tree trend tribe true trust turn unify union unit unity update " +
    "vault vector velocity venture verse vertex very video view village vision visit voice wallet warm " +
    "watch water wave web website week weekly well west what wheel when white whole wide wild wind wing " +
    "wire wise wonder word words work workflow works world write writer yard year yield your zero zone zoom",
);

function isPlatform(host: string): boolean {
  return (
    SHARED_ADDRESSES.has(host) ||
    isMailboxHost(host) ||
    [...PLATFORMS].some((platform) => isOnDomain(host, platform))
  );
}

function urlOf(link: string): URL | null {
  return parseWebUrl(link.includes("://") ? link : `https://${link}`);
}

function siteAt(link: string): string | null {
  const url = urlOf(link);
  const host = siteInBio(link);

  if (url === null || host === null || isPlatform(host)) {
    return null;
  }

  // The marks of a campaign say where a visitor came from, not which page it is.
  for (const name of [...url.searchParams.keys()].filter((key) => key.startsWith("utm_"))) {
    url.searchParams.delete(name);
  }

  const page = `${url.pathname}${url.search}${url.hash}`.replace(PAGE_EDGES, "");
  const site = page === "" ? host : `${host}/${page}`;

  return site.length > MAX_SITE_LENGTH ? null : site;
}

function tokenOf({ 0: found, groups = {} }: RegExpMatchArray): Omit<Token, "isQuoted"> {
  const isLink = groups["link"] !== undefined;
  const raw = isLink ? found.replace(LINK_END, "") : found;

  return {
    isLink,
    isMark: groups["mark"] !== undefined,
    isName: !isLink && LIKE_A_NAME.test(raw),
    raw,
    site: isLink ? siteAt(raw) : null,
    term: raw === "@" ? "at" : squashed(isLink ? "" : raw),
  };
}

function hostOf(link: string): string | null {
  const url = urlOf(link);
  return url === null ? null : hostWithoutWww(url);
}

// "[acme.com](https://acme.com/x)" is one link, and "[Acme](https://acme.com)" is a name and its link.
function withPlainLinks(text: string): string {
  return text.replace(MARKDOWN_LINK, (_, label: string, address: string) =>
    hostOf(label.trim()) === hostOf(address) ? address : `${label} (${address})`,
  );
}

// A quote goes on until an empty line, as Reddit shows it.
function ownLinesOf(text: string): string[] {
  let isQuote = false;

  return text
    .replace(ESCAPED_QUOTE_MARK, ">")
    .split(LINE_BREAK)
    .filter((line) => {
      isQuote = line.trim() !== "" && (isQuote || QUOTED_LINE.test(line));
      return !isQuote;
    });
}

function sentencesOf(line: string): Token[][] {
  let isQuoted = false;

  return line.split(SENTENCE_ENDS).map((sentence) =>
    Array.from(sentence.matchAll(TOKENS), (match) => {
      const token = tokenOf(match);
      isQuoted = isQuoted ? !QUOTES_CLOSE.test(token.raw) : QUOTES_OPEN.test(token.raw);
      return { ...token, isQuoted };
    }),
  );
}

function sentencesIn(text: string): Token[][] {
  return ownLinesOf(withPlainLinks(text)).flatMap(sentencesOf);
}

function termAt(tokens: readonly Token[], index: number): string {
  return tokens[index]?.term ?? "";
}

function skipWhile(
  tokens: readonly Token[],
  start: number,
  isSkipped: (token: Token) => boolean,
): number {
  let index = start;

  for (let token = tokens[index]; token !== undefined && isSkipped(token); token = tokens[index]) {
    index += 1;
  }

  return index;
}

function isSubject(token: Token | undefined): boolean {
  return token !== undefined && (SUBJECTS.has(token.term) || WE_ARE.test(token.raw));
}

// "I built", "we're building", "I spent months developing", and "Building" or "Launched" as the first word.
function madeClaimAt(tokens: readonly Token[], start: number): Claim | null {
  const isLeftOut = start === 0 && MADE_WITHOUT_SUBJECT.has(termAt(tokens, start));

  if ((!isSubject(tokens[start]) && !isLeftOut) || NOT_REAL.has(termAt(tokens, start - 1))) {
    return null;
  }

  const next = isLeftOut
    ? start
    : skipWhile(tokens, start + 1, ({ term: word }) => FILLERS.has(word) || NUMBER.test(word));
  // "Started" only fills in "I started building", and is the verb in "I started Acme".
  const verb = MADE.has(termAt(tokens, next)) ? next : next - 1;
  const made = termAt(tokens, verb);
  const end = NEEDS_ON.has(made) ? verb + 2 : verb + 1;

  return MADE.has(made) && (end === verb + 1 || termAt(tokens, verb + 1) === "on")
    ? { end, isPossessive: false }
    : null;
}

function isOwnKind({ raw, term }: Token): boolean {
  return OWN_KINDS.has(term) || (POSSESSIVE.test(raw) && THINGS.has(term.replace(/s$/, "")));
}

// "My site", "our new app" and "my company's website", but not "my favorite tool" or "my client's site".
function ownThingAt(tokens: readonly Token[], start: number): Claim | null {
  if (!POSSESSIVES.has(termAt(tokens, start))) {
    return null;
  }

  const thing = skipWhile(
    tokens,
    start + 1,
    (token) => isOwnKind(token) && !THINGS.has(token.term),
  );

  // In "our newsletter platform" the platform is somebody else's, in "my company website" it is their own.
  return THINGS.has(termAt(tokens, thing))
    ? {
        end: skipWhile(tokens, thing + 1, ({ term }) => PAGES.has(term)),
        isPossessive: true,
      }
    : null;
}

// "I'm the founder of", "As the solo dev behind", and "Founder of" as the first words. A developer "at" a
// company only works there.
function roleClaimAt(tokens: readonly Token[], start: number): Claim | null {
  if (!ROLES.has(termAt(tokens, start))) {
    return null;
  }

  const from = Math.max(0, start - MAX_CLAIM_DISTANCE);
  const before = tokens.slice(from, start).map(({ term }) => term);
  const other = before.findLastIndex((term) => !BEFORE_ROLE.has(term) && !ROLES.has(term));
  const stated = before.slice(other + 1);
  const isFirst = from === 0 && other === -1;
  const isTheirs =
    stated.some((term) => ABOUT_THEMSELVES.has(term)) ||
    (isFirst && !stated.some((term) => ARTICLES.has(term)));
  const titles = tokens.slice(start, start + MAX_CLAIM_DISTANCE);
  const end = start + skipWhile(titles, 0, ({ term }) => ROLES.has(term) || term === "and");
  const link = termAt(tokens, end);
  const isEmployee = titles.slice(0, end - start).some(({ term }) => EMPLOYEES.has(term));

  return isTheirs && (OF_IT.has(link) || (link === "at" && !isEmployee))
    ? { end: end + 1, isPossessive: false }
    : null;
}

function claimAt(tokens: readonly Token[], start: number): Claim | null {
  return tokens[start]?.isQuoted === true
    ? null
    : (madeClaimAt(tokens, start) ?? ownThingAt(tokens, start) ?? roleClaimAt(tokens, start));
}

function isNobodyInParticular({ isName, term }: Token): boolean {
  return !isName && !ARTICLES.has(term) && !POSSESSIVES.has(term);
}

// "An app for students called Acme", but not "an integration for an app called Toggl".
function isAudienceAt(said: readonly Token[], index: number): boolean {
  return (
    termAt(said, index) === "for" && said.slice(index + 1, index + 2).some(isNobodyInParticular)
  );
}

function isClear(said: readonly Token[], last: string): boolean {
  return said.every(
    ({ term }, index) => !BLOCKED.has(term) || (NAMED.has(last) && isAudienceAt(said, index)),
  );
}

function isSomebodyElses({ raw, term }: Token): boolean {
  return POSSESSIVE.test(raw) && !CONTRACTED.has(term) && !THINGS.has(term.replace(/s$/, ""));
}

// What stands between "I built" or "my app" and the link or name has to lead to it.
function leadsTo(gap: readonly Token[], { isPossessive }: Claim, name: string | null): boolean {
  if (gap.some((token) => token.isLink || isSomebodyElses(token))) {
    return false;
  }

  const said = gap.filter(({ isMark }) => !isMark);
  const named = said.findIndex(
    (_, index) =>
      said
        .slice(index)
        .map(({ term }) => term)
        .join("") === name,
  );
  const words = named === -1 ? said : said.slice(0, named);
  const last = words.at(-1)?.term;

  if (last === undefined) {
    return true;
  }

  return isPossessive
    ? words.every(({ term }) => POINTERS.has(term) || NAMED.has(term))
    : isClear(words, last) && (named !== -1 || NAMED.has(last) || THINGS.has(last));
}

function endsClause(tokens: readonly Token[], index: number): boolean {
  return tokens[index]?.isMark ?? true;
}

function isClaimedBefore(tokens: readonly Token[], { name, start }: Span): boolean {
  const from = Math.max(0, start - MAX_CLAIM_DISTANCE);

  return tokens.slice(from, start).some((_, offset) => {
    const claim = claimAt(tokens, from + offset);
    return (
      claim !== null && claim.end <= start && leadsTo(tokens.slice(claim.end, start), claim, name)
    );
  });
}

// "acme.com, my side project", "acme.com is our app" and "Acme, which I built last year".
function isClaimedAfter(tokens: readonly Token[], { end }: Span): boolean {
  const isStated = termAt(tokens, end) === "is";
  const next = isStated ? end + 1 : skipWhile(tokens, end, ({ isMark }) => isMark);

  if ((next === end && !RELATIVES.has(termAt(tokens, end))) || tokens[next]?.isQuoted === true) {
    return false;
  }

  const thing = ownThingAt(tokens, next);

  if (thing !== null) {
    return endsClause(tokens, thing.end);
  }

  const subject = skipWhile(
    tokens,
    next,
    ({ term }) =>
      RELATIVES.has(term) ||
      (isStated && (ARTICLES.has(term) || OWN_KINDS.has(term) || THINGS.has(term))),
  );
  const verb = skipWhile(tokens, subject + 1, ({ term }) => FILLERS.has(term) && !MADE.has(term));
  const isOwnWork = SUBJECTS.has(termAt(tokens, subject)) && MADE_IT.has(termAt(tokens, verb));
  const after = termAt(tokens, verb + 1);

  return (
    isOwnWork &&
    (subject === next
      ? OBJECTS.has(after)
      : endsClause(tokens, verb + 1) || AFTER_MADE_IT.has(after))
  );
}

function isClaimed(tokens: readonly Token[], span: Span): boolean {
  const { end, start } = span;
  const next = termAt(tokens, end);
  const isNewClause = tokens[start - 1]?.raw === "," && NEW_CLAUSE.has(next);

  return (
    !NOT_THE_WHOLE.has(next) &&
    !isNewClause &&
    (isClaimedBefore(tokens, span) || isClaimedAfter(tokens, span))
  );
}

function canStartName({ isName, term }: Token): boolean {
  return isName && ![ARTICLES, BLOCKED, FILLERS, POSSESSIVES].some((words) => words.has(term));
}

// Only the whole name counts: "I launched Google Ads" says nothing about Google.
function namesAt(tokens: readonly Token[], start: number): OwnName[] {
  const words = tokens.slice(start, start + MAX_NAME_WORDS + 1);
  const length = skipWhile(words, 0, ({ isName }) => isName);
  const named = words.slice(0, length);
  const isName = named.slice(0, 1).some(canStartName) && length <= MAX_NAME_WORDS;

  return isName && isClaimed(tokens, { end: start + length, name: null, start })
    ? [
        {
          name: named.map(({ term }) => term).join(""),
          text: named.map(({ raw }) => raw).join(" "),
        },
      ]
    : [];
}

// Their page on a platform that isn't on the list above.
function isPageOf(username: string, link: string): boolean {
  return urlOf(link)?.pathname.toLowerCase().includes(username) ?? false;
}

export function isPage(site: string): boolean {
  return site.includes("/");
}

export function siteHostOf(site: string): string {
  const [host = ""] = site.split("/", 1);
  return host;
}

// A short name or an everyday word stands in posts that have nothing to do with the product.
export function isTelling(name: string): boolean {
  return name.replace(NOT_LETTERS, "").length >= MIN_NAME_LETTERS && !EVERYDAY_WORDS.has(name);
}

export function ownNamesIn(text: string): OwnName[] {
  return sentencesIn(text)
    .flatMap((tokens) => tokens.flatMap((_, start) => namesAt(tokens, start)))
    .filter(
      ({ name, text: shown }) =>
        isTelling(name) && !THINGS.has(name) && !ROLES.has(name) && shown.length <= MAX_NAME_LENGTH,
    );
}

export function ownSitesIn(text: string, username: string): string[] {
  return sentencesIn(text).flatMap((tokens) =>
    tokens.flatMap(({ raw, site }, start) => {
      const domain = siteHostOf(site ?? "");
      const isOwn =
        site !== null &&
        !isPageOf(username, raw) &&
        isClaimed(tokens, { end: start + 1, name: siteNameOf(domain), start });

      return isOwn ? [site] : [];
    }),
  );
}

export function linkedSitesIn(text: string, username: string): string[] {
  return sentencesIn(text)
    .flat()
    .filter(({ raw }) => !isPageOf(username, raw))
    .flatMap(({ site }) => site ?? []);
}
