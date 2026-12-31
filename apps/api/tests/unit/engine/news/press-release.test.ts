import { describe, expect, it } from "vitest";
import { isPressRelease } from "../../../../src/engine/news/press-release.js";

describe("isPressRelease", () => {
  it.each([
    "New tool for clinics.Springfield, Dec. 24, 2026 (GLOBE NEWSWIRE) -- Orbit Ltd has launched it",
    "LONDON, Dec. 29, 2026 /PRNewswire/ -- Orbit today announced a clock",
    "LONDON, Dec. 29, 2026 /PRNewswire-PRWeb/ -- Orbit today announced a clock",
    "SAN FRANCISCO--(BUSINESS WIRE)--Orbit today announced a clock",
    "San Francisco--(Business Wire)--Orbit today announced a clock",
    "SPRINGFIELD, TX / ACCESS Newswire / December 29, 2026 / By the end of 2027",
    "LONDON, UNITED KINGDOM, December 29, 2026 /EINPresswire.com/ -- Orbit launched a clock",
    "Toronto, Ontario--(Newsfile Corp. - December 29, 2026) - Orbit launched a clock",
    "They plan, test and ship clocks. Orbit via EZ Newswire",
    "They plan, test and ship clocks.\nOrbit via PR Newswire View the original",
    "They plan, test and ship clocks. Media Contact Ada Example Orbit",
    "They plan, test and ship clocks.\nMEDIA CONTACTS: Ada Example",
    "They plan, test and ship clocks. Orbit SOURCE: Orbit",
    "They plan, test and ship clocks.\nSOURCE: Orbit via EZ Newswire\nView the original on it",
    "They plan, test and ship clocks. Orbit via ACCESSWIRE",
    "SPRINGFIELD, TX / ACCESSWIRE / December 29, 2026 / By the end of 2027",
    "LONDON, Dec. 29, 2026 (GlobeNewswire) -- Orbit has launched a clock",
  ])("knows %j", (description) => {
    expect(isPressRelease(description)).toBe(true);
  });

  it.each([
    "",
    "Business Wire's owner was sold for two billion dollars on Monday.",
    "PR Newswire and GlobeNewswire both raised their prices, a survey says.",
    "The company named its new chief via Business Wire on Monday, then took the post down.",
    "The media contact didn't answer. A source: the company is for sale.",
    "Source: The Ledger. Photo: Orbit",
    "OPEN SOURCE: how a hobby became an industry",
    "Rents rose 4% in May.\nSOURCE: Bureau of Labor Statistics\nEconomists had expected 3%.",
    "The deal was announced on ACCESSWIRE late on Monday, two people familiar with it said.",
    "It opens in March, according to a statement (Business Wire) – and investors cheered",
    `Media Contacts, a tool for newsrooms, was sold on Monday. ${"Its owner said little. ".repeat(20)}`,
  ])("keeps %j", (description) => {
    expect(isPressRelease(description)).toBe(false);
  });
});
