import { buildMarsTerrain } from './marscape';

const terrain = buildMarsTerrain();
postMessage(terrain, { transfer: [terrain.height.buffer, terrain.normal.buffer] });
