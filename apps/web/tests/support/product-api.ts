import { errors, httpStatus, queryKeys, time } from "@huglead/shared/constants";
import {
  ProductSchema,
  type CampaignDto,
  type CampaignListDto,
  type CompanyLogoAnswerDto,
  type LeadUsageDto,
  type ProductDto,
} from "@huglead/shared/dtos";
import { UpdateProductBodySchema, type UpdateProductBody } from "@huglead/shared/validators";
import { QueryClient, QueryClientProvider, skipToken, useQuery } from "@tanstack/react-query";
import { act, createElement, type ReactNode } from "react";
import { SessionViewerContext, type SessionViewer } from "../../src/hooks/useSessionUser";
import { ApiClientProvider } from "../../src/providers/ApiClientProvider";
import { campaignOf } from "./product-fixture";

export const ORGANIZATION_ID = "0c9f3f58-3d5a-4b8e-9d0b-6f0c2a5b7e21";

const SIGNED_OUT: SessionViewer = { signOut: () => Promise.resolve(), user: null };

interface ProductCall {
  body: unknown;
  campaignId?: string;
  name: string;
}

interface ProductApiProviderProps {
  children: ReactNode;
}

export type Answer = (
  body: unknown,
  search: URLSearchParams,
  stored: ProductDto | null,
  pathname?: string,
) => Promise<unknown>;

const READ = "GET product";
const SAVE = "PATCH product";
const READ_CAMPAIGNS = "GET campaigns";
const SAVE_CAMPAIGN = "PATCH campaign";
const READ_USAGE = "GET lead-usage";
const READ_LOGO = "GET logo";
const NO_LOGO: CompanyLogoAnswerDto = { logoUrl: null, status: "found" };
const NO_LIMIT: LeadUsageDto = { found: 0, license: null, limit: null };

function withSave(stored: ProductDto | null, body: unknown): ProductDto {
  const { ownAccounts, ...changes } = UpdateProductBodySchema.parse(body);
  return ProductSchema.parse({
    ...stored,
    ...changes,
    ownAccounts: { ...stored?.ownAccounts, ...ownAccounts },
  });
}

function isStored(data: unknown): data is object {
  return typeof data === "object" && data !== null;
}

export const readStored: Answer = (_body, _search, stored) => Promise.resolve(stored);

export const storeChanges: Answer = (body, _search, stored) =>
  Promise.resolve(withSave(stored, body));

export function refusal(
  message: string,
  status: number = httpStatus.UNPROCESSABLE_CONTENT,
): Response {
  return Response.json({ message, success: false }, { status });
}

function isOutdated(search: URLSearchParams, version: number): boolean {
  const seen = search.get("version");
  return seen !== null && seen !== String(version);
}

export function createProductApi(
  product: ProductDto | null,
  answers: Readonly<Record<string, Answer>>,
  saveMs = 0,
  others: readonly CampaignDto[] = [],
) {
  const calls: ProductCall[] = [];
  const reads = { count: 0 };
  let stored = product;
  let version = 0;
  let otherCampaigns = others;
  const storeNext = (next: ProductDto) => {
    stored = next;
    version += 1;
  };
  const listCampaigns = (): CampaignListDto => ({
    activeLimit: 2,
    campaigns: stored === null ? [] : [campaignOf(stored, { version }), ...otherCampaigns],
  });
  const storeCampaign = (campaignId: string | undefined, next: ProductDto) => {
    if (campaignId === stored?.id) {
      storeNext(next);
    } else {
      otherCampaigns = otherCampaigns.map((campaign) =>
        campaign.id === campaignId
          ? campaignOf(next, {
              name: campaign.name,
              state: campaign.state,
              version: campaign.version + 1,
            })
          : campaign,
      );
    }
  };
  const productWith = (campaignId: string | undefined): ProductDto | null => {
    const campaign = otherCampaigns.find(({ id }) => id === campaignId);
    return stored === null || campaign === undefined ? stored : { ...stored, ...campaign };
  };
  const versionOf = (campaignId: string | undefined): number =>
    otherCampaigns.find(({ id }) => id === campaignId)?.version ?? version;
  const queryKey = queryKeys.organizationProduct(ORGANIZATION_ID);
  const campaignsKey = queryKeys.organizationCampaigns(ORGANIZATION_ID);
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { staleTime: time.ONE_MINUTE } },
  });
  queryClient.setQueryData(queryKey, product);

  if (answers[READ_CAMPAIGNS] === undefined) {
    queryClient.setQueryData(campaignsKey, listCampaigns());
  }

  const answerCall: typeof fetch = async (input, init) => {
    const { pathname, searchParams } = new URL(input instanceof Request ? input.url : input);
    const campaignId = /\/campaigns\/([^/]+)$/.exec(pathname)?.[1];
    const target = campaignId === undefined ? pathname.split("/").at(-1) : "campaign";
    const name = `${init?.method ?? "GET"} ${target ?? ""}`;
    const isSave = name === SAVE || name === SAVE_CAMPAIGN;
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;

    if (name === READ_USAGE && answers[name] === undefined) {
      return Response.json({ data: NO_LIMIT, success: true });
    }

    if (name === READ_LOGO && answers[name] === undefined) {
      return Response.json({ data: NO_LOGO, success: true });
    }

    if (name === READ_CAMPAIGNS && answers[name] === undefined) {
      reads.count += 1;
      return Response.json({ data: listCampaigns(), success: true });
    }

    if (name === READ) {
      reads.count += 1;
    } else {
      calls.push({ body, name, ...(campaignId !== undefined && { campaignId }) });
    }

    if (isSave && saveMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, saveMs));
    }

    if (isSave && isOutdated(searchParams, versionOf(campaignId))) {
      return refusal(errors.PRODUCT_CHANGED, httpStatus.PRECONDITION_FAILED);
    }

    const versionRead = version;
    const answer = answers[name] ?? (name === READ ? readStored : undefined);
    const data = await answer?.(body, searchParams, productWith(campaignId), pathname);

    if (data instanceof Response) {
      return data;
    }

    if (name === SAVE && data !== undefined) {
      storeNext(ProductSchema.parse(data));
      return Response.json({ data: { ...stored, version }, success: true });
    }

    if (name === SAVE_CAMPAIGN && data !== undefined) {
      storeCampaign(campaignId, ProductSchema.parse(data));
      const saved = listCampaigns().campaigns.find(({ id }) => id === campaignId);
      return Response.json({ data: saved, success: true });
    }

    if (name === READ && isStored(data)) {
      return Response.json({ data: { ...data, version: versionRead }, success: true });
    }

    return data === undefined
      ? Response.json(
          { error: "Internal error", success: false },
          { status: httpStatus.INTERNAL_SERVER_ERROR },
        )
      : Response.json({ data, success: true });
  };

  return {
    calls,
    campaign: (campaignId: string) =>
      listCampaigns().campaigns.find(({ id }) => id === campaignId) ?? null,
    editCampaignElsewhere: (campaignId: string, changes: UpdateProductBody) => {
      storeCampaign(campaignId, withSave(productWith(campaignId), changes));
    },
    editElsewhere: (changes: UpdateProductBody) => {
      storeNext(withSave(stored, changes));
    },
    names: () => calls.map(({ name }) => name),
    Provider: ({ children }: Readonly<ProductApiProviderProps>) =>
      createElement(
        QueryClientProvider,
        { client: queryClient },
        createElement(
          SessionViewerContext,
          { value: SIGNED_OUT },
          createElement(ApiClientProvider, { children, fetch: answerCall }),
        ),
      ),
    reads,
    saves: () =>
      calls.filter(({ name }) => name === SAVE || name === SAVE_CAMPAIGN).map(({ body }) => body),
    store: (next: ProductDto) =>
      act(async () => {
        storeNext(next);
        queryClient.setQueryData(queryKey, next);
        queryClient.setQueryData(campaignsKey, listCampaigns());
        await new Promise((resolve) => setTimeout(resolve));
      }),
    stored: () => stored,
  };
}

export function useStoredCampaign(): CampaignDto | null {
  const { data } = useQuery<CampaignListDto>({
    queryFn: skipToken,
    queryKey: queryKeys.organizationCampaigns(ORGANIZATION_ID),
  });

  return data?.campaigns[0] ?? null;
}

export function useStoredProduct(): ProductDto | null {
  const { data } = useQuery<ProductDto>({
    queryFn: skipToken,
    queryKey: queryKeys.organizationProduct(ORGANIZATION_ID),
  });

  return data ?? null;
}
