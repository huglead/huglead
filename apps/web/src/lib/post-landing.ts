import { createStore } from "zustand/vanilla";

export interface PostLanding {
  from: DOMRect | null;
  postId: string;
}

interface PostLandingState {
  landing: PostLanding | null;
}

export const postLandingStore = createStore<PostLandingState>()(() => ({ landing: null }));

export function landPost(landing: PostLanding): void {
  postLandingStore.setState({ landing });
}

export function forgetLanding(): void {
  postLandingStore.setState({ landing: null });
}
