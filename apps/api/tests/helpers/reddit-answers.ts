export const SCRAPE_URL = "https://api.context.dev/v1/web/scrape";

interface RedditPostAnswer {
  id: string;
  title: string;
  body: string | null;
  url: string;
  author: string | null;
  posted_at: string;
  removed_by: string | null;
  score: number;
}

export function redditPost(id: string, data: Partial<RedditPostAnswer> = {}): RedditPostAnswer {
  return {
    id,
    title: `Invented post ${id}`,
    body: null,
    url: `https://www.reddit.com/r/invented/comments/${id}/`,
    author: "Robin_Invented",
    posted_at: "2026-12-20T10:00:00.000Z",
    removed_by: null,
    score: 1,
    ...data,
  };
}

const INVENTED_USER = {
  id: "1ab2cde3fg",
  username: "Robin_Invented",
  display_name: null,
  bio: null,
  url: "https://www.reddit.com/user/Robin_Invented/",
  created_at: "2020-02-03T04:05:06.000Z",
  total_karma: null,
  post_karma: 120,
  comment_karma: 340,
  awardee_karma: null,
  awarder_karma: null,
  is_verified: true,
  has_verified_email: true,
  is_suspended: false,
  is_employee: false,
  is_moderator: false,
  is_premium: false,
  is_nsfw: false,
  accepts_followers: true,
  avatar_url: null,
  banner_url: null,
};

export const NOTHING_PARSED = {
  id: null,
  created_at: null,
  post_karma: null,
  comment_karma: null,
  is_verified: null,
  has_verified_email: null,
  is_moderator: null,
  is_premium: null,
  accepts_followers: false,
};

export function redditPage(karma: string, joinedOn: string): string {
  return `<span slot="trigger" data-testid="karma-number" class="text-headline">
      ${karma}
    </span><time datetime="${joinedOn}" data-testid="cake-day">
    1y
  </time>`;
}

export function redditUser(user: object = {}, page: string | null = null): Response {
  return Response.json(
    {
      html: { requested: true, success: page !== null, data: page },
      parsed: {
        requested: true,
        success: true,
        type: "reddit-user",
        data: { user: { ...INVENTED_USER, ...user }, posts: [], comments: [], has_more: false },
      },
    },
    { headers: { "X-Credits-Used": "1" } },
  );
}
