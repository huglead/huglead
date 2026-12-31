"use client";

import { Fragment, type ReactNode } from "react";
import { Note } from "../../Note";
import { AppPage } from "../../shell/AppPage";
import { ProductGate, type ProductSection } from "./ProductGate";

interface ProductSettingsPageProps {
  breadcrumb?: ReactNode;
  children: (section: ProductSection) => ReactNode;
  skeleton: ReactNode;
  title: string;
  titleInfo?: ReactNode;
  toolbar?: ReactNode;
}

export function ProductSettingsPage({
  breadcrumb,
  children,
  skeleton,
  title,
  titleInfo,
  toolbar,
}: Readonly<ProductSettingsPageProps>) {
  const frame = (content: ReactNode) => (
    <AppPage capped title={title} titleInfo={titleInfo} toolbar={breadcrumb}>
      {content}
    </AppPage>
  );

  return (
    <ProductGate frame={frame} skeleton={frame(skeleton)}>
      {(section) => (
        <AppPage capped title={title} titleInfo={titleInfo} toolbar={breadcrumb ?? toolbar}>
          <div className="flex flex-col gap-3.5">
            {section.canManage ? null : (
              <Note tone="neutral">Only owners and admins can change these settings.</Note>
            )}
            {section.isLapsed ? (
              <Note tone="neutral">
                Changes are kept here and start when your plan is active again.
              </Note>
            ) : null}
            <Fragment key={section.organizationId}>{children(section)}</Fragment>
          </div>
        </AppPage>
      )}
    </ProductGate>
  );
}
