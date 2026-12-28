import { errors, httpStatus, queryKeys, time } from "@huglead/shared/constants";
import { ProductSchema, type LeadUsageDto, type ProductDto } from "@huglead/shared/dtos";
import { UpdateProductBodySchema, type UpdateProductBody } from "@huglead/shared/validators";
import { QueryClient, QueryClientProvider, skipToken, useQuery } from "@tanstack/react-query";
import { act, createElement, type ReactNode } from "react";
import { SessionViewerContext, type SessionViewer } from "../../src/hooks/useSessionUser";
import { ApiClientProvider } from "../../src/providers/ApiClientProvider";

export const ORGANIZATION_ID = "0c9f3f58-3d5a-4b8e-9d0b-6f0c2a5b7e21";

const SIGNED_OUT: SessionViewer = { signOut: () => Promise.resolve(), user: null };

interface ProductCall {
  body: unknown;
  name: string;
}

interface ProductApiProviderProps {
  children: ReactNode;
}

type Answer = (
  body: unknown,
  search: URLSearchParams,
  stored: ProductDto | null,
) => Promise<unknown>;

const READ = "GET product";
const SAVE = "PATCH product";
const READ_USAGE = "GET lead-usage";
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
) {
  const calls: ProductCall[] = [];
  const reads = { count: 0 };
  let stored = product;
  let version = 0;
  const storeNext = (next: ProductDto) => {
    stored = next;
    version += 1;
  };
  const queryKey = queryKeys.organizationProduct(ORGANIZATION_ID);
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false }, queries: { staleTime: time.ONE_MINUTE } },
  });
  queryClient.setQueryData(queryKey, product);

  const answerCall: typeof fetch = async (input, init) => {
    const { pathname, searchParams } = new URL(input instanceof Request ? input.url : input);
    const name = `${init?.method ?? "GET"} ${pathname.split("/").at(-1) ?? ""}`;
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;

    if (name === READ_USAGE && answers[name] === undefined) {
      return Response.json({ data: NO_LIMIT, success: true });
    }

    if (name === READ) {
      reads.count += 1;
    } else {
      calls.push({ body, name });
    }

    if (name === SAVE && saveMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, saveMs));
    }

    if (name === SAVE && isOutdated(searchParams, version)) {
      return refusal(errors.PRODUCT_CHANGED, httpStatus.PRECONDITION_FAILED);
    }

    const versionRead = version;
    const answer = answers[name] ?? (name === READ ? readStored : undefined);
    const data = await answer?.(body, searchParams, stored);

    if (data instanceof Response) {
      return data;
    }

    if (name === SAVE && data !== undefined) {
      storeNext(ProductSchema.parse(data));
      return Response.json({ data: { ...stored, version }, success: true });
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
    saves: () => calls.filter(({ name }) => name === SAVE).map(({ body }) => body),
    store: (next: ProductDto) =>
      act(async () => {
        storeNext(next);
        queryClient.setQueryData(queryKey, next);
        await new Promise((resolve) => setTimeout(resolve));
      }),
    stored: () => stored,
  };
}

export function useStoredProduct(): ProductDto | null {
  const { data } = useQuery<ProductDto>({
    queryFn: skipToken,
    queryKey: queryKeys.organizationProduct(ORGANIZATION_ID),
  });

  return data ?? null;
}
