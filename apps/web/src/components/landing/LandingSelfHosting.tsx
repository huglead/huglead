import { GITHUB_REPOSITORY_URL } from "@huglead/shared/constants";
import { Button, cn, GitHubLogo, Heading, Text } from "@huglead/ui";
import { LANDING_SELF_HOSTING } from "../../content/marketing-copy";
import { licenseEmailHref } from "../../lib/license-email";

export function LandingSelfHosting() {
  const { detail, emailLabel, githubLabel, heading } = LANDING_SELF_HOSTING;

  return (
    <div
      className={cn(
        "mx-auto mt-4 flex max-w-124.5 flex-col gap-5 rounded-landing-panel bg-bg/56 p-6",
        "inset-ring inset-ring-glass/55 max-[22.5rem]:p-5 sm:mt-6 sm:rounded-landing-tile",
        "sm:px-12 sm:py-8 landing-panel:max-w-249 landing-panel:flex-row landing-panel:items-center",
        "landing-panel:justify-between landing-panel:gap-12",
      )}
    >
      <div className="landing-panel:max-w-130">
        <Heading className="text-xl/6.75 font-normal tracking-landing-quote" level={3}>
          {heading}
        </Heading>
        <Text
          className={cn(
            "mt-1.5 text-card/5.75 tracking-landing-ui text-pretty text-landing-fg-sky",
            "sm:text-base/6",
          )}
        >
          {detail}
        </Text>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row landing-panel:shrink-0">
        <Button
          color="neutral"
          href={GITHUB_REPOSITORY_URL}
          rel="noopener"
          size="marketing"
          target="_blank"
          variant="marketing"
        >
          <GitHubLogo className="size-4.5" />
          {githubLabel}
        </Button>
        <Button color="neutral" href={licenseEmailHref} size="marketing" variant="marketing">
          {emailLabel}
        </Button>
      </div>
    </div>
  );
}
