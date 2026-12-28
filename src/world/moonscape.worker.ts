import { buildMoonTerrain } from './moonscape';

const terrain = buildMoonTerrain();
const { height, texels, boulders, tracks } = terrain;
postMessage(terrain, { transfer: [height.buffer, texels.buffer, boulders.buffer, tracks.buffer] });
