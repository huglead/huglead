export function termSet(terms: string): ReadonlySet<string> {
  return new Set(terms.split(" "));
}

const JOB_TITLE_TERMS = termSet(
  "account administrator advisor ai and architecture art assistant b2b backend brand business " +
    "buyer channel client cloud co commercial communications community consultant content controller " +
    "coordinator copywriter counsel creative creator customer data deputy development devops " +
    "devrel digital editor enablement enterprise event events experience field finance financial " +
    "founding frontend full fullstack general global go group hr human information " +
    "infrastructure innovation inside insights it joint junior jr key learning legal lifecycle " +
    "machine managing market media ml mobile national of office officer operating organic paid " +
    "partnership partnerships people performance planner planning platform pr principal " +
    "procurement producer program programme project qa quality regional relations reliability " +
    "research resources revenue sales security senior seo site social software solutions sr " +
    "stack staff strategic strategist strategy supply systems talent technical technology test " +
    "the to transformation ui ux user visual web",
);
export const TITLE_TERMS = termSet(
  "founder cofounder owner partner president vp svp evp chief ceo cto coo cfo cmo cpo cro ciso " +
    "head director manager lead engineer developer designer architect analyst scientist " +
    "researcher specialist associate representative rep executive recruiter marketer writer " +
    "advocate intern ae sdr bdr csm pm",
);
export const JOB_NOUNS = termSet(
  "administrator assistant buyer consultant controller coordinator copywriter counsel editor " +
    "officer planner producer strategist",
);
const FUNCTION_NAMES = termSet(
  "sales marketing product growth engineering design support success operations ops finance",
);
const FUNCTION_TERMS = new Set([...FUNCTION_NAMES, ...termSet("work works working now currently")]);
export const NO_JOB_TERMS = termSet(
  "about aspiring at coach coaching for help helping helps i mentor open retired seeking speaker student to we",
);
export const NO_EMPLOYER_TERMS = termSet(
  "adviser advisor author b2b b2c board coach confidential consultant creator entrepreneur " +
    "freelance freelancer host investor member mentor saas self speaker startup startups stealth " +
    "various",
);
export const FOUNDERS = termSet("founder cofounder");
export const COMPANY_HEADS = new Set([
  ...FOUNDERS,
  ...termSet("owner ceo cto coo cfo cmo cpo cro ciso officer"),
]);
export const COMPANY_HEAD_TERMS = new Set([
  ...COMPANY_HEADS,
  ...termSet("and business chief co executive"),
]);
export const NO_EMPLOYER_NAMES = new Set(["all costs", "heart", "home", "large", "night", "scale"]);
// What often follows a title and a comma without being a company: "Product Manager, Remote".
export const AFTER_TITLE_TERMS = termSet(
  "ads education energy fintech healthcare hybrid international media onsite outreach payments " +
    "remote retail worldwide",
);

export function isWorkTerm(term: string): boolean {
  return TITLE_TERMS.has(term) || FUNCTION_TERMS.has(term);
}

export function isTitleTerm(term: string): boolean {
  return TITLE_TERMS.has(term) || JOB_TITLE_TERMS.has(term) || FUNCTION_NAMES.has(term);
}

/** Somebody's role, such as "manager", and not what it is about, such as "sales". */
export function isRoleTerm(term: string): boolean {
  return TITLE_TERMS.has(term) || JOB_NOUNS.has(term);
}
