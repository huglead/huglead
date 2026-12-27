"use client";

import { ProductSettingsPage } from "../product/ProductSettingsPage";
import { MessagesSkeleton } from "./MessagesSkeleton";
import { MessagesTitleInfo } from "./MessagesTitleInfo";
import { MessageStyleSettings } from "./MessageStyleSettings";

export function MessagesPage() {
  return (
    <ProductSettingsPage
      skeleton={<MessagesSkeleton />}
      title="Messages"
      titleInfo={<MessagesTitleInfo />}
    >
      {(section) => <MessageStyleSettings {...section} />}
    </ProductSettingsPage>
  );
}
