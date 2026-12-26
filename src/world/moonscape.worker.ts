import { buildMoonTerrain } from './moonscape';

const terrain = buildMoonTerrain();
postMessage(terrain, { transfer: [terrain.height.buffer, terrain.texels.buffer] });
