// The door channels page: riders stepping through each channel, shown at 2× speed.

import { apply, byId, mount, need, postHeight } from "./dom.ts";
import { channelFrame, channelScene } from "./scene.ts";
import { parseSettings } from "./settings.ts";

const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

const scene = channelScene();
mount(need(document, "#channels .plan", HTMLElement), scene.svg);
const riders = scene.riders.map((lane) =>
  lane.map((r) => byId(String(r.attrs.id))),
);
const draw = (tc: number): void => {
  channelFrame(tc).forEach((lane, li) => {
    lane.forEach((attrs, j) => {
      const r = riders[li]?.[j];
      if (r !== undefined) apply(r, attrs);
    });
  });
};
draw(0.6);
if (!reduce) {
  let start: number | null = null;
  const tick = (now: number): void => {
    start ??= now;
    draw(((now - start) / 1000) * 2);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

// `embed` shows only the figure.
document.documentElement.classList.toggle(
  "embed",
  parseSettings(location.search).embed,
);
postHeight();
