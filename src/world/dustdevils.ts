import * as THREE from 'three';
import { seededRandom } from './heightfield';
import type { MarsGround } from './marsobjects';
import { SHADOW_ORDER } from './rocks';
import { loudness } from './surface';

// ============================================================
// 火星の塵旋風。平原を風に流されて横切る、塵の柱
//  - 柱を通る視線に沿って塵の濃さを足し合わせるので、どの向きからも、中に入っても破綻しない
//  - 軌道から撮ると、明るい塵の柱と、地面に伸びる暗い影が対になって写る。影も描く
// ============================================================

const ROWS = 3;          // 峡谷と峡谷の間の平原を、近い順に何本ぶん見るか
const PER_ROW = 6;       // 1本の平原にいる数
const PERIOD = 6400;     // 同じ旋風が次に現れるまでの距離(霞の向こうなので、入れ替わりは見えない)
const FAR = 3000;
const CORE_DIP = 0.05;   // 渦の芯で下がる気圧(hPa)。塵を巻き上げる渦の実測は、0.026〜0.077

interface Devil {
  x: number; offset: number; speed: number; drift: number;
  radius: number; height: number; phase: number; life: number;
}

// 平原ごとに決まった顔ぶれ。速さは追跡された旋風の実測に合わせ、多くは10m/s前後、速いものは44m/s
function devilsOf(row: number, spacing: number): Devil[] {
  const rand = seededRandom(Math.imul(row, 7717) ^ 2025);
  return Array.from({ length: PER_ROW }, (_, i) => {
    const radius = 7 + 26 * rand() ** 1.6;
    const aside = 380 + 1200 * rand(); // 峡谷の中心線からの距離
    return {
      x: ((i + 0.2 + 0.6 * rand()) / PER_ROW) * PERIOD,
      offset: i % 2 ? spacing - aside : aside,
      speed: 6 + 38 * rand() ** 2.4,
      drift: (rand() - 0.5) * 120,
      radius,
      height: 2 * radius * (4 + 8 * rand() ** 1.4), // 高さは直径の7倍前後
      phase: rand() * 100,
      life: 40 * (2 * radius) ** 0.66, // 太いほど長く続く。直径40mで約8分
    };
  });
}

// なめらかにつながる乱数の立方体。塵の濃淡に使う
function createNoise(): THREE.Data3DTexture {
  const n = 32;
  const rand = seededRandom(44);
  const texture = new THREE.Data3DTexture(Uint8Array.from({ length: n ** 3 }, () => rand() * 256), n, n, n);
  texture.format = THREE.RedFormat;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

// 柱の形。h は高さの割合。柱は風にたわみ、上へ行くほど広がる
const SHAPE_GLSL = /* glsl */ `
uniform float uTime;
uniform vec3 uBase;
uniform vec4 uSize;
vec2 axisAt(float h) {
  return vec2(sin(h * 3.1 + uTime * 0.21 + uSize.w), cos(h * 2.3 + uTime * 0.17 + uSize.w * 1.7)) * uSize.x * 1.4 * h;
}
float widthAt(float h) {
  return uSize.x * (0.42 + 0.85 * pow(h, 0.7));
}
`;

export interface DustDevils {
  group: THREE.Group;
  follow(camera: THREE.Vector3): void;
  // どちらも、follow() に渡した位置での値
  roar(): number; // 聞こえる風の音の強さ(0..1)
  dip(): number;  // 渦に引かれて下がっている気圧(hPa)
}

export function createDustDevils(mars: MarsGround): DustDevils {
  const { heightAt, canyonCenter, canyonSpacing, toSun, time } = mars;
  const group = new THREE.Group();
  const noise = { value: createNoise() };
  // 柱を包む筒(半径1・高さ0..1)。影は、地面に沿わせる帯
  const hull = new THREE.CylinderGeometry(1, 1, 1, 20, 1).translate(0, 0.5, 0);
  const band = new THREE.PlaneGeometry(2, 1, 6, 48).translate(0, 0.5, 0);

  const slots = Array.from({ length: ROWS * PER_ROW }, () => {
    const uniforms = {
      ...mars.uniforms,
      uNoise: noise,
      uTime: time,
      uToSun: { value: toSun },
      uBase: { value: new THREE.Vector3() },  // 足元の、カメラから見た位置
      uSize: { value: new THREE.Vector4() },  // 半径, 高さ, 濃さ, 揺れの位相
    };
    const column = new THREE.Mesh(hull, new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        uniform vec3 uBase;
        uniform vec4 uSize;
        varying vec3 vRel;
        void main() {
          vRel = uBase + position * vec3(uSize.x * 2.6, uSize.y, uSize.x * 2.6);
          gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp sampler3D;
        uniform sampler3D uNoise;
        varying vec3 vRel;
        ${SHAPE_GLSL}
        ${mars.light}
        const int STEPS = 22;
        // 視線が、縦の円筒を通る区間
        vec2 through(vec3 eye, vec3 ray, float radius) {
          float a = dot(ray.xz, ray.xz);
          float b = dot(eye.xz, ray.xz);
          float disc = b * b - a * (dot(eye.xz, eye.xz) - radius * radius);
          return disc > 0.0 ? (vec2(-1.0, 1.0) * sqrt(disc) - b) / a : vec2(1.0, 0.0);
        }
        void main() {
          vec3 ray = normalize(vRel);
          vec3 eye = -uBase; // 足元を原点とした視点
          float reach = uSize.x * 2.6;
          vec2 span = through(eye, ray, reach);
          float top = (uSize.y - eye.y) / ray.y;
          float ground = -eye.y / ray.y;
          float near = max(span.x, max(min(top, ground), 0.0)); // 地面より下へは進まない
          float far = min(span.y, max(top, ground));
          if (far <= near) discard;
          // 塵の薄い外側を飛ばし、柱のまわりだけを細かく刻む。足元だけは、低く広がる塵のため全体を刻む
          float yNear = eye.y + ray.y * near;
          float yFar = eye.y + ray.y * far;
          if (min(yNear, yFar) > uSize.x) {
            float h = 0.5 * (yNear + yFar) / uSize.y;
            float spread = 0.5 * abs(yFar - yNear) / uSize.y;
            vec2 axis = axisAt(h);
            vec2 core = through(eye - vec3(axis.x, 0.0, axis.y), ray, 1.75 * widthAt(min(h + spread, 1.0)) + uSize.x * 4.4 * spread);
            near = max(near, core.x);
            far = min(far, core.y);
            if (far <= near) discard;
          }

          float stride = (far - near) / float(STEPS);
          float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
          float depth = 0.0;
          float glow = 0.0;
          for (int i = 0; i < STEPS; i++) {
            vec3 p = eye + ray * (near + (float(i) + jitter) * stride);
            float h = clamp(p.y / uSize.y, 0.0, 1.0);
            vec2 q = p.xz - axisAt(h);
            float width = widthAt(h);
            float r = length(q) / width;
            // 塵は渦の壁に集まり、芯は薄い。足元では巻き上げた塵が低く広がる
            float wall = exp(-pow((r - 0.72) / 0.36, 2.0)) + 0.35 * (1.0 - smoothstep(0.2, 0.9, r));
            float skirt = exp(-p.y / (uSize.x * 0.35)) * (1.0 - smoothstep(0.6, 2.4, length(p.xz) / uSize.x)) * 0.8;
            float spin = uTime * 9.0 / uSize.x + h * 5.0;
            vec2 turned = mat2(cos(spin), sin(spin), -sin(spin), cos(spin)) * q / width;
            float lumps = texture(uNoise, vec3(turned * 0.11, h * uSize.y / uSize.x * 0.045 - uTime * 0.03)).r;
            float wisps = texture(uNoise, vec3(turned * 0.27, h * uSize.y / uSize.x * 0.13 - uTime * 0.09)).r;
            float dust = max(0.0, lumps * 1.25 + wisps * 0.75 - 0.55);
            float amount = (wall * (1.0 - smoothstep(0.45, 1.0, h + 0.25 * (lumps - 0.5))) + skirt) * dust;
            depth += amount * stride;
            glow += amount * stride * (0.5 + 0.5 * dot(q / max(length(q), 1e-3), normalize(uLightDir.xz))); // 日の当たる側が明るい
          }
          float alpha = 1.0 - exp(-depth * uSize.z / uSize.x);
          float lit = glow / max(depth, 1e-4);
          vec3 col = mix(vec3(0.72, 0.48, 0.32), vec3(1.02, 0.79, 0.57), smoothstep(0.0, 0.9, lit));
          gl_FragColor = vec4(hazed(col, ray * max(near, 1.0)), alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
    }));
    const shadow = new THREE.Mesh(band, new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        uniform vec3 uToSun;
        varying vec3 vRel;
        varying vec2 vAt; // 影の幅方向 -1..1, 足元から先端 0..1
        ${SHAPE_GLSL}
        ${mars.ground}
        void main() {
          vAt = position.xy;
          float h = position.y * position.y;
          vec2 away = -uToSun.xz / uToSun.y;
          vec2 side = normalize(vec2(-away.y, away.x));
          vec2 p = uBase.xz + axisAt(h) + away * (h * uSize.y - uSize.x * 0.8) + side * position.x * 1.6 * widthAt(h);
          vRel = vec3(p.x, drawnGround(p).x - cameraPosition.y, p.y);
          vec3 seen = vRel * (1.0 - min(0.02, 3.0 / length(vRel) + 0.002));
          gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * seen, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec4 uSize;
        varying vec3 vRel;
        varying vec2 vAt;
        ${mars.light}
        void main() {
          float dark = (1.0 - smoothstep(0.15, 1.0, abs(vAt.x))) * smoothstep(0.0, 0.16, vAt.y) * (1.0 - smoothstep(0.35, 0.95, vAt.y)) * 0.5 * min(uSize.z, 1.0);
          vec3 sand = vec3(0.66, 0.40, 0.25);
          gl_FragColor = vec4(hazed(sand * sunlight(0.5) * (1.0 - dark), vRel) / hazed(sand * sunlight(0.5), vRel), 1.0);
        }
      `,
      side: THREE.DoubleSide,
      blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor,
      blendDst: THREE.SrcColorFactor,
      depthWrite: false,
    }));
    shadow.renderOrder = SHADOW_ORDER;
    for (const mesh of [column, shadow]) mesh.frustumCulled = false;
    group.add(shadow, column);
    return { uniforms, column, shadow };
  });

  const rows = new Map<number, Devil[]>();
  let roar = 0;
  let dip = 0;
  return {
    group,
    roar: () => roar,
    dip: () => dip,
    follow(camera) {
      const now = time.value;
      const nearest = Math.floor(camera.z / canyonSpacing);
      let n = 0;
      roar = dip = 0;
      for (let row = nearest - 1; row <= nearest + 1; row++) {
        let devils = rows.get(row);
        if (!devils) rows.set(row, (devils = devilsOf(row, canyonSpacing)));
        for (const d of devils) {
          const { uniforms, column, shadow } = slots[n++];
          let dx = d.x + d.speed * now - camera.x;
          dx -= PERIOD * Math.round(dx / PERIOD);
          const x = camera.x + dx;
          // 峡谷の間を、中心線から離れて流れる
          const z = canyonCenter(x, row) + d.offset + d.drift * Math.sin(now * 0.02 + d.phase);
          const dz = z - camera.z;
          const distance = Math.hypot(dx, dz);
          // 生まれては消える
          const age = ((now + d.phase * 7) % d.life) / d.life;
          const strength = Math.min(1, age * 9, (1 - age) * 6) * (1 - THREE.MathUtils.smoothstep(distance, FAR * 0.75, FAR));
          column.visible = shadow.visible = strength > 0.01;
          if (!column.visible) continue;
          const up = camera.y - heightAt(x, z) + 1;
          const tall = d.height * (0.55 + 0.45 * strength);
          uniforms.uBase.value.set(dx, -up, dz);
          uniforms.uSize.value.set(d.radius, tall, 1.5 * strength, d.phase);
          // 風の音は渦の壁で最も強く、芯では静まる。柱の形は SHAPE_GLSL に合わせる
          const h = THREE.MathUtils.clamp(up / tall, 0, 1);
          const lean = d.radius * 1.4 * h;
          const wide = d.radius * (0.42 + 0.85 * h ** 0.7);
          const off = Math.hypot(
            dx + Math.sin(h * 3.1 + now * 0.21 + d.phase) * lean,
            dz + Math.cos(h * 2.3 + now * 0.17 + d.phase * 1.7) * lean,
            Math.max(0, up - tall),
          ) / wide;
          roar = Math.max(roar, strength * (off < 0.72 ? 0.25 + 0.75 * (off / 0.72) ** 2 : loudness(off, 0.72, 6)));
          dip = Math.max(dip, (strength * CORE_DIP) / (1 + (off / 0.72) ** 2));
          // 中に入ったときは、筒の内側の面から描く
          const inside = distance < d.radius * 2.7 && uniforms.uBase.value.y < 1 && uniforms.uBase.value.y > -d.height;
          const mat = column.material;
          mat.side = inside ? THREE.BackSide : THREE.FrontSide;
          mat.depthTest = !inside;
        }
      }
    },
  };
}
