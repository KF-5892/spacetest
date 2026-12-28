import * as THREE from 'three';

// 地形データの配列から、端と端がつながる画像を作る。どちらも正方形

export function createHeights(height: Float32Array<ArrayBuffer>): THREE.DataTexture {
  const n = Math.sqrt(height.length);
  const image = new THREE.DataTexture(height, n, n, THREE.RedFormat, THREE.FloatType);
  image.needsUpdate = true;
  return image;
}

export function createImage(texels: Uint8Array<ArrayBuffer>, anisotropy: number): THREE.DataTexture {
  const n = Math.sqrt(texels.length / 4);
  const image = new THREE.DataTexture(texels, n, n, THREE.RGBAFormat, THREE.UnsignedByteType);
  image.wrapS = image.wrapT = THREE.RepeatWrapping;
  image.magFilter = THREE.LinearFilter;
  image.minFilter = THREE.LinearMipmapLinearFilter;
  image.generateMipmaps = true;
  image.anisotropy = anisotropy;
  image.needsUpdate = true;
  return image;
}
