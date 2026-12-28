import { buildSeaTerrain } from './seascape';

const terrain = buildSeaTerrain();
const { height, texels, chart, ripples, carpet } = terrain;
postMessage(terrain, { transfer: [height.buffer, texels.buffer, chart.buffer, ripples.buffer, carpet.buffer] });
