// Finds sea routes for the map's trade lanes in the background. A new game has hundreds of lanes to route
// round the land, and doing that on the page froze the map for a second or more.
// In: { key, from, to }. Out: { key, way } (way is null when there is no route by sea).

// The engine's files load one another in a circle, which only works entered the way the game enters it: through the
// room. Starting at navy.js, this worker failed to load and every route was found on the page after all.
import '../engine/room.js';
import { seaRoute } from '../engine/navy.js';

onmessage = ({ data: { key, from, to } }) => {
  let way = null;
  try { way = seaRoute(from, to); } catch { /* no route */ }
  postMessage({ key, way });
};
