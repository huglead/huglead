import { sendOwedCampaignStarts } from "./engine/campaign-starts.js";
import { deleteOldSignals, finishRemovals } from "./engine/cleanup.js";
import { checkContentAccounts } from "./engine/content-accounts/check-accounts.js";
import { finishRemovedContentAccounts } from "./engine/content-accounts/removed-accounts.js";
import { sendDuePosts } from "./engine/content-posts/due-posts.js";
import {
  checkUnconfirmedPosts,
  checkUnsurePosts,
} from "./engine/content-posts/unconfirmed-posts.js";
import { enqueueDigests } from "./engine/digest.js";
import { checkMonitors, dispatchDueQueries } from "./engine/dispatcher.js";
import { checkDomainOrders } from "./engine/domains/check-orders.js";
import { tellAboutChecks } from "./engine/domains/company-check.js";
import { sendLeadsWithoutFacts } from "./engine/leads-without-facts.js";
import { planMissingEvents } from "./engine/missing-events.js";
import { deleteDiscardedPosts, deleteOldNews } from "./engine/news/cleanup.js";
import { finishPaidOnboardings } from "./engine/preview/resume-paid-work.js";
import { refreshStaleLeadKeys } from "./engine/refresh-lead-keys.js";
import {
  replaceDeadSearches,
  replaceRejectedSearches,
  restartClocks,
} from "./engine/replace-searches.js";
import { resumeStoppedSearches } from "./engine/resume-searches.js";
import { endOldAttempts } from "./engine/sending/attempts.js";
import { askForMissedEvents } from "./engine/sending/missed-events.js";
import { finishRemovedAccounts } from "./engine/sending/removed-accounts.js";
import { runSequences } from "./engine/sequences/run-sequences.js";
import { releaseOverdueGrades } from "./engine/signals.js";
import { sendStuckLeads } from "./engine/stuck-leads.js";
import { sendLeadsWithUncheckedLinks } from "./engine/unchecked-links.js";
import { reportError, withErrorScope } from "./lib/error-reporting.js";
import { deleteUnusedOauthClients } from "./lib/oauth-client-cleanup.js";
import { deletedOrganizationService, organizationPlanBillingService } from "./services/index.js";

export const cronExpressions = {
  everyFiveMinutes: "*/5 * * * *",
  everyMorning: "0 7 * * *",
} as const;

interface CronJob {
  name: string;
  run: () => Promise<unknown>;
}

const cronJobs: Record<string, CronJob[]> = {
  [cronExpressions.everyFiveMinutes]: [
    {
      name: "organization-plan-pending-change",
      run: () => organizationPlanBillingService.applyDuePendingChanges(),
    },
    {
      name: "engine-dispatch",
      run: () => dispatchDueQueries(),
    },
    {
      name: "engine-replace-queries",
      run: async () => {
        await replaceDeadSearches();
        await replaceRejectedSearches();
      },
    },
    {
      name: "engine-paid-onboardings",
      run: () => finishPaidOnboardings(),
    },
    {
      name: "engine-lead-limit",
      run: () => resumeStoppedSearches(),
    },
    {
      name: "engine-campaign-starts",
      run: () => sendOwedCampaignStarts(),
    },
    {
      name: "engine-stuck-leads",
      run: () => sendStuckLeads(),
    },
    {
      name: "engine-leads-without-facts",
      run: () => sendLeadsWithoutFacts(),
    },
    {
      name: "engine-unchecked-links",
      run: () => sendLeadsWithUncheckedLinks(),
    },
    {
      name: "engine-stale-lead-keys",
      run: () => refreshStaleLeadKeys(),
    },
    {
      name: "sending-old-attempts",
      run: () => endOldAttempts(),
    },
    {
      name: "sending-missed-events",
      run: () => askForMissedEvents(),
    },
    {
      name: "domain-orders",
      run: () => checkDomainOrders(),
    },
    {
      name: "domain-company-checks",
      run: () => tellAboutChecks(),
    },
    {
      name: "engine-sequences",
      run: () => runSequences(),
    },
    {
      name: "content-removed-accounts",
      run: () => finishRemovedContentAccounts(),
    },
    {
      name: "content-due-posts",
      run: () => sendDuePosts(),
    },
    {
      name: "content-unconfirmed-posts",
      run: () => checkUnconfirmedPosts(),
    },
  ],
  [cronExpressions.everyMorning]: [
    {
      name: "organization-finish-deletions",
      run: () => deletedOrganizationService.finishAll(),
    },
    {
      name: "sending-removed-accounts",
      run: () => finishRemovedAccounts(),
    },
    {
      name: "engine-cleanup",
      run: () => deleteOldSignals(),
    },
    {
      name: "content-accounts-check",
      run: () => checkContentAccounts(),
    },
    {
      name: "content-unsure-posts",
      run: () => checkUnsurePosts(),
    },
    {
      name: "content-cleanup",
      run: async () => {
        await deleteDiscardedPosts();
        await deleteOldNews();
      },
    },
    {
      name: "engine-finish-removals",
      run: () => finishRemovals(),
    },
    {
      name: "engine-restart-clocks",
      run: () => restartClocks(),
    },
    {
      name: "engine-release-grades",
      run: () => releaseOverdueGrades(),
    },
    {
      name: "engine-plan-missing-events",
      run: () => planMissingEvents(),
    },
    {
      name: "engine-check-monitors",
      run: () => checkMonitors(),
    },
    {
      name: "engine-digest",
      run: () => enqueueDigests(),
    },
    {
      name: "oauth-client-cleanup",
      run: () => deleteUnusedOauthClients(),
    },
  ],
};

export async function runCron(cron: string): Promise<void> {
  const jobs = cronJobs[cron];

  if (jobs === undefined) {
    const error = new Error(`No cron jobs registered for "${cron}"`);
    reportError(error, { extra: { cron } });
    throw error;
  }

  const results = await Promise.allSettled(
    jobs.map((job) =>
      withErrorScope(async (scope) => {
        scope.setUser(null);

        try {
          await job.run();
        } catch (err) {
          reportError(err, { extra: { cron, job: job.name } });
          throw err;
        }
      }),
    ),
  );

  const failures = results.flatMap((result) =>
    result.status === "rejected" ? [result.reason] : [],
  );

  if (failures.length > 0) {
    throw new AggregateError(failures, `${failures.length} cron job(s) failed for "${cron}"`);
  }
}
