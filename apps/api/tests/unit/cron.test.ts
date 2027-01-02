import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod";
import { resetCloudflareFakes } from "../helpers/cloudflare-workers.js";

const {
  mockAskForMissedEvents,
  mockCaptureException,
  mockCheckContentAccounts,
  mockCheckMonitors,
  mockCheckUnconfirmedPosts,
  mockCheckUnsurePosts,
  mockDeletedOrganizationService,
  mockDeleteDiscardedPosts,
  mockDeleteOldNews,
  mockDeleteOldSignals,
  mockDeleteUnusedOauthClients,
  mockDispatchDueQueries,
  mockEndOldAttempts,
  mockEnqueueDigests,
  mockFinishPaidOnboardings,
  mockFinishRemovals,
  mockFinishRemovedAccounts,
  mockFinishRemovedContentAccounts,
  mockPlanMissingEvents,
  mockRefreshStaleLeadKeys,
  mockReleaseOverdueGrades,
  mockReplaceDeadSearches,
  mockReplaceRejectedSearches,
  mockRestartClocks,
  mockResumeStoppedSearches,
  mockRunSequences,
  mockSendDuePosts,
  mockSendLeadsWithoutFacts,
  mockSendLeadsWithUncheckedLinks,
  mockSendOwedCampaignStarts,
  mockSendStuckLeads,
  mockOrganizationPlanBillingService,
} = vi.hoisted(() => ({
  mockAskForMissedEvents: vi.fn(async () => undefined),
  mockCaptureException: vi.fn(),
  mockCheckContentAccounts: vi.fn(async () => undefined),
  mockCheckMonitors: vi.fn(async () => undefined),
  mockCheckUnconfirmedPosts: vi.fn(async () => undefined),
  mockCheckUnsurePosts: vi.fn(async () => undefined),
  mockDeletedOrganizationService: { finishAll: vi.fn(async () => undefined) },
  mockDeleteDiscardedPosts: vi.fn(async () => undefined),
  mockDeleteOldNews: vi.fn(async () => undefined),
  mockDeleteOldSignals: vi.fn(async () => undefined),
  mockDeleteUnusedOauthClients: vi.fn(async () => undefined),
  mockDispatchDueQueries: vi.fn(async () => undefined),
  mockEndOldAttempts: vi.fn(async () => undefined),
  mockEnqueueDigests: vi.fn(async () => undefined),
  mockFinishPaidOnboardings: vi.fn(async () => undefined),
  mockFinishRemovals: vi.fn(async () => undefined),
  mockFinishRemovedAccounts: vi.fn(async () => undefined),
  mockFinishRemovedContentAccounts: vi.fn(async () => undefined),
  mockPlanMissingEvents: vi.fn(async () => undefined),
  mockRefreshStaleLeadKeys: vi.fn(async () => undefined),
  mockReleaseOverdueGrades: vi.fn(async () => undefined),
  mockReplaceDeadSearches: vi.fn(async () => undefined),
  mockReplaceRejectedSearches: vi.fn(async () => undefined),
  mockRestartClocks: vi.fn(async () => undefined),
  mockResumeStoppedSearches: vi.fn(async () => undefined),
  mockRunSequences: vi.fn(async () => undefined),
  mockSendDuePosts: vi.fn(async () => undefined),
  mockSendLeadsWithoutFacts: vi.fn(async () => undefined),
  mockSendLeadsWithUncheckedLinks: vi.fn(async () => undefined),
  mockSendOwedCampaignStarts: vi.fn(async () => undefined),
  mockSendStuckLeads: vi.fn(async () => undefined),
  mockOrganizationPlanBillingService: { applyDuePendingChanges: vi.fn(async () => undefined) },
}));

vi.mock("../../src/engine/campaign-starts.js", () => ({
  sendOwedCampaignStarts: mockSendOwedCampaignStarts,
}));
vi.mock("../../src/engine/cleanup.js", () => ({
  deleteOldSignals: mockDeleteOldSignals,
  finishRemovals: mockFinishRemovals,
}));
vi.mock("../../src/engine/content-accounts/check-accounts.js", () => ({
  checkContentAccounts: mockCheckContentAccounts,
}));
vi.mock("../../src/engine/content-accounts/removed-accounts.js", () => ({
  finishRemovedContentAccounts: mockFinishRemovedContentAccounts,
}));
vi.mock("../../src/engine/content-posts/due-posts.js", () => ({
  sendDuePosts: mockSendDuePosts,
}));
vi.mock("../../src/engine/content-posts/unconfirmed-posts.js", () => ({
  checkUnconfirmedPosts: mockCheckUnconfirmedPosts,
  checkUnsurePosts: mockCheckUnsurePosts,
}));
vi.mock("../../src/engine/digest.js", () => ({ enqueueDigests: mockEnqueueDigests }));
vi.mock("../../src/engine/dispatcher.js", () => ({
  checkMonitors: mockCheckMonitors,
  dispatchDueQueries: mockDispatchDueQueries,
}));
vi.mock("../../src/engine/refresh-lead-keys.js", () => ({
  refreshStaleLeadKeys: mockRefreshStaleLeadKeys,
}));
vi.mock("../../src/engine/leads-without-facts.js", () => ({
  sendLeadsWithoutFacts: mockSendLeadsWithoutFacts,
}));
vi.mock("../../src/engine/missing-events.js", () => ({
  planMissingEvents: mockPlanMissingEvents,
}));
vi.mock("../../src/engine/news/cleanup.js", () => ({
  deleteDiscardedPosts: mockDeleteDiscardedPosts,
  deleteOldNews: mockDeleteOldNews,
}));
vi.mock("../../src/engine/preview/resume-paid-work.js", () => ({
  finishPaidOnboardings: mockFinishPaidOnboardings,
}));
vi.mock("../../src/engine/replace-searches.js", () => ({
  replaceDeadSearches: mockReplaceDeadSearches,
  replaceRejectedSearches: mockReplaceRejectedSearches,
  restartClocks: mockRestartClocks,
}));
vi.mock("../../src/engine/resume-searches.js", () => ({
  resumeStoppedSearches: mockResumeStoppedSearches,
}));
vi.mock("../../src/engine/sending/attempts.js", () => ({ endOldAttempts: mockEndOldAttempts }));
vi.mock("../../src/engine/sending/missed-events.js", () => ({
  askForMissedEvents: mockAskForMissedEvents,
}));
vi.mock("../../src/engine/sending/removed-accounts.js", () => ({
  finishRemovedAccounts: mockFinishRemovedAccounts,
}));
vi.mock("../../src/engine/sequences/run-sequences.js", () => ({
  runSequences: mockRunSequences,
}));
vi.mock("../../src/engine/signals.js", () => ({ releaseOverdueGrades: mockReleaseOverdueGrades }));
vi.mock("../../src/engine/stuck-leads.js", () => ({ sendStuckLeads: mockSendStuckLeads }));
vi.mock("../../src/engine/unchecked-links.js", () => ({
  sendLeadsWithUncheckedLinks: mockSendLeadsWithUncheckedLinks,
}));

vi.mock("../../src/lib/oauth-client-cleanup.js", () => ({
  deleteUnusedOauthClients: mockDeleteUnusedOauthClients,
}));

vi.mock("../../src/lib/error-reporting.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/error-reporting.js")>()),
  reportError: mockCaptureException,
}));

vi.mock("../../src/services/index.js", () => ({
  deletedOrganizationService: mockDeletedOrganizationService,
  organizationPlanBillingService: mockOrganizationPlanBillingService,
}));

const { cronExpressions, runCron } = await import("../../src/cron.js");

beforeEach(() => {
  resetCloudflareFakes();
  vi.clearAllMocks();
});

const WranglerTriggersSchema = z.object({
  triggers: z.object({ crons: z.array(z.string()) }),
});

function wranglerCrons(): string[] {
  const configPath = fileURLToPath(new URL("../../wrangler.jsonc", import.meta.url));
  const parsed = ts.parseConfigFileTextToJson(configPath, readFileSync(configPath, "utf8"));

  return WranglerTriggersSchema.parse(parsed.config).triggers.crons;
}

describe("runCron", () => {
  it("has jobs for exactly the cron triggers wrangler.jsonc schedules", () => {
    expect(wranglerCrons().toSorted()).toEqual(Object.values(cronExpressions).toSorted());
  });

  it("applies due plan changes, dispatches and replaces searches, finishes paid onboardings, lifts lead limits, starts campaigns that did not start, refreshes lead names, sends leads without facts or stuck ones again, has the links of Reddit leads checked, ends old logins, asks for missed Unipile events, runs the sequences, removes disconnected accounts to post from, sends due posts and looks at unconfirmed ones every five minutes", async () => {
    await expect(runCron(cronExpressions.everyFiveMinutes)).resolves.toBeUndefined();

    expect(mockOrganizationPlanBillingService.applyDuePendingChanges).toHaveBeenCalledTimes(1);
    expect(mockDispatchDueQueries).toHaveBeenCalledExactlyOnceWith();
    expect(mockReplaceDeadSearches).toHaveBeenCalledExactlyOnceWith();
    expect(mockReplaceRejectedSearches).toHaveBeenCalledExactlyOnceWith();
    expect(mockFinishPaidOnboardings).toHaveBeenCalledExactlyOnceWith();
    expect(mockResumeStoppedSearches).toHaveBeenCalledExactlyOnceWith();
    expect(mockRefreshStaleLeadKeys).toHaveBeenCalledExactlyOnceWith();
    expect(mockSendLeadsWithoutFacts).toHaveBeenCalledExactlyOnceWith();
    expect(mockSendLeadsWithUncheckedLinks).toHaveBeenCalledExactlyOnceWith();
    expect(mockSendOwedCampaignStarts).toHaveBeenCalledExactlyOnceWith();
    expect(mockSendStuckLeads).toHaveBeenCalledExactlyOnceWith();
    expect(mockEndOldAttempts).toHaveBeenCalledExactlyOnceWith();
    expect(mockAskForMissedEvents).toHaveBeenCalledExactlyOnceWith();
    expect(mockRunSequences).toHaveBeenCalledExactlyOnceWith();
    expect(mockFinishRemovedContentAccounts).toHaveBeenCalledExactlyOnceWith();
    expect(mockSendDuePosts).toHaveBeenCalledExactlyOnceWith();
    expect(mockCheckUnconfirmedPosts).toHaveBeenCalledExactlyOnceWith();
    expect(mockCheckUnsurePosts).not.toHaveBeenCalled();
    expect(mockCheckContentAccounts).not.toHaveBeenCalled();
    expect(mockFinishRemovedAccounts).not.toHaveBeenCalled();
    expect(mockDeleteOldSignals).not.toHaveBeenCalled();
    expect(mockCheckMonitors).not.toHaveBeenCalled();
  });

  it("runs every other daily job at 07:00 UTC even when the cleanup fails, and reports it", async () => {
    const err = new Error("cleanup failed");
    mockDeleteOldSignals.mockRejectedValueOnce(err);

    await expect(runCron("0 7 * * *")).rejects.toThrow(AggregateError);

    expect(mockCaptureException).toHaveBeenCalledExactlyOnceWith(err, {
      extra: { cron: "0 7 * * *", job: "engine-cleanup" },
    });
    expect(mockDeleteDiscardedPosts).toHaveBeenCalledExactlyOnceWith();
    expect(mockDeleteOldNews).toHaveBeenCalledExactlyOnceWith();
    expect(mockCheckContentAccounts).toHaveBeenCalledExactlyOnceWith();
    expect(mockCheckUnsurePosts).toHaveBeenCalledExactlyOnceWith();
    expect(mockFinishRemovals).toHaveBeenCalledExactlyOnceWith();
    expect(mockRestartClocks).toHaveBeenCalledExactlyOnceWith();
    expect(mockReleaseOverdueGrades).toHaveBeenCalledExactlyOnceWith();
    expect(mockPlanMissingEvents).toHaveBeenCalledExactlyOnceWith();
    expect(mockCheckMonitors).toHaveBeenCalledExactlyOnceWith();
    expect(mockEnqueueDigests).toHaveBeenCalledExactlyOnceWith();
    expect(mockDeleteUnusedOauthClients).toHaveBeenCalledExactlyOnceWith();
    expect(mockDeletedOrganizationService.finishAll).toHaveBeenCalledExactlyOnceWith();
    expect(mockFinishRemovedAccounts).toHaveBeenCalledExactlyOnceWith();
    expect(mockDispatchDueQueries).not.toHaveBeenCalled();
  });

  it("reports a failed job, runs the others and rejects with every failure", async () => {
    const err = new Error("pending change failed");
    mockOrganizationPlanBillingService.applyDuePendingChanges.mockRejectedValueOnce(err);

    await expect(runCron(cronExpressions.everyFiveMinutes)).rejects.toThrow(AggregateError);

    expect(mockCaptureException).toHaveBeenCalledWith(err, {
      extra: { cron: cronExpressions.everyFiveMinutes, job: "organization-plan-pending-change" },
    });
    expect(mockDispatchDueQueries).toHaveBeenCalledTimes(1);
  });

  it("reports a trigger that no job is registered for", async () => {
    await expect(runCron("13 4 * * *")).rejects.toThrow('No cron jobs registered for "13 4 * * *"');

    expect(mockCaptureException).toHaveBeenCalledWith(expect.any(Error), {
      extra: { cron: "13 4 * * *" },
    });
    expect(mockOrganizationPlanBillingService.applyDuePendingChanges).not.toHaveBeenCalled();
  });
});
