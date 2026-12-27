import { type TargetCountry, targetCountries } from "@huglead/shared/constants";
import { plainKey } from "./plain-key.js";

const ALIASES: Readonly<Record<string, readonly string[]>> = {
  AE: ["UAE", "U.A.E."],
  AT: ["Österreich"],
  BA: ["Bosnia", "Bosnia-Herzegovina"],
  BE: ["Belgie", "Belgique"],
  BN: ["Brunei Darussalam"],
  BR: ["Brasil"],
  BS: ["The Bahamas"],
  CD: ["DR Congo", "DRC", "Congo-Kinshasa"],
  CG: ["Congo-Brazzaville"],
  CH: ["Schweiz", "Suisse", "Svizzera"],
  CI: ["Cote d'Ivoire", "Cote d Ivoire"],
  CN: ["PRC", "Mainland China", "People's Republic of China"],
  CV: ["Cabo Verde"],
  CZ: ["Czech Republic"],
  DE: ["Deutschland"],
  DK: ["Danmark"],
  ES: ["España"],
  FI: ["Suomi"],
  GB: ["UK", "U.K.", "Great Britain", "England", "Scotland", "Wales", "Northern Ireland"],
  GM: ["The Gambia"],
  HK: ["Hong Kong SAR", "Hong Kong SAR China"],
  IE: ["Republic of Ireland"],
  IT: ["Italia"],
  KR: ["Korea", "Republic of Korea"],
  LA: ["Lao PDR"],
  MD: ["Republic of Moldova"],
  MM: ["Burma"],
  MX: ["México"],
  NL: ["The Netherlands", "Nederland", "Holland"],
  NO: ["Norge"],
  PH: ["The Philippines"],
  PL: ["Polska"],
  PS: ["State of Palestine", "Palestinian Territories", "Palestinian Territory"],
  RU: ["Russian Federation"],
  SE: ["Sverige"],
  SK: ["Slovak Republic"],
  SY: ["Syrian Arab Republic"],
  SZ: ["Swaziland"],
  TL: ["East Timor"],
  TR: ["Türkiye"],
  US: ["USA", "U.S.", "U.S.A.", "United States of America", "The United States"],
  VA: ["Holy See", "Vatican"],
  VN: ["Viet Nam"],
};

const NAMED_LIKE_A_CITY: ReadonlySet<string> = new Set([
  "DJ",
  "GT",
  "HK",
  "KW",
  "LU",
  "MC",
  "MX",
  "PA",
  "SG",
  "SM",
  "VA",
]);
const UNCLEAR_NAMES: ReadonlySet<string> = new Set(["georgia", "niger"]);
const PART_OF: ReadonlyMap<string, string> = new Map([
  ["HK", "CN"],
  ["PR", "US"],
]);

function codeSet(codes: string): ReadonlySet<string> {
  return new Set(codes.split(" "));
}

const REGION_CODES: ReadonlyMap<string, ReadonlySet<string>> = new Map([
  ["AU", codeSet("ACT NSW NT QLD SA TAS VIC WA")],
  [
    "BR",
    codeSet("AC AL AM AP BA CE DF ES GO MA MG MS MT PA PB PE PI PR RJ RN RO RR RS SC SE SP TO"),
  ],
  ["CA", codeSet("AB BC MB NB NL NS NT NU ON PE QC SK YT")],
  ["CH", codeSet("AG AI AR BE BL BS FR GE GL GR JU LU NE NW OW SG SH SO SZ TG TI UR VD VS ZG ZH")],
  [
    "CN",
    codeSet(
      "AH BJ CQ FJ GD GS GX GZ HA HB HE HI HL HN JL JS JX LN NM NX QH SC SD SH SN SX TJ XJ XZ YN ZJ",
    ),
  ],
  ["DE", codeSet("BB BE BW BY HB HE HH MV NI NW RP SH SL SN ST TH")],
  [
    "IN",
    codeSet(
      "AN AP AR AS BR CG CH CT DD DH DL DN GA GJ HP HR JH JK KA KL LA LD MH ML MN MP MZ NL OD OR " +
        "PB PY RJ SK TG TN TR TS UK UP UT WB",
    ),
  ],
  [
    "IT",
    codeSet(
      "AG AL AN AO AP AQ AR AT AV BA BG BI BL BN BO BR BS BT BZ CA CB CE CH CL CN CO CR CS CT CZ " +
        "EN FC FE FG FI FM FR GE GO GR IM IS KR LC LE LI LO LT LU MB MC ME MI MN MO MS MT NA NO " +
        "NU OG OR OT PA PC PD PE PG PI PN PO PR PT PU PV PZ RA RC RE RG RI RM RN RO SA SI SO SP " +
        "SR SS SU SV TA TE TN TO TP TR TS TV UD VA VB VC VE VI VR VS VT VV",
    ),
  ],
  ["NL", codeSet("DR FL FR GE GR LI NB NH OV UT ZE ZH")],
  [
    "US",
    codeSet(
      "AK AL AR AZ CA CO CT DC DE FL GA HI IA ID IL IN KS KY LA MA MD ME MI MN MO MS MT NC ND NE " +
        "NH NJ NM NV NY OH OK OR PA PR RI SC SD TN TX UT VA VT WA WI WV WY",
    ),
  ],
  ["ZA", codeSet("EC FS GP KZN LP MP NC NL NW WC")],
]);
const SHARED_CODES: ReadonlySet<string> = new Set(
  [...REGION_CODES.values()].flatMap((codes) => [...codes]),
);
const COUNTRIES_WRITTEN_AS_STATES = ["CA", "US"];

const THREE_LETTER_CODES: ReadonlyMap<string, string> = new Map(
  (
    "AD:AND AE:ARE AF:AFG AG:ATG AL:ALB AM:ARM AO:AGO AR:ARG AT:AUT AU:AUS AZ:AZE BA:BIH " +
    "BB:BRB BD:BGD BE:BEL BF:BFA BG:BGR BH:BHR BI:BDI BJ:BEN BN:BRN BO:BOL BR:BRA BS:BHS " +
    "BT:BTN BW:BWA BY:BLR BZ:BLZ CA:CAN CD:COD CF:CAF CG:COG CH:CHE CI:CIV CL:CHL CM:CMR " +
    "CN:CHN CO:COL CR:CRI CU:CUB CV:CPV CY:CYP CZ:CZE DE:DEU DJ:DJI DK:DNK DM:DMA DO:DOM " +
    "DZ:DZA EC:ECU EE:EST EG:EGY ER:ERI ES:ESP ET:ETH FI:FIN FJ:FJI FM:FSM FR:FRA GA:GAB " +
    "GB:GBR GD:GRD GE:GEO GH:GHA GM:GMB GN:GIN GQ:GNQ GR:GRC GT:GTM GW:GNB GY:GUY HK:HKG " +
    "HN:HND HR:HRV HT:HTI HU:HUN ID:IDN IE:IRL IL:ISR IN:IND IQ:IRQ IR:IRN IS:ISL IT:ITA " +
    "JM:JAM JO:JOR JP:JPN KE:KEN KG:KGZ KH:KHM KI:KIR KM:COM KN:KNA KP:PRK KR:KOR KW:KWT " +
    "KZ:KAZ LA:LAO LB:LBN LC:LCA LI:LIE LK:LKA LR:LBR LS:LSO LT:LTU LU:LUX LV:LVA LY:LBY " +
    "MA:MAR MC:MCO MD:MDA ME:MNE MG:MDG MH:MHL MK:MKD ML:MLI MM:MMR MN:MNG MR:MRT MT:MLT " +
    "MU:MUS MV:MDV MW:MWI MX:MEX MY:MYS MZ:MOZ NA:NAM NE:NER NG:NGA NI:NIC NL:NLD NO:NOR " +
    "NP:NPL NR:NRU NZ:NZL OM:OMN PA:PAN PE:PER PG:PNG PH:PHL PK:PAK PL:POL PR:PRI PS:PSE " +
    "PT:PRT PW:PLW PY:PRY QA:QAT RO:ROU RS:SRB RU:RUS RW:RWA SA:SAU SB:SLB SC:SYC SD:SDN " +
    "SE:SWE SG:SGP SI:SVN SK:SVK SL:SLE SM:SMR SN:SEN SO:SOM SR:SUR SS:SSD ST:STP SV:SLV " +
    "SY:SYR SZ:SWZ TD:TCD TG:TGO TH:THA TJ:TJK TL:TLS TM:TKM TN:TUN TO:TON TR:TUR TT:TTO " +
    "TV:TUV TW:TWN TZ:TZA UA:UKR UG:UGA US:USA UY:URY UZ:UZB VA:VAT VC:VCT VE:VEN VN:VNM " +
    "VU:VUT WS:WSM XK:XKX YE:YEM ZA:ZAF ZM:ZMB ZW:ZWE"
  )
    .split(" ")
    .map((pair) => pair.split(":"))
    .map(([code = "", longCode = ""]): [string, string] => [longCode, code]),
);

const SEVERAL_PLACES = /[;|/•·>→]/;
const CODE = /^[A-Z]{2}$/;

const countriesByCode = new Map(targetCountries.map((country) => [country.code, country]));
const codesByName = new Map(
  targetCountries.flatMap(({ code, name }) =>
    [name, ...(ALIASES[code] ?? [])].map((alias) => [plainKey(alias), code] as const),
  ),
);

function countryOfCode(text: string): string | null {
  const code = text.trim().toUpperCase();
  return countriesByCode.has(code) ? code : (THREE_LETTER_CODES.get(code) ?? null);
}

export function countryOfName(text: string): string | null {
  const name = plainKey(text);
  return UNCLEAR_NAMES.has(name) ? null : (codesByName.get(name) ?? null);
}

export function countryOfField(text: string | null): string | null {
  return countryOfCode(text ?? "") ?? countryOfName(text ?? "");
}

function isRegionOf(region: string, country: string): boolean {
  return REGION_CODES.get(country)?.has(region) ?? false;
}

function areTwoStates(region: string, end: string): boolean {
  return COUNTRIES_WRITTEN_AS_STATES.some(
    (country) => isRegionOf(region, country) && isRegionOf(end, country),
  );
}

function confirmsCountry(previous: string, end: string): boolean {
  return (
    countryOfName(previous) === end ||
    PART_OF.get(previous) === end ||
    (isRegionOf(previous, end) && !areTwoStates(previous, end))
  );
}

function countryOfEnd(end: string, previous: string): string | null {
  if (!CODE.test(end) || !countriesByCode.has(end)) {
    return countryOfName(end);
  }

  return !SHARED_CODES.has(end) || confirmsCountry(previous, end) ? end : null;
}

export function countryOfPlace(text: string | null): string | null {
  const place = text ?? "";

  if (SEVERAL_PLACES.test(place)) {
    return null;
  }

  const parts = place
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part !== "");
  const [end = "", ...before] = parts.toReversed();
  const [previous = ""] = before;
  const country = countryOfEnd(end, previous);

  if (country === null) {
    return null;
  }

  const named = before.map((part) => (PART_OF.get(part) === country ? part : countryOfName(part)));
  const others = new Set(named.flatMap((code) => (code === null || code === country ? [] : code)));
  const [exact = country] = others;
  const isOneCountry = others.size <= 1 && [exact, PART_OF.get(exact)].includes(country);
  const cities = named.filter((code) => code === null);

  return isOneCountry && (cities.length <= 1 || !NAMED_LIKE_A_CITY.has(exact)) ? exact : null;
}

export function countryName(country: string): string {
  return countriesByCode.get(countryOfCode(country) ?? "")?.name ?? country;
}

export function countriesIn(location: string): TargetCountry[] {
  return targetCountries.filter(({ name, region }) => name === location || region === location);
}

export function isTargetedCountry(country: string, locations: readonly string[]): boolean {
  const targeted = locations.flatMap((location) => countriesIn(location).map(({ code }) => code));
  const whole = PART_OF.get(country) ?? country;

  return targeted.includes(country) || targeted.includes(whole);
}
