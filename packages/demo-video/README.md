# Demo videos

The landing page's demo videos, in code. They import the real lead components, `globals.css`, tokens, fonts and logos from `apps/web` and `packages/ui`, so after a redesign one command renders them again.

There is one film in two formats. `one-take` is 1920 x 1080 at 60 fps for wide screens, and `one-take-phone` is 1080 x 1350 at 30 fps for phones: closer and upright. Both draw the same scenes from `src/videos/one-take/`; what differs between them (sizes, places, camera) is in `desktop.ts` and `phone.ts` there, so check both after a change.

Nothing here is part of the app, of `build` or of CI rendering. CI only type-checks, lints and runs the unit tests of `src/kit/math`.

## Commands

Run them in the dev container, from the repo root:

```sh
./dx.sh bun run --cwd packages/demo-video studio             # preview at WEB_PORT - 1000
./dx.sh bun run --cwd packages/demo-video stills <id>        # contact sheet, phone sheet, loop check
./dx.sh bun run --cwd packages/demo-video stills <id> --at 1.5,3   # and full-size frames at those seconds
./dx.sh bun run --cwd packages/demo-video render <id>        # mp4, webm when it is smaller, posters
./dx.sh bun run --cwd packages/demo-video render <id> --from 2 --to 3.5   # only these seconds, to check motion
./dx.sh bun run --cwd packages/demo-video render all
```

`--from` and `--to` are in seconds, and each works alone. They write only `clip-<from>-<to>s.mp4`, with motion blur, and leave the full video and its posters as they are.

Everything lands in `out/<id>/`, which git ignores. `render` also takes `--out <folder>` and then writes to `<folder>/<id>/`, so you can try something without replacing the last video. `--concurrency` sets how many browser tabs draw at once. `stills` takes `--count`.

Studio can edit source files and always listens on every network interface (Remotion has no setting for it). On a machine with a public address, keep its port behind a firewall and stop it when you are done.

The first commands need the built packages (`./dx.sh bun run turbo run build --filter=@huglead/rpc --filter=@huglead/ui`) and Playwright's Chromium. Rendering downloads Geist from Google Fonts.

## After a UI change

1. Rebuild the packages if `packages/*` changed: `./dx.sh bun run turbo run build --filter=@huglead/rpc --filter=@huglead/ui`.
2. `./dx.sh bun run turbo run type-check --filter=@huglead/demo-video`. A changed prop or DTO field fails here, usually in `src/fixtures/index.ts` or `src/product/`.
3. `stills all`, and compare the sheets with the last videos. Stop here if nothing changed: a video that looks the same needs no new render.
4. `render <id>` for each video that changed, one after the other. Keep the machine otherwise idle.

To publish, copy the files into `packages/iac/assets/demo/` with the first 8 characters of their `sha256sum` in the name (`demo-phone.f23e1730.mp4`), because the CDN caches each name for good. Put the names in `demo_files` in `packages/iac/environments/{dev,prod}/main.tf`. The upload is a Terraform apply. Don't open a new address before it: the CDN would remember that the file is missing.

## Add a video

1. Create `src/videos/<id>/index.tsx` with a default export of type `DemoVideo` (`src/video.ts`). `id` equals the folder name. Keep everything the video needs in that folder. A second format of a video gets its own folder too, whose `index.tsx` only exports it, as `one-take-phone` does.
2. Add one line to `src/videos/registry.ts`.

`stills <id>` and `render <id>` bundle that video alone, so a broken neighbour does not stop them. The test scene `test-kit` in `src/test-scenes/` shows the kit in use.

`DemoVideo` fields: `durationInSeconds`, `fps` (60 unless set), `width` and `height` (1920 x 1080 unless set), `posterAt` in seconds and `motionBlur` (below).

## Encoding

An mp4 starts at quality 20 (`crf`, lower is better) and drops to 29 at worst to stay under 3 MB. When a video needs other settings, add its id to `TUNED` in `scripts/mp4-settings.ts` instead of encoding by hand, so that the next `render` gives the same quality. `one-take` and `one-take-phone` have such entries.

Clips use the settings of their video. The frames are converted to video colours with `zscale`; ffmpeg's plain `scale` turns white slightly green.

## The kit

Times are in **seconds**, never frames: `useSeconds()` and `useDuration()`. Read them, compute, draw. No `useEffect` timers, CSS animations, `motion` or `Math.random()` (use Remotion's `random(seed)`): frames are drawn out of order in several tabs.

| Import                              | What it does                                                                                                                                                                                                                                                                  |
| ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `kit/math/motion`                   | `ease`, `beat` (durations), `springs`; `progress(t, { at, duration, easing })` from 0 to 1, `springAt`, `staggerAt(at, index, count)`, `revealStyle(amount)`, `pressAt`/`pressStyle`, `hold(words)`, `checkedHold(text, seconds)`, which throws when a text shows too briefly |
| `kit/math/loop`, `kit/SeamlessLoop` | `loopWave` for idle motion that joins at the end, `loopFade`; `<SeamlessLoop overlap>` fades the end over the start (the scene must be drawable past its own end)                                                                                                             |
| `kit/math/bake`                     | Runs a fixed-step simulation once and returns one state per frame. Call it at module level                                                                                                                                                                                    |
| `kit/Camera`                        | `<Camera shots>`: each shot centres the point `x, y` at a `zoom`, with `tilt` and `focus`. A shot starts at `at` and takes `move` seconds (0 is a cut). `<Focus id>` blurs its content while another id has the focus. `drift` breathes over the whole loop; set 0 for none   |
| `kit/Cursor`                        | `<Cursor stops>`: each stop is an arrival time and a point, with `press`. It clicks 0.15 s after arriving (`clickTime(stop)`). `size` is in screen pixels at any zoom. To carry an object, place it at `cursorAt(stops, t)`                                                   |
| `kit/Backdrop`, `kit/Lift`          | Background tones with a soft light; a card with a shadow that grows with `height`, and a `glow`                                                                                                                                                                               |
| `kit/PostCard`                      | Neutral public post with `highlight` (0 to 1) over the post's `ask` words, `marker` colour, and `plain` without the counts                                                                                                                                                    |

**Motion blur.** `motionBlur: { samples: 5, ranges: [[13.2, 13.9]] }` averages 5 pictures per frame over a 180 degree shutter, only in those seconds. `render` applies it; Studio and `stills` do not show it. It costs `samples` times the render time in the ranges.

## The real UI

Wrap product components in `<ProductStage width scale>`. It gives them their providers, a frozen clock and fictional data, and any request to the api stops the render with the address it asked for. Only the app's note that a lead was opened passes, and stays unanswered.

- `DemoLeadList`: the real `LeadList`. `reveal={(index) => amount}` brings rows in one by one.
- `DemoLeadDrawer`: the real `LeadPanel`. `enter` slides it, `scroll` scrolls it, `backdrop={false}` drops the dimming.
- `MessageCard`, `CopyButton`: the real `MessageBubble` and `Button` with `press` and `copied`. In `LeadPanel` the "Copied" state lives in a click handler, so a video can't reach it there.
- Any other component: import it from `@web/components/...` inside a `ProductStage`. `LeadWhy`, `LeadSignals` and `PreviewLeadRow` take plain props.
- `presses={[{ at, label: "Reject" }]}` on `ProductStage` presses real buttons by their label.
- A component that measures itself, like the location in `LeadPanelHeader`, takes its final shape one frame late. `useSettled` in `videos/one-take/` makes the picture wait for it.

The score has no off switch in `LeadRow` and `LeadPanelHeader`, so `ProductStage` hides every element that reads "AI score" or "AI score 3 of 3", and leaves its place empty. `showScore` shows it, as `one-take` does. Check this after a redesign.

Breakpoints such as `sm:` and `md:` don't follow the width of the box, because the frame is always wide. Components take their desktop layout, or their phone layout inside `<ProductStage phone>`. That switches `sm:`, `md:`, `max-sm:` and `max-md:` (`src/styles.css`) and the app's `UNDER_SM` query (`src/setup.ts`), but no other breakpoint.

Container queries (`@4xl:`) do follow the box. `LeadRow` uses them: from 896 px on it adds a company column. So the list card in `one-take/desktop.ts` has to stay narrower than that.

People, companies, posts and messages live only in `src/fixtures/index.ts`, typed with the product's DTOs. They are all invented, and the portraits are the generated ones from the landing page.

## Render time

The real UI takes about 0.06 s per frame at 1920 x 1080 with 4 tabs in the dev container (8 CPUs, no GPU), and more tabs do not help. Encoding adds up to a minute.

Two renders of the same video show the same picture, but antialiased edges in tilted or blurred shots can differ by a hair, so don't compare files by hash.

## The photo behind the hills

`src/videos/one-take/bake/ridges.ts` cuts the hills of `one-take` out of `hero-desktop-2560.avif` beside it, a [photo by Timon Jenny](https://unsplash.com/photos/b7L37M6mDZg). The [Unsplash license](https://unsplash.com/license) allows commercial use and changes and asks for no credit; the repository's AGPL license does not cover the photo.

## Remotion's licence

Remotion is **not** open source ([terms](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md), [who counts](https://www.remotion.dev/docs/license/faq)).

- **Up to 3 people: free**, also for commercial use. Contractors and agencies who work on the videos count too: their headcount is added to ours.
- **From 4 people: paid.** Buy the company licence before the next render. The company that owns this project buys it.
- Individuals and non-profits use it for free.

Keep Remotion in this package: nothing else may import it, and don't render in CI, which is another price plan. All Remotion packages stay on the same exact 4.0.x version; 5.0 changes the terms.
