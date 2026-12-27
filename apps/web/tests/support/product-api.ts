import { httpStatus, queryKeys } from "@huglead/shared/constants";
import { ProductSchema, type ProductDto } from "@huglead/shared/dtos";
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

function withSave(stored: ProductDto | null, body: unknown): ProductDto {
  const { ownAccounts: _ownAccounts, ...changes } = UpdateProductBodySchema.parse(body);
  return ProductSchema.parse({ ...stored, ...changes });
}

// Answers a save as the api does, on top of what is stored by then.
export const storeChanges: Answer = (body, _search, stored) =>
  Promise.resolve(withSave(stored, body));

export function refusal(message: string): Response {
  return Response.json({ message, success: false }, { status: httpStatus.UNPROCESSABLE_CONTENT });
}

export function createProductApi(
  product: ProductDto | null,
  answers: Readonly<Record<string, Answer>>,
  // How long a save takes to arrive. What others store until then is there first.
  saveMs = 0,
) {
  const calls: ProductCall[] = [];
  const reads = { count: 0 };
  let stored = product;
  const queryKey = queryKeys.organizationProduct(ORGANIZATION_ID);
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  queryClient.setQueryData(queryKey, product);

  const answerCall: typeof fetch = async (input, init) => {
    const { pathname, searchParams } = new URL(input instanceof Request ? input.url : input);
    const name = `${init?.method ?? "GET"} ${pathname.split("/").at(-1) ?? ""}`;
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;

    // Every save of a list reads the product first, which few tests are about.
    if (name === READ) {
      reads.count += 1;
    } else {
      calls.push({ body, name });
    }

    if (name === SAVE && saveMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, saveMs));
    }

    const answer = answers[name] ?? (name === READ ? () => Promise.resolve(stored) : undefined);
    const data = await answer?.(body, searchParams, stored);

    if (data instanceof Response) {
      return data;
    }

    if (name === SAVE && data !== undefined) {
      stored = ProductSchema.parse(data);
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
    // What an agent or a colleague does: the page only hears of it by reading again.
    editElsewhere: (changes: UpdateProductBody) => {
      stored = withSave(stored, changes);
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
        stored = next;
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
