"use client";

import { Link, Text } from "@huglead/ui";
import { useConnectContentAccount } from "../../hooks/useConnectContentAccount";
import { useDisconnectContentAccount } from "../../hooks/useDisconnectContentAccount";
import { type ActiveContent, contentPlaces } from "../../lib/content-accounts";
import { Note } from "../Note";
import { ContentAccountRow } from "./ContentAccountRow";

const ADAPTLYPOST_URL = "https://adaptlypost.com";

interface ContentAccountListProps {
  content: ActiveContent;
  organizationId: string;
  problem: string | null;
  storyId?: string;
}

export function ContentAccountList({
  content: { accounts, connecting },
  organizationId,
  problem,
  storyId,
}: Readonly<ContentAccountListProps>) {
  const { connect, leavingFor } = useConnectContentAccount(organizationId, storyId);
  const { mutate: disconnect } = useDisconnectContentAccount(organizationId);
  const mayConnect = connecting === "available";

  return (
    <>
      {problem === null ? null : (
        <Note role="alert" tone="danger">
          {problem}
        </Note>
      )}

      <ul className="flex flex-col gap-4">
        {contentPlaces(accounts).map((place) => (
          <ContentAccountRow
            isLeaving={leavingFor === place.network}
            isLeavingElsewhere={leavingFor !== null && leavingFor !== place.network}
            key={place.network}
            mayConnect={mayConnect}
            onConnect={() => connect(place.network)}
            onDisconnect={disconnect}
            place={place}
          />
        ))}
      </ul>

      {mayConnect ? (
        <Text className="text-pretty text-fg-muted">
          Huglead posts through{" "}
          <Link href={ADAPTLYPOST_URL} rel="noopener noreferrer" target="_blank">
            AdaptlyPost
          </Link>
          , so LinkedIn and X will ask you to allow AdaptlyPost.
        </Text>
      ) : (
        <Text className="text-fg-soft">
          Connecting isn&apos;t available yet. Huglead&apos;s AdaptlyPost key is missing.
        </Text>
      )}
    </>
  );
}
