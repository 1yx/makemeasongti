// 从整笔轮廓提取骨架主路径，测量各段中线和端点，最后校正笔缘。
import { sampler } from "./body.mjs";
import { applyCaps } from "./caps.mjs";
import { boundsOf, edt, pathToRings, rasterize } from "./grid.mjs";
import { measureLegs } from "./legs.mjs";
import { RASTER_SCALE, SIMPLIFY_EPS } from "./parameters.mjs";
import { toPoints } from "./polyline.mjs";
import { buildProfile } from "./profile.mjs";
import {
  bridgeSkeletonGaps,
  extendSkeletonEnds,
  pruneGraph,
  skeletonGraph,
  thin,
} from "./skeleton.mjs";
import { signedArea } from "./vectors.mjs";

import { mainRoute } from "./route.mjs";
import { finishTrace } from "./finish.mjs";

function prepareStroke(strokePath, feature, scale) {
  const notes = [];
  const rings =
    typeof strokePath === "string" ? pathToRings(strokePath) : strokePath;
  const name = typeof feature === "string" ? feature : null;
  const box = boundsOf(rings, 4);
  const grid = rasterize(rings, box, scale);
  const dist = edt(grid.data, grid.w, grid.h);
  const skeletonData = thin(grid.data, grid.w, grid.h);
  const skeleton = {
    w: grid.w,
    h: grid.h,
    x0: grid.x0,
    y0: grid.y0,
    scale,
    data: skeletonData,
  };
  const { inside, D } = sampler(rings, grid, dist);
  const skelD = [];
  for (let i = 0; i < skeletonData.length; i++)
    if (skeletonData[i]) skelD.push(D(toPoints([i], grid)[0]));
  const extended = extendSkeletonEnds(skeletonData, grid, inside, D);
  const bridged = bridgeSkeletonGaps(skeletonData, grid, inside, D);
  const graph = skeletonGraph(skeletonData, grid.w, grid.h);
  pruneGraph(graph, scale, notes);
  const ring0 = rings
      .slice()
      .sort((x, y) => Math.abs(signedArea(y)) - Math.abs(signedArea(x)))[0],
    ringArea = signedArea(ring0);
  return {
    rings,
    scale,
    grid,
    dist,
    skeleton,
    inside,
    D,
    notes,
    graph,
    skelD,
    name,
    box,
    ring0,
    ringArea,
    extended,
    bridged,
    bodyLimited: false,
  };
}

export function outlineMedian(
  strokePath,
  feature = null,
  { scale = RASTER_SCALE, direction = null, eps = SIMPLIFY_EPS } = {},
) {
  const ctx = prepareStroke(strokePath, feature, scale);
  const { notes, grid, dist, skeleton } = ctx;
  const failure = (message) => ({
    points: null,
    notes: [...notes, message],
    skeleton,
    grid,
    dist,
  });
  const { pts, body, error } = mainRoute(ctx, direction);
  if (error) return failure(error);
  const straightEnds = measureLegs(ctx, pts);
  if (!straightEnds) return failure("切腿失败");
  const { points, caps } = applyCaps(ctx, straightEnds);
  const { final, detourTotal } = finishTrace(ctx, points, body, eps);
  return {
    points: final.length >= 2 ? final : null,
    notes,
    caps,
    legs: ctx.legs ?? [],
    profile: buildProfile(ctx.legProfiles ?? [], caps, final),
    skeleton,
    grid,
    dist,
    detour: detourTotal,
    bodyLimited: ctx.bodyLimited,
  };
}
