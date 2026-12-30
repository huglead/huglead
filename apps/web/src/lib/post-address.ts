const POST_PARAM = "post";

export function readPostId(params: Pick<URLSearchParams, "get">): string | null {
  return params.get(POST_PARAM) || null;
}

export function postHref(pathname: string, postId: string): string {
  return `${pathname}?${new URLSearchParams({ [POST_PARAM]: postId }).toString()}`;
}
