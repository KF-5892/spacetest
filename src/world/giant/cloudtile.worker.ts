import { buildCloudTiles } from './cloudtile';

const tiles = buildCloudTiles();
postMessage(tiles, { transfer: [tiles.puffs.buffer, tiles.flow.buffer] });
