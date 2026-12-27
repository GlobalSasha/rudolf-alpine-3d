import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { getPBRTextureSet } from '../render/PBRTextures';
import type { AlpineSky } from '../render/Sky';
import type { SnowUniforms } from '../render/SnowMaterial';
import type { WeatherSystem } from '../render/WeatherSystem';

export type TechGymId = 'shadows' | 'materials' | 'lighting';

export interface TechGymHandle {
  readonly id: TechGymId;
  readonly group: THREE.Group;
  readonly cameraPos: THREE.Vector3;
  readonly cameraLookAt: THREE.Vector3;
  readonly cameraFov: number;
  update(dt: number, camera: THREE.PerspectiveCamera): void;
  getMetrics(): Record<string, unknown>;
  dispose(): void;
}

export interface TechGymOptions {
  scene: THREE.Scene;
  weather: WeatherSystem;
  sky: AlpineSky;
  snowUniforms: SnowUniforms;
  params: URLSearchParams;
}

function makeChainLinkTexture(): THREE.CanvasTexture {
  const size = 256;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);
  ctx.strokeStyle = '#c8d2dc';
  ctx.lineWidth = 7;
  const step = 32;
  for (let i = -size; i < size * 2; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + size, size);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i + size, 0);
    ctx.lineTo(i, size);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLabelSprite(text: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(12, 18, 28, 0.78)';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, c.width - 4, c.height - 4);
  ctx.fillStyle = '#f2f6ff';
  ctx.font = 'bold 24px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, c.width / 2, c.height / 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.4, 0.35, 1);
  sprite.renderOrder = 10;
  return sprite;
}

function createShadowsGym(opts: TechGymOptions): TechGymHandle {
  const { weather, params } = opts;
  const group = new THREE.Group();
  group.name = 'Gym_Shadows';

  const frustum = params.get('frustum') === 'slope' ? 'slope' : 'chalet';
  weather.setChaletExclusion(frustum !== 'slope');
  const sunAngleDeg = Math.max(5, Math.min(85, Number(params.get('sunAngle')) || 30));
  const azRad = THREE.MathUtils.degToRad(35);
  const elRad = THREE.MathUtils.degToRad(sunAngleDeg);
  const sunDir = new THREE.Vector3(
    Math.cos(elRad) * Math.sin(azRad),
    Math.sin(elRad),
    Math.cos(elRad) * Math.cos(azRad),
  ).normalize();

  const floorMat = new THREE.MeshStandardMaterial({ color: 0xd8e0e8, roughness: 0.85, metalness: 0.0 });
  const wallMat = new THREE.MeshStandardMaterial({ color: 0xb8c0c8, roughness: 0.82, metalness: 0.0 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x454e59, roughness: 0.52, metalness: 0.25 });
  const accentMat = new THREE.MeshStandardMaterial({ color: 0x7c8794, roughness: 0.65, metalness: 0.08 });

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(36, 36), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  // 1. Thin vertical pole (r=0.03 m, h=3.2 m)
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 3.2, 16), darkMat);
  pole.position.set(-4.2, 1.6, 0.5);
  pole.castShadow = true;
  pole.receiveShadow = true;
  group.add(pole);

  // 2. Chain-link alpha-cutout lattice plane (2.4 × 2.2 m)
  const chainTex = makeChainLinkTexture();
  const chainMat = new THREE.MeshStandardMaterial({
    map: chainTex,
    alphaTest: 0.5,
    side: THREE.DoubleSide,
    roughness: 0.55,
    metalness: 0.5,
  });
  const chainPlane = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 2.2), chainMat);
  chainPlane.position.set(-1.5, 1.1, 0.4);
  chainPlane.castShadow = true;
  chainPlane.receiveShadow = true;
  group.add(chainPlane);

  // 3. Wheel / cylinder flush on ground (r=0.45 m, w=0.28 m)
  const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.28, 32), darkMat);
  wheel.rotation.z = Math.PI / 2;
  wheel.position.set(1.2, 0.45, 0.8);
  wheel.castShadow = true;
  wheel.receiveShadow = true;
  group.add(wheel);

  // 4. Long wall at grazing angle + box pressed flush against wall (joint leak / bias test)
  const wall = new THREE.Mesh(new THREE.BoxGeometry(12, 3.2, 0.22), wallMat);
  wall.position.set(0.0, 1.6, -3.2);
  wall.castShadow = true;
  wall.receiveShadow = true;
  group.add(wall);

  const jointBox = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 0.7), accentMat);
  jointBox.position.set(1.4, 0.35, -3.2 + 0.11 + 0.35);
  jointBox.castShadow = true;
  jointBox.receiveShadow = true;
  group.add(jointBox);

  // 5. Stepped stairs from 0.05 m up to 1.80 m (10 steps)
  const stepCount = 10;
  for (let i = 0; i < stepCount; i++) {
    const h = 0.05 + (i / (stepCount - 1)) * 1.75;
    const step = new THREE.Mesh(new THREE.BoxGeometry(1.1, h, 0.45), i % 2 === 0 ? accentMat : wallMat);
    step.position.set(4.0, h * 0.5, 2.2 - i * 0.45);
    step.castShadow = true;
    step.receiveShadow = true;
    group.add(step);
  }

  // Reference shadow-receiving bar
  const titleLabel = makeLabelSprite(`Shadows ${sunAngleDeg}° / ${frustum}`);
  titleLabel.position.set(0, 4.1, -3.2);
  group.add(titleLabel);

  const applySun = () => {
    const s = weather.sunLight;
    s.target.position.set(0, 0, 0);
    s.position.copy(sunDir).multiplyScalar(115);
    s.target.updateMatrixWorld();
    s.intensity = 2.6;
    s.color.setHex(0xfff1dc);
  };
  applySun();

  return {
    id: 'shadows',
    group,
    cameraPos: new THREE.Vector3(6.8, 4.4, 8.8),
    cameraLookAt: new THREE.Vector3(-0.2, 0.9, -0.8),
    cameraFov: 48,
    update: () => {
      applySun();
    },
    getMetrics: () => {
      const sh = weather.sunLight.shadow;
      const halfExtent = sh.camera.right;
      const mapSize = sh.mapSize.x;
      const texelsPerMeter = +(mapSize / (halfExtent * 2)).toFixed(2);
      return {
        gym: 'shadows',
        frustum,
        sunAngleDeg,
        shadowMapSize: mapSize,
        halfExtent,
        texelsPerMeter,
        cmPerTexel: +(100 / texelsPerMeter).toFixed(2),
        bias: sh.bias,
        normalBias: sh.normalBias,
        radius: sh.radius,
        near: sh.camera.near,
        far: sh.camera.far,
        ready: true,
      };
    },
    dispose: () => {
      chainTex.dispose();
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach((m) => m.dispose());
        }
      });
    },
  };
}

interface MaterialSpec {
  label: string;
  create: (loader: THREE.TextureLoader, onLoaded: () => void) => THREE.MeshStandardMaterial;
}

function loadTex(
  loader: THREE.TextureLoader,
  url: string,
  srgb: boolean,
  onDone: () => void,
): THREE.Texture {
  const tex = loader.load(url, onDone, undefined, onDone);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return tex;
}

function createMaterialsGym(opts: TechGymOptions): TechGymHandle {
  const { params } = opts;
  const pass = (params.get('pass') || 'final') as 'final' | 'albedo' | 'roughness' | 'normal';
  const group = new THREE.Group();
  group.name = 'Gym_Materials';

  const loader = new THREE.TextureLoader();
  let pendingLoads = 0;
  let completedLoads = 0;
  const onDone = () => {
    completedLoads++;
  };
  const track = (url: string, srgb: boolean) => {
    pendingLoads++;
    return loadTex(loader, url, srgb, onDone);
  };

  const specs: MaterialSpec[] = [
    {
      label: 'woodLog',
      create: () =>
        new THREE.MeshStandardMaterial({
          map: track('./assets/textures/wood_diff.jpg', true),
          normalMap: track('./assets/textures/wood_nor.jpg', false),
          roughnessMap: track('./assets/textures/wood_rough.jpg', false),
          normalScale: new THREE.Vector2(0.68, 0.68),
          roughness: 0.68,
          metalness: 0.0,
        }),
    },
    {
      label: 'stoneMasonry',
      create: () =>
        new THREE.MeshStandardMaterial({
          map: track('./assets/textures/stone_diff.jpg', true),
          normalMap: track('./assets/textures/stone_nor.jpg', false),
          roughnessMap: track('./assets/textures/stone_rough.jpg', false),
          normalScale: new THREE.Vector2(1.15, 1.15),
          roughness: 0.80,
          metalness: 0.0,
        }),
    },
    {
      label: 'plasterWall',
      create: () =>
        new THREE.MeshStandardMaterial({
          color: 0xe6d2b5,
          normalMap: track('./assets/textures/plaster_nor.jpg', false),
          roughnessMap: track('./assets/textures/plaster_rough.jpg', false),
          normalScale: new THREE.Vector2(0.42, 0.42),
          roughness: 0.86,
          metalness: 0.0,
        }),
    },
    {
      label: 'knittedWool',
      create: () =>
        new THREE.MeshStandardMaterial({
          color: 0xc23c35,
          normalMap: track('./assets/textures/wool_nor.jpg', false),
          roughnessMap: track('./assets/textures/wool_rough.jpg', false),
          normalScale: new THREE.Vector2(0.88, 0.88),
          roughness: 0.94,
          metalness: 0.0,
        }),
    },
    {
      label: 'reindeerFur',
      create: () => {
        const set = getPBRTextureSet('reindeerFur');
        return new THREE.MeshStandardMaterial({
          color: 0xa6744c,
          map: set.map,
          normalMap: set.normalMap,
          roughnessMap: set.roughnessMap,
          normalScale: new THREE.Vector2(0.16, 0.16),
          roughness: 0.90,
          metalness: 0.0,
        });
      },
    },
    {
      label: 'steel',
      create: () =>
        new THREE.MeshStandardMaterial({
          color: 0xbcbdbc,
          roughness: 0.28,
          metalness: 1.0,
        }),
    },
    {
      label: 'snow',
      create: () =>
        new THREE.MeshStandardMaterial({
          map: track('./assets/textures/snow_diff_1k.jpg', true),
          normalMap: track('./assets/textures/snow_nor_1k.jpg', false),
          roughnessMap: track('./assets/textures/snow_rough_1k.jpg', false),
          normalScale: new THREE.Vector2(0.75, 0.75),
          roughness: 0.72,
          metalness: 0.0,
        }),
    },
  ];

  const backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 14),
    new THREE.MeshStandardMaterial({ color: 0x3b424c, roughness: 0.9, metalness: 0.0 }),
  );
  backdrop.position.set(0, 3.8, -1.2);
  backdrop.receiveShadow = true;
  group.add(backdrop);

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 12),
    new THREE.MeshStandardMaterial({ color: 0x454d58, roughness: 0.88, metalness: 0.0 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, 0, 2);
  floor.receiveShadow = true;
  group.add(floor);

  const sphereGeo = new THREE.SphereGeometry(0.42, 32, 24);
  const cubeGeo = new RoundedBoxGeometry(0.74, 0.74, 0.74, 4, 0.07);
  const planeGeo = new THREE.PlaneGeometry(0.78, 0.78);

  const toPassMaterial = (std: THREE.MeshStandardMaterial): THREE.Material => {
    if (pass === 'final') return std;
    if (pass === 'normal') return new THREE.MeshNormalMaterial();
    if (pass === 'albedo') {
      return new THREE.MeshBasicMaterial({
        color: std.color,
        map: std.map ?? null,
      });
    }
    const r = THREE.MathUtils.clamp(std.roughness, 0, 1);
    return new THREE.MeshBasicMaterial({
      color: new THREE.Color(r, r, r),
      map: std.roughnessMap ?? null,
    });
  };

  specs.forEach((spec, rowIdx) => {
    const y = 0.65 + (specs.length - 1 - rowIdx) * 1.0;
    const xBase = (rowIdx % 2 === 0 ? -1 : 1) * 0.0;
    // Arrange as 7 columns × 3 stacked rows (clearer landscape framing on 1280×720!)
    const colX = -5.4 + rowIdx * 1.8;
    const stdMat = spec.create(loader, onDone);
    const mat = toPassMaterial(stdMat);

    const sphere = new THREE.Mesh(sphereGeo, mat);
    sphere.position.set(colX, 3.1, xBase);
    sphere.castShadow = true;
    sphere.receiveShadow = true;
    group.add(sphere);

    const cube = new THREE.Mesh(cubeGeo, mat);
    cube.position.set(colX, 1.85, xBase);
    cube.rotation.set(0.18, 0.42, 0.0);
    cube.castShadow = true;
    cube.receiveShadow = true;
    group.add(cube);

    const plane = new THREE.Mesh(planeGeo, mat);
    plane.position.set(colX, 0.68, xBase);
    plane.receiveShadow = true;
    group.add(plane);

    const label = makeLabelSprite(spec.label);
    label.position.set(colX, 3.92, xBase);
    group.add(label);
    void y;
  });

  return {
    id: 'materials',
    group,
    cameraPos: new THREE.Vector3(0, 2.3, 9.8),
    cameraLookAt: new THREE.Vector3(0, 2.1, 0),
    cameraFov: 42,
    update: () => {},
    getMetrics: () => ({
      gym: 'materials',
      pass,
      texturesLoaded: completedLoads,
      texturesTotal: pendingLoads,
      ready: completedLoads >= pendingLoads,
      materials: specs.map((s) => s.label),
    }),
    dispose: () => {
      sphereGeo.dispose();
      cubeGeo.dispose();
      planeGeo.dispose();
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach((m) => m.dispose());
        }
      });
    },
  };
}

function projectUV(pos: THREE.Vector3, camera: THREE.PerspectiveCamera): [number, number] {
  const p = pos.clone().project(camera);
  return [+((p.x * 0.5 + 0.5)).toFixed(4), +((-p.y * 0.5 + 0.5)).toFixed(4)];
}

function createLightingGym(opts: TechGymOptions): TechGymHandle {
  const { weather, params } = opts;
  const group = new THREE.Group();
  group.name = 'Gym_Lighting';

  const night = params.get('night') === '1';
  const weatherKind = params.get('weather') || 'sun';
  const nopost = params.get('nopost') === '1';

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 40),
    new THREE.MeshStandardMaterial({ color: 0xd8dee6, roughness: 0.88, metalness: 0.0 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  const standMat = new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.72, metalness: 0.2 });

  // Exact linear grey 18% and white 90% cards
  const grey18Color = new THREE.Color().setRGB(0.18, 0.18, 0.18, THREE.LinearSRGBColorSpace);
  const white90Color = new THREE.Color().setRGB(0.90, 0.90, 0.90, THREE.LinearSRGBColorSpace);

  const grey18Mat = new THREE.MeshStandardMaterial({ color: grey18Color, roughness: 0.96, metalness: 0.0 });
  const white90Mat = new THREE.MeshStandardMaterial({ color: white90Color, roughness: 0.96, metalness: 0.0 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.02, metalness: 1.0 });

  // Left sunlit calibration rig
  const sunCardPos = new THREE.Vector3(-2.6, 1.35, 0);
  const sunCard = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 0.06), grey18Mat);
  sunCard.position.copy(sunCardPos);
  sunCard.castShadow = true;
  sunCard.receiveShadow = true;
  group.add(sunCard);

  const whiteCardPos = new THREE.Vector3(-1.2, 1.35, 0);
  const whiteCard = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 0.06), white90Mat);
  whiteCard.position.copy(whiteCardPos);
  whiteCard.castShadow = true;
  whiteCard.receiveShadow = true;
  group.add(whiteCard);

  const chromeBall = new THREE.Mesh(new THREE.SphereGeometry(0.45, 32, 24), chromeMat);
  chromeBall.position.set(-2.5, 0.45, 1.35);
  chromeBall.castShadow = true;
  group.add(chromeBall);

  const greyBall = new THREE.Mesh(new THREE.SphereGeometry(0.45, 32, 24), grey18Mat);
  greyBall.position.set(-1.1, 0.45, 1.35);
  greyBall.castShadow = true;
  greyBall.receiveShadow = true;
  group.add(greyBall);

  // Right open-shade calibration card (identical 18% grey under opaque overhead canopy)
  const shadeCardPos = new THREE.Vector3(2.4, 1.35, 0);
  const shadeCard = new THREE.Mesh(new THREE.BoxGeometry(1.15, 1.15, 0.06), grey18Mat);
  shadeCard.position.copy(shadeCardPos);
  shadeCard.receiveShadow = true;
  group.add(shadeCard);

  // Wide overhead canopy positioned precisely along +sunDir from shadeCardPos so its shadow ALWAYS covers OPEN SHADE 18%
  const sunDir = weather.sunLight.position.clone().sub(weather.sunLight.target.position).normalize();
  const canopyCenter = shadeCardPos.clone().addScaledVector(sunDir, 3.2 / Math.max(0.25, sunDir.y));
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.14, 3.2), standMat);
  canopy.position.copy(canopyCenter);
  canopy.castShadow = true;
  canopy.receiveShadow = true;
  group.add(canopy);

  const postA = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, canopyCenter.y, 12), standMat);
  postA.position.set(canopyCenter.x + 1.45, canopyCenter.y * 0.5, canopyCenter.z - 1.45);
  postA.castShadow = true;
  group.add(postA);

  const postB = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, canopyCenter.y, 12), standMat);
  postB.position.set(canopyCenter.x + 1.45, canopyCenter.y * 0.5, canopyCenter.z + 1.45);
  postB.castShadow = true;
  group.add(postB);

  const sunLbl = makeLabelSprite('SUN 18%');
  sunLbl.position.set(-2.6, 2.25, 0);
  group.add(sunLbl);
  const whiteLbl = makeLabelSprite('WHITE 90%');
  whiteLbl.position.set(-1.2, 2.25, 0);
  group.add(whiteLbl);
  const shadeLbl = makeLabelSprite('OPEN SHADE 18%');
  shadeLbl.position.set(2.4, 2.25, 0);
  group.add(shadeLbl);

  // Note: sun direction & lights come straight from production WeatherSystem + Sky
  const uvs = {
    sunCardUV: [0, 0] as [number, number],
    whiteCardUV: [0, 0] as [number, number],
    shadeCardUV: [0, 0] as [number, number],
  };

  return {
    id: 'lighting',
    group,
    cameraPos: new THREE.Vector3(0.0, 1.9, 6.9),
    cameraLookAt: new THREE.Vector3(0.0, 1.25, 0.0),
    cameraFov: 44,
    update: (_dt, camera) => {
      const s = weather.sunLight;
      const sd = s.position.clone().sub(s.target.position).normalize();
      const targetHeight = 3.2;
      const scale = targetHeight / Math.max(0.25, sd.y);
      canopy.position.set(
        shadeCardPos.x + sd.x * scale,
        shadeCardPos.y + targetHeight,
        shadeCardPos.z + sd.z * scale,
      );
      postA.position.set(canopy.position.x + 1.45, canopy.position.y * 0.5, canopy.position.z - 1.45);
      postB.position.set(canopy.position.x + 1.45, canopy.position.y * 0.5, canopy.position.z + 1.45);
      uvs.sunCardUV = projectUV(sunCardPos, camera);
      uvs.whiteCardUV = projectUV(whiteCardPos, camera);
      uvs.shadeCardUV = projectUV(shadeCardPos, camera);
    },
    getMetrics: () => ({
      gym: 'lighting',
      weather: weatherKind,
      night,
      nopost,
      sunIntensity: +weather.sunLight.intensity.toFixed(3),
      hemiIntensity: +weather.hemiLight.intensity.toFixed(3),
      fogDensity: weather.fog.density,
      ...uvs,
      ready: true,
    }),
    dispose: () => {
      group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          const mats = Array.isArray(o.material) ? o.material : [o.material];
          mats.forEach((m) => m.dispose());
        }
      });
    },
  };
}

export function createTechGym(kind: TechGymId, opts: TechGymOptions): TechGymHandle {
  if (kind === 'shadows') return createShadowsGym(opts);
  if (kind === 'materials') return createMaterialsGym(opts);
  return createLightingGym(opts);
}
