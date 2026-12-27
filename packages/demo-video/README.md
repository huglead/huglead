# Demo videos

The landing page's demo videos, in code. They import the real lead components, `globals.css`, tokens, fonts and logos from `apps/web` and `packages/ui`, so after a redesign one command renders them again.

Nothing here is part of the app, of `build` or of CI rendering. CI only type-checks, lints and runs the unit tests of `src/kit/math`.

## Commands

Run them in the dev container, from the repo root:

```sh
./dx.sh bun run --cwd packages/demo-video studio             # preview at WEB_PORT + 5000
./dx.sh bun run --cwd packages/demo-video stills <id>        # contact sheet, phone sheet, loop check
./dx.sh bun run --cwd packages/demo-video stills <id> --at 1.5,3   # and full-size frames at those seconds
./dx.sh bun run --cwd packages/demo-video render <id>        # mp4, webm when it is smaller, posters
./dx.sh bun run --cwd packages/demo-video render all
```

Everything lands in `out/<id>/`, which git ignores. `--concurrency` sets how many browser tabs draw at once. `stills` takes `--count`.

Studio can edit source files and always listens on every network interface (Remotion has no setting for it). On a machine with a public address, keep its port behind a firewall and stop it when you are done.

The first commands need the built packages (`./dx.sh bun run turbo run build --filter=@huglead/rpc --filter=@huglead/ui`) and Playwright's Chromium. Rendering downloads Geist from Google Fonts.

## After a UI change

1. Rebuild the packages if `packages/*` changed: `./dx.sh bun run turbo run build --filter=@huglead/rpc --filter=@huglead/ui`.
2. `./dx.sh bun run turbo run type-check --filter=@huglead/demo-video`. A changed prop or DTO field fails here, usually in `src/fixtures/index.ts` or `src/product/`.
3. `stills all`, and compare the sheets with the last videos. Stop here if nothing changed: a video that looks the same needs no new render.
4. `render <id> --concurrency 1` for each video that changed, one after the other. Keep the machine otherwise idle.

Expect these times for a full render (one tab, 8 CPUs, no GPU). They come from the time per picture of 60 frames in a row, and count the extra pictures of the motion blur:

| Video                 | Pictures | Per picture | Frames |
| --------------------- | -------- | ----------- | ------ |
| `across-the-street`   | 1,430    | 1.3 s       | 31 min |
| `breaks-every-monday` | 1,450    | 0.8 s       | 20 min |
| `paper-plane`         | 1,510    | 0.6 s       | 15 min |
| `same-two-words`      | 2,000    | 0.5 s       | 16 min |
| `xray-belt`           | 1,420    | 0.7 s       | 17 min |

The mp4, the webm attempt and the posters add 2 to 5 minutes each, so `render all` takes about two hours.

To publish, copy the files into `packages/iac/assets/` under **new names** (the CDN caches each name for good) and declare them in `assets` in `packages/iac/environments/{dev,prod}/main.tf`.

## Baked files

Two videos play back files that were computed once with tools that are not part of this package. Rendering only reads them, so a UI change, new text or new camera moves need neither tool.

| Files                                       | Made by                                            | Needed again after a change to                                                         |
| ------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `across-the-street/assets/*` (3.4 MB)       | Blender 5.3 (`bpy`), `bake/bake.py` then `pack.py` | The houses, rooms, desk or lamps in `bake/scene.py`. About an hour on 8 free cores     |
| `breaks-every-monday/collapse.bin` (0.2 MB) | Rapier 0.21 (physics), `collapse.bake.txt`         | The spreadsheet's tiles or how they fall (`tiles.ts`), or the moment of the first flip |

The steps are at the top of `bake.py` and `collapse.bake.txt`. Without Blender or Rapier you can't change those shapes, that light or that fall. If the files get lost, only these tools bring them back.

## Add a video

1. Create `src/videos/<id>/index.tsx` with a default export of type `DemoVideo` (`src/video.ts`). `id` equals the folder name. Keep everything the video needs in that folder.
2. Add one line to `src/videos/registry.ts`.

`stills <id>` and `render <id>` bundle that video alone, so a broken neighbour does not stop them. Two test scenes show the whole kit in use: `test-kit` and `test-three` in `src/test-scenes/`.

`DemoVideo` fields: `durationInSeconds`, `fps` (60), `width` and `height` (1920 x 1080), `posterAt` in seconds, `motionBlur` and `textures` (below).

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
| `kit/ThreeStage`                    | three.js scene, lit (`lit={false}` for flat shaders), with a shadow `floor`. At z = 0 one unit is one pixel, y points up, the centre is 0, 0, and the perspective equals `Camera`'s                                                                                           |
| `kit/theme-color`                   | `themeColor("--color-accent")` for three.js, so colours follow the tokens                                                                                                                                                                                                     |

**Card textures.** For a card that folds, bends or takes light, list it in `textures: { name: { component, width, height } }`. `stills` and `render` draw it to a transparent PNG first, and `useCardTexture(id, "name")` loads it in the 3D scene. Draw it at twice the size it shows. Run `stills <id>` once before Studio can show it. A flat card in front is sharper as normal HTML.

**Motion blur.** `motionBlur: { samples: 5, ranges: [[13.2, 13.9]] }` averages 5 pictures per frame over a 180 degree shutter, only in those seconds. `render` applies it; Studio and `stills` do not show it. It costs `samples` times the render time in the ranges.

## The real UI

Wrap product components in `<ProductStage width scale>`. It gives them their providers, a frozen clock and fictional data, and any request to the api stops the render with the address it asked for.

- `DemoLeadList`: the real `LeadList`. `reveal={(index) => amount}` brings rows in one by one.
- `DemoLeadDrawer`: the real `LeadPanel`. `enter` slides it, `scroll` scrolls it, `backdrop={false}` drops the dimming.
- `MessageCard`, `CopyButton`: the real `MessageBubble` and `Button` with `press` and `copied`. In `LeadPanel` the "Copied" state lives in a click handler, so a video can't reach it there.
- Any other component: import it from `@web/components/...` inside a `ProductStage`. `LeadWhy`, `LeadSignals` and `PreviewLeadRow` take plain props.
- `presses={[{ at, label: "Reject" }]}` on `ProductStage` presses real buttons by their label.

The score has no off switch in `LeadRow` and `LeadPanelHeader`, so `ProductStage` hides every element that reads "Score" or "Score 94". `showScore` shows it. Check this after a redesign.

Breakpoints (`sm:`, `md:`) follow the 1920 px frame, not the box, so components always take their desktop layout.

People, companies, posts and messages live only in `src/fixtures/index.ts`, typed with the product's DTOs. They are all invented, and the portraits are the generated ones from the landing page.

## Render budget

Measured at 1920 x 1080 in the dev container (8 CPUs, 16 GB, no GPU, so WebGL runs on the CPU):

| Scene                                                      | Per frame   | 10 s at 60 fps |
| ---------------------------------------------------------- | ----------- | -------------- |
| Real UI, 4 tabs (more tabs do not help)                    | 0.06 s      | 0.6 min        |
| 3D, `lit={false}`, 112 cards                               | 0.11-0.16 s | 1.5 min        |
| 3D, lit, 48 cards with shadows and a card texture          | 0.3 s       | 3 min          |
| 3D, lit, 112 rounded boxes with shadows, 110,000 triangles | 0.45 s      | 4.5 min        |
| The same with 840,000 triangles                            | 1.2 s       | 12 min         |
| 1,000 separate meshes, 1 million triangles                 | 2.6 s       | 26 min         |

Encoding adds up to a minute. So for 3D:

- **Triangles**: stay under 150,000, and under about 150 meshes. Use one `instancedMesh` for many equal objects.
- **Shadows**: one light. Shadow map size costs almost nothing up to 4096, so use 2048 or 4096 when edges look soft.
- **Resolution**: keep 1920 x 1080. Nothing larger was measured.
- **Tabs**: pass `--concurrency 1`. All tabs share one WebGL process, so more tabs are slower.
- **Motion blur**: 5 samples, in ranges of a second or less. A blurred second of lit 3D takes about 2.5 minutes.
- **Renders side by side**: 2 at most, each at one tab. They take 0.7 s per frame instead of 0.45 s. A third saturates the CPUs (6.4 GB of memory) and adds almost nothing. Use `stills` while you work.

Two renders of the same video show the same picture, but antialiased edges in tilted or blurred shots can differ by a hair, so don't compare files by hash.

## Remotion's licence

Remotion is **not** open source ([terms](https://github.com/remotion-dev/remotion/blob/main/LICENSE.md), [who counts](https://www.remotion.dev/docs/license/faq)).

- **Up to 3 people: free**, also for commercial use. Contractors and agencies who work on the videos count too: their headcount is added to ours.
- **From 4 people: paid.** Buy the company licence before the next render. The company that owns this project buys it.
- Individuals and non-profits use it for free.

Keep Remotion in this package: nothing else may import it, and don't render in CI, which is another price plan. All Remotion packages stay on the same exact 4.0.x version; 5.0 changes the terms.
