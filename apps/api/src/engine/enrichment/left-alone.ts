import { plainTerms } from "./plain-terms.js";

// Who must not be looked up: people who may be under 18, who write from an account that hides who they are,
// or who don't want to be identified, linked or contacted. A wrong hit only costs a match, so in doubt
// somebody is left alone.

interface PersonWords {
  bios: ReadonlyArray<string | null>;
  posts: readonly string[];
  usernames: readonly string[];
}

const ADULT_AGE = 18;
const OLDEST_USERNAME_YEARS = 5;

const SENTENCE_ENDS = /(?<=[.!?;])\s|[\r\n]+/;
const CLAUSE_ENDS = /[.,;:!?()[\]|/*_~\u2013\u2014\u2022]|\s-\s|\p{Extended_Pictographic}/u;
const REDDIT_BOILERPLATE = /\bi (?:will|wont) not promote\b|\bi wont promote\b/g;
const CAMEL_CASE = /(?<=[a-z\d])(?=[A-Z])/g;
const WHITESPACE = /\s+/g;
const YEAR = /(?<!\d)20\d\d(?!\d)/g;

const UNDER_18 = "(?:[5-9]|1[0-7]|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)";
const NOT_YEARS_OLD =
  "(?:percent|k|m|x|min|mins|minutes?|hours?|hrs?|days?|weeks?|months?|mo|mos|(?:years?|yrs?)(?! (?:old|young|of age))|" +
  "miles?|km|kg|lbs?|pounds?|feet|foot|ft|steps?|people|employees|clients?|users?|customers?|sales|" +
  "dollars?|usd|grand|videos?|posts?|episodes?|rejections?|interviews?|times|thousand|hundred|million|" +
  "am|pm|bucks|cents|leads|deals|emails?|calls|projects|products|apps|sites|pages|figures|bn|b)";
const TIMES = "(?:last|next|this|in|on|yesterday|today|tomorrow|soon|recently|a|two|three|few)";
const BUSINESS =
  "(?:agency|app|brand|business|car|code|codebase|company|firm|house|laptop|product|project|saas|" +
  "shop|site|software|startup|store|system|website)";
const TELL = "(?:say|name|share|reveal|disclose|mention|link|identify|specify)";
const TELLING = "(?:naming|sharing|revealing|disclosing|mentioning|linking|identifying)";
const ABOUT_THEM =
  "(?:which|what|who|where|names?|product|company|app|site|website|links?|url|identity|brand|startup|" +
  "business|employer|project|it|here|publicly|details|handle|account|profile|face)";
const NOT_THEY =
  "(?<!\\b(?:they|he|she|it|that|which|who|you|clients?|companies|customers?|people|users?|vendors?) )";
const DONT = "(?:dont|do not|never|stop|not)";
const ASKING = "(?:please|pls|plz|kindly|and|so|but|also|just|or|again|btw|ps|edit|note|seriously)";
const CONTACT =
  "(?:reach(?:ing)? out|(?:cold |spam )?(?:e ?mail|messag|dm|pm|call|text|pitch|contact)(?:s|e|es|ing|ming)?|" +
  "get in touch|getting in touch|hit me up|write (?:to )?me|ping(?:ing)?|solicit(?:ing)?|approach(?:ing)?|" +
  "connect(?:ing)?|add me|follow me|sell(?:ing)?|spam(?:ming)?|send(?:ing)?)";
const CONTACTS =
  "(?:e ?mails?|messages?|dms?|pms?|calls?|texts?|contact|outreach|offers|pitch(?:es)?|recruiters?|agencies|" +
  "vendors|sales ?people|solicitors?|solicitations?|solicitation|spam|requests|links?|names)";
const THEIR_NAME =
  "(?:names?|identity|identities|company|companys|product|brand|business|app|site|website|startup|employer|face|" +
  "info|information|details|profile|account|username|handle)";
const MESSAGES = "(?:dms?|pms?|dming|solicit\\w*|unsolicited|pitches)";
const FOUND_OUT =
  "(?:contacted|messaged|found|identified|identifiable|linked|known|named|associated|tracked|traced|" +
  "doxx?ed|recogni[sz]ed|outed|tagged|pitched|sold|dmed|called|emailed|approached|connected|public)";

const OWN_AGE = [
  `\\b(?:im|i am)(?: (?:only|just|still|a|turning|currently|actually|nearly|almost|now|like|barely|about to turn))* ${UNDER_18}\\b(?! ${NOT_YEARS_OLD}\\b)`,
  "\\b(?:i|im|am|me|my) 1[0-7] ?[mf]\\b",
  `\\b(?:turned|turns?|turning|became|hit) ${UNDER_18}\\b(?= ${TIMES}\\b|$)`,
  `\\b(?:i|ive|i have|only|just|recently|finally) (?:just |only |recently |finally )*(?:turned|became|hit) ${UNDER_18}\\b(?! ${NOT_YEARS_OLD}\\b)`,
  `\\b(?:ill|i will|im gonna|im going to|until i|till i|when i|before i|once i|after i)(?: \\w+){0,2} (?:be|am|turn|hit) (?:${UNDER_18}|18)\\b(?! ${NOT_YEARS_OLD}\\b)`,
];
const YEARS_OLD = `\\b${UNDER_18} ?(?:yo|y o|(?:years?|yrs?) ?(?:olds?|young)|years of age)\\b(?! ${BUSINESS}\\b)`;

// Said about themselves in so many words, so it holds in a post too.
const SAID_OF_THEMSELVES = [
  ...OWN_AGE,
  "\\bthrow ?aways?\\b|\\bthrowra|\\bburners?\\b",
  "\\b(?:my|an|this) alt\\b",
  "\\b(?:isnt|not|aint|than|of|from|off|on) my (?:main|real|usual|regular|normal|primary|personal|actual)(?: one)?(?:$| (?:for|because|since|so|as|here|and|but|due|on|to)\\b)",
  "\\b(?:made|created|using|started|opened|set up)(?: \\w+){0,3} (?:acc|acct|account)(?: \\w+){0,2} (?:to|for) (?:ask|post|this|share|write)",
  "\\bdox(?:x?(?:ed|es|ing|s)?)?\\b",
  "\\bidentif(?:y|ying|iable) (?:details|info|information|me|us|myself)\\b",
  `\\b(?:dont|do not|not|never|without|wont|avoid|rather not)(?: \\w+){0,4} be(?:ing)?(?: \\w+){0,2} ${FOUND_OUT}\\b`,
  "\\b(?:for|my|own|respect|protect|value)(?: \\w+)? privacy\\b(?! (?:polic|page|law|act|compliance|tool|software|app))|\\bprivacy reasons\\b",
  "\\b(?:intentionally|deliberately|purposely|purposefully)(?: \\w+){0,2} (?:vague|omit\\w*|leaving|left|not)\\b|\\bvague on purpose\\b",
  "\\b(?:dont|do not|never|wouldnt|not|didnt)(?: \\w+)? (?:want|wanna|like|wish|need|trying|looking)(?: \\w+){0,5} (?:find|finding|track|tracking|trace|tracing|identify|identifying|recogni[sz]e|know|knowing|see|contact|reach|message|google|link|connect|figure|stalk|look)(?: \\w+){0,3} (?:me|us|who i|who we|its me)\\b",
  `\\b(?:rather not|prefer not)(?: \\w+){0,4} (?:my|our)(?: \\w+){0,2} ${THEIR_NAME}\\b`,
  "\\b(?:dont|do not|never|wouldnt|not|didnt|cant|cannot)(?: \\w+){0,6} (?:attached|connected|linked|tied|traced|tracked|pointing|leading)(?: back)? to (?:me|us|my|our|who)\\b",
  `\\bno(?: \\w+){0,3} ${MESSAGES}\\b`,
  "\\bno (?:cold|sales|unsolicited|direct|private) (?:messages?|emails?|calls?|outreach|offers|people|reps|spam|pitch\\w*)\\b",
  `\\b${DONT}(?: \\w+){0,2} ${MESSAGES}\\b`,
  `\\b${DONT}(?: (?:try to|please|even|bother|ever|just|to))* (?:dm|pm|messag|contact|email|call|add|follow|link|tag|identify|find|look|search|track|stalk|approach|pitch|spam|sell|reach)\\w*(?: \\w+){0,2} (?:me|us|my)\\b`,
  "\\b(?:dont|do not|wont|will not|never|not|ignore|ignoring|block|delete)(?: \\w+)? (?:respond|reply|answer|read|accept|want|need|open|check|take|entertain|looking|interested)\\w*(?: \\w+){0,3} (?:dms?|pms?|pitch\\w*|pitched|solicit\\w*|unsolicited|sold|cold (?:messages?|emails?|calls?))\\b",
  "\\bdo not contact\\b|\\bleave me alone\\b",
  `\\b(?:dont|do not|never|stop|cant|cannot|shouldnt|not)(?: \\w+){0,3} ${CONTACT}(?: (?:to|with|at))? me\\b`,
].map((rule) => new RegExp(rule));

// In a bio every word is about the person. In a post "anonymous feedback", "minor bugs" and "for high school
// teachers" are about a product, so there the question decides.
const SAID_IN_A_BIO = [
  YEARS_OLD,
  `\\bage[ds]? (?:of )?${UNDER_18}\\b(?! ${NOT_YEARS_OLD}\\b)`,
  `\\b(?:under|below|turn|turns|turning|not|isnt|arent|nearly|almost|until im|till im|before im|when im|once im)(?: (?:even|quite|yet|over|legally))? 18\\b(?! ${NOT_YEARS_OLD}\\b)`,
  `\\b(?:being|at|as|age is|age was|aged? about)(?: (?:just|only|age|a|an|like))* (?:1[0-7]|fifteen|sixteen|seventeen)\\b(?! ${NOT_YEARS_OLD}\\b)`,
  "\\b(?:[1-9]|1[0-2]) ?(?:st|nd|rd|th)? ?graders?\\b|\\b(?:sixth|seventh|eighth|ninth|tenth|eleventh|twelfth) grade(?:rs?)?\\b",
  "\\b(?:grade|class|form) (?:[1-9]|1[0-2])\\b|\\b(?:in|im|am|a) (?:year|yr) (?:[7-9]|1[0-3])\\b|\\b(?:year|yr) (?:[7-9]|1[0-3]) (?:at|in|student|pupil|here)\\b",
  "\\b(?:sixth|6th) form(?:ers?)?\\b|\\bjunior high\\b|\\b(?:gcses?|homeschooled)\\b",
  "\\b(?:minors?|underaged?|under age|teen(?:s|agers?|aged?)?|high ?schoolers?|(?:high|middle|secondary) ?school|(?:9|10|11|12)th grade\\w*)\\b",
  "\\b(?:alt|alternate|secondary|second|temp|temporary|anon) (?:reddit )?(?:acc|acct|accounts?|profile)\\b",
  "\\bmy (?:main|real|usual|regular|other) (?:reddit )?(?:acc|acct|account|name|profile)\\b",
  "\\b(?:anon|anons|anonym\\w*|pseudonym\\w*|incognito|pen name|stealth)\\b",
  `${NOT_THEY}\\b(?:wont|will not|cant|cannot|can not|dont want to|do not want to|not going to|not gonna|refuse to|wouldnt want to|not allowed to|not supposed to|not ready to|not able to|chose not to|choose not to)(?: \\w+){0,3} ${TELL}(?: \\w+){0,3} ${ABOUT_THEM}\\b`,
  `${NOT_THEY}\\b(?:wont|will not|not going to|not gonna|rather not|prefer(?:red)? not to|dont want to|do not want to)(?: \\w+)? ${TELL}\\b`,
  `\\b(?:not|without|avoid|avoiding)(?: \\w+)? (?:${TELLING}|saying (?:which|what|who|where))\\b`,
  "\\b(?:names?|product|company|site|links?|details|identity) (?:(?:is|are|was|were|has been|have been) )?(?:withheld|redacted|removed|hidden|omitted|anonymi[sz]ed|changed|private|confidential|left out)\\b",
  "\\b(?:stay|staying|remain|remaining|keep|keeping|kept)(?: \\w+){0,4} (?:private|hidden|unknown|unnamed|nameless|secret|confidential|vague|low key|lowkey|to myself|(?:under|off) (?:the )?(?:radar|grid))\\b",
  "\\b(?:uncomfortable|(?:not|dont|isnt|arent|never)(?: \\w+){0,2} comfortable|hesitant|reluctant|afraid|scared|nervous|wary|worried|paranoid)(?: \\w+){0,6} (?:associat\\w*|shar(?:e|ing)|link(?:ed|ing)?|nam(?:e|ing)|reveal\\w*|attach\\w*|public\\w*|identit\\w*|identif\\w*|face|expos\\w*|recogni[sz]\\w*)\\b",
  `\\b(?:dont|do not|never|wouldnt|not|rather not|didnt)(?: \\w+)? (?:want|wanna|like|wish|need|trying|willing|ready|going|planning|looking|prefer|feel)(?: \\w+){0,5} (?:my|our)(?: \\w+){0,2} ${THEIR_NAME}\\b`,
  "\\b(?:dont|do not|never|stop|not)(?: \\w+){0,6} who (?:i am|im|we are|this is)\\b",
  "\\b(?:boss|employer|manager|coworkers?|colleagues?)(?: \\w+){0,3} (?:find|finds|finding|know|knows|see|sees|recogni[sz]es?|discovers?)\\b",
  "\\bno (?:contact|outreach)\\b",
  "\\b(?:dms?|pms?|inbox) (?:(?:is|are) )?(?:closed|off|disabled|shut|ignored|blocked|not (?:open|welcome))\\b",
  "\\b(?:ignore|ignoring|block|blocking|delete|deleting|report|reporting)(?: \\w+){0,2} (?:dms?|pms?|pitch\\w*|solicit\\w*)\\b",
  `\\b(?:not|isnt|arent|never|wont|dont|do not)(?: \\w+){0,2} (?:open|available|interested|accepting|accept|taking|take|reading|read|checking|check|answering|answer|responding|respond|replying|reply|receptive|want|need)(?: \\w+){0,3} (?:messages?|dms?|pms?|e ?mails?|calls|contact|contacted|offers|pitch(?:es)?|outreach|solicit\\w*|proposals)\\b`,
].map((rule) => new RegExp(rule));

// On a page most ages are about its users or the past: "under 13", "for 10 year olds", "when I was 12".
const OTHER_AGES = new RegExp(
  `\\b(?:under|below|over|above|least|than|minimum|for|to|was|were|since|from|between)(?: (?:the|a|an|age|ages|aged|of|only|just|about))* (?:${UNDER_18}|18)\\b(?: (?:years?|yrs?)(?: olds?| of age)?)?`,
  "g",
);
const SAID_ON_A_PAGE = [
  ...OWN_AGE,
  YEARS_OLD,
  `\\bage (?:is )?${UNDER_18}\\b(?! ${NOT_YEARS_OLD}\\b)`,
  "\\b(?:im|i am)(?: (?:still|only|just|a|an|in|currently|at|now|my|the))* (?:minor|underaged?|teen(?:ager|aged?)?|high ?schooler|(?:high|middle|secondary) ?school(?! (?:teacher|coach))|\\d+(?:th|st|nd|rd)? grade(?:r)?|grade \\d+)\\b",
].map((rule) => new RegExp(rule));

// Said to everybody, so it needs no "me". "Clients don't reach out" and "I don't cold email" are no such wish.
const WANTS_NO_MESSAGE_CLAUSE = [
  `^(?:${ASKING} )*${DONT}(?: \\w+){0,3} ${CONTACT}\\b`,
  `\\b(?:please|pls|plz|kindly) ${DONT}(?: \\w+){0,3} ${CONTACT}\\b`,
  `\\b(?:please|pls|plz|kindly)(?: \\w+){0,2} no(?: \\w+){0,3} ${CONTACTS}\\b`,
  `^(?:${ASKING} )*no(?: \\w+){0,2} ${CONTACTS}(?: (?:please|pls|plz|thanks|thank you|thx|ty|allowed|welcome|wanted|needed|or|and|either|\\w+))?$`,
  `\\bno(?: \\w+){0,2} ${CONTACTS} (?:please|pls|plz|thanks|thank you)\\b`,
].map((rule) => new RegExp(rule));

// "15M founder" and "M15 here". "$15M", "15M users" and "15m read" are about something else.
const AGE_AND_SEX = [
  /(?<![\p{L}\p{N}$\u20AC\u00A3.,~+])1[0-7]\s?(?:m|f|nb)(?![\p{L}\p{N}])(?!\s*(?:a?rr|mrr|usd|users?|people|views?|visits?|visitors|downloads?|rows?|records|tokens?|customers?|followers?|requests?|dollars?|in\s+(?:a?rr|mrr|debt|funding|profit|revenue|sales)|raised?|round|seed|series|valuation|revenue|budget|exit|ago|read|walk|drive|away|long|wide|tall|high|deep|[/x]))/iu,
  /(?<![\p{L}\p{N}'\u2019])(?:m|f|nb)\s?\/?\s?1[0-7](?![\p{L}\p{N}])(?!\s*(?:chip|pro|max|bolt|screw|mac|laptop))/iu,
  /(?<![\p{L}\p{N}])1[0-7]\s?(?:male|female|boy|girl|guy|kid)(?![\p{L}\p{N}])/iu,
];
const BORN_IN = /\bborn(?: \w+){0,3} (?<year>20\d\d)\b/;
const I_WAS_BORN_IN = /\bi was born(?: \w+){0,3} (?<year>20\d\d)\b/;
const IS_UNDER_18 =
  /\b(?:im|i am)(?: (?:still|only|just|even|yet|quite))* (?:not|under|below|nearly|almost)(?: (?:yet|even|quite|the age of))* 18\b/;
const USERNAME_RULE =
  /throw_?a?_?way|throw_?ra|thraway|burner|anon|incognito|(?<!para|ortho)dox|minor|underage|teen|(?:^|_)alt(?:_|\d|acc|$)|(?:second|temp|fake)_?acc|(?<!\d)1[0-7]_?(?:yo(?![a-z])|y(?:ea)?rs?_?old)/;

function mayBeBornIn(year: number, now: Date): boolean {
  return now.getFullYear() - year <= ADULT_AGE;
}

function isUsernameHidden(username: string, now: Date): boolean {
  const name = username.replace(CAMEL_CASE, "_").replaceAll("-", "_").toLowerCase();
  const years = (name.match(YEAR) ?? []).map(Number);

  return (
    USERNAME_RULE.test(name) ||
    years.some(
      (year) => mayBeBornIn(year, now) && now.getFullYear() - year >= OLDEST_USERNAME_YEARS,
    )
  );
}

function clausesIn(sentence: string): string[] {
  return sentence.split(CLAUSE_ENDS).map((clause) => plainTerms(clause).join(" "));
}

function wordsOf(sentence: string): string {
  return plainTerms(sentence.replaceAll("%", " percent "))
    .join(" ")
    .replace(REDDIT_BOILERPLATE, "");
}

function asksForDistance(sentence: string): boolean {
  const words = wordsOf(sentence);

  return (
    SAID_OF_THEMSELVES.some((rule) => rule.test(words)) ||
    clausesIn(sentence).some((clause) => WANTS_NO_MESSAGE_CLAUSE.some((rule) => rule.test(clause)))
  );
}

function describesDistance(sentence: string, now: Date): boolean {
  const words = wordsOf(sentence);
  const year = BORN_IN.exec(words)?.groups?.["year"];

  return (
    SAID_IN_A_BIO.some((rule) => rule.test(words)) ||
    AGE_AND_SEX.some((rule) => rule.test(sentence)) ||
    (year !== undefined && mayBeBornIn(Number(year), now))
  );
}

function sentencesIn(text: string | null): string[] {
  return (text ?? "").split(SENTENCE_ENDS);
}

// Whether a page says that the person behind it may be under 18.
export function isPageOfMinor(text: string, now: Date = new Date()): boolean {
  return text
    .replace(WHITESPACE, " ")
    .split(SENTENCE_ENDS)
    .map(wordsOf)
    .some((words) => {
      const year = I_WAS_BORN_IN.exec(words)?.groups?.["year"];
      const ownAges = words.replace(OTHER_AGES, "");

      return (
        IS_UNDER_18.test(words) ||
        SAID_ON_A_PAGE.some((rule) => rule.test(ownAges)) ||
        (year !== undefined && mayBeBornIn(Number(year), now))
      );
    });
}

export function mustBeLeftAlone(
  { bios, posts, usernames }: PersonWords,
  now: Date = new Date(),
): boolean {
  const described = bios.flatMap(sentencesIn);

  return (
    usernames.some((username) => isUsernameHidden(username, now)) ||
    [...described, ...posts.flatMap(sentencesIn)].some(asksForDistance) ||
    described.some((sentence) => describesDistance(sentence, now))
  );
}
