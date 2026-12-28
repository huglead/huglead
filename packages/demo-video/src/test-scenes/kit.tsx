import { leadOrder, leads } from "../fixtures";
import { Backdrop } from "../kit/Backdrop";
import { Camera, Focus } from "../kit/Camera";
import { Cursor } from "../kit/Cursor";
import type { CameraShots } from "../kit/math/camera";
import type { CursorStops } from "../kit/math/cursor";
import { ease, progress, revealStyle, staggerAt } from "../kit/math/motion";
import { PostCard } from "../kit/PostCard";
import { SeamlessLoop } from "../kit/SeamlessLoop";
import { useSeconds } from "../kit/useSeconds";
import { DemoLeadDrawer } from "../product/DemoLeadDrawer";
import { DemoLeadList } from "../product/DemoLeadList";
import { ProductStage } from "../product/ProductStage";
import type { DemoVideo } from "../video";

const APP = { height: 600, left: 700, top: 160, width: 1120 };
const DRAWER_AT = 3.4;

const SHOTS: CameraShots = [
  { at: 0, focus: "post", x: 440, y: 420, zoom: 1.7 },
  { at: 1.5, x: 1240, y: 420, zoom: 1.45 },
  { at: 3.5, x: 1500, y: 470, zoom: 1.9 },
  { at: 6.2, tilt: { x: 16, y: -20, z: 5 }, x: 1240, y: 540, zoom: 0.95 },
];

const STOPS: CursorStops = [
  { at: 0, x: 1900, y: 1100 },
  { at: 3, press: true, travel: 0.7, x: 800, y: 312 },
  { at: 5, press: true, x: 1360, y: 560 },
];

function KitScene() {
  const seconds = useSeconds();
  const drawer = progress(seconds, { at: DRAWER_AT, duration: 0.7, easing: ease.panel });
  const { post } = leads.rachel;

  return (
    <Backdrop light={{ x: 0.7, y: 0.2 }} tone="sky">
      <Camera shots={SHOTS}>
        {post === null ? null : (
          <Focus className="absolute top-65 left-45" id="post">
            <div style={revealStyle(progress(seconds, { at: 0.1 }))}>
              <PostCard highlight={progress(seconds, { at: 0.7, duration: 0.6 })} post={post} />
            </div>
          </Focus>
        )}
        <Focus className="absolute" id="app">
          <div className="absolute" style={{ left: APP.left, top: APP.top }}>
            <ProductStage
              className="rounded-panel bg-bg shadow-panel"
              height={APP.height}
              presses={[{ at: 5.15, label: "Copy" }]}
              width={APP.width}
            >
              <DemoLeadList
                leads={leadOrder}
                reveal={(index) =>
                  progress(seconds, { at: staggerAt(1.8, index, leadOrder.length) })
                }
              />
              <DemoLeadDrawer enter={drawer} lead={leads.rachel} />
            </ProductStage>
          </div>
        </Focus>
        <Cursor stops={STOPS} />
      </Camera>
    </Backdrop>
  );
}

function KitTest() {
  return (
    <SeamlessLoop>
      <KitScene />
    </SeamlessLoop>
  );
}

export const kitScene: DemoVideo = {
  component: KitTest,
  durationInSeconds: 8,
  id: "test-kit",
  posterAt: 5.8,
};
