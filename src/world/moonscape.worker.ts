import { buildMoonTerrain } from './moonscape';

const terrain = buildMoonTerrain();
const { height, texels, pits, boulders, tracks } = terrain;
postMessage(terrain, { transfer: [height.buffer, texels.buffer, pits.buffer, boulders.buffer, tracks.buffer] });
