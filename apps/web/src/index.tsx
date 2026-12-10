import { app } from "./app";
import type { Env } from "./env";
import { pullDueSources } from "./listening/cron";
import { warmChartCache } from "./play/catalog/catalog";
import { refreshCatalog } from "./play/catalog/refresh";
import { rebuildRatings } from "./play/game/rating";
import { fillImages } from "./profile/images";

export { Matchmaker } from "./play/match/match";
export { Room } from "./play/room/room";
export { SoloGame } from "./play/solo/store";

const scheduled: ExportedHandlerScheduledHandler<Env> = async (
  controller,
  env,
) => {
  const now = Math.floor(controller.scheduledTime / 1000);
  await pullDueSources(env, now);
  await refreshCatalog(env, now);
  await rebuildRatings(env, undefined, now);
  await warmChartCache(env);
  await fillImages(env, now);
};

export default {
  fetch: app.fetch,
  scheduled,
} satisfies ExportedHandler<Env>;
