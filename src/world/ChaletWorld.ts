import { HobbitonVillage, type VillageZoneInfo } from './HobbitonVillage';
import { villageFloor, villageWalkHeight } from './VillageLayout';
import * as THREE from 'three';
import { DEFAULT_CHALET_BOUNDS, type ChaletBounds } from '../player/CameraController';
import { createGltfLoader } from '../core/GltfLoader';
import type { AssetProgress } from '../core/AssetProgress';
import type { InteractablePrompt, Vec3, WeatherState } from '../core/Contracts';
import { createSnowMaterial, type SnowUniforms } from '../render/SnowMaterial';
import { LightPools, radialTexture, type LightPool } from '../render/LightPools';
import { AlpineMountainRange } from '../render/AlpineMountains';
import { applyPBRTexturesToModel, ensureModelUVs, getPBRTextureSet } from '../render/PBRTextures';
import { createLightBerryGeometry } from '../render/LightBerryGeometry';
import { buildChaletFestiveDecor, type ChaletFestiveHandles } from './ChaletFestiveDecor';
import { FriendlyGrinchRig } from './FriendlyGrinch';
import { RUDOLF_SNOWBALL_PILE_POS, YardSnowballFight, type YardSnowballEvent } from '../gameplay/SnowballFight';

export interface ChaletInteractable extends InteractablePrompt {
  position: THREE.Vector3;
  radius: number;
  zone: 'chalet' | 'yard';
}

interface BoxCollider2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface CircleCollider2D {
  x: number;
  z: number;
  radius: number;
}

const WALK_PLAYER_RADIUS = 0.32;
// Matches gallery() in art/blender/build_chalet.py. The upper landing is behind the cutout.
const STAIRS = { minX: 5.35, maxX: 6.85, bottomZ: -0.8, topZ: -4.6, height: 3.55 };
const ROOM = { minX: -6.85, maxX: 6.85, minZ: -5.95, maxZ: 5.95 };
const YARD = { minX: -32.5, maxX: 32.5, minZ: -55.5, maxZ: 12.8 };
const RACK_Z = -17.5;

interface CourtyardAnimalLeg {
  hip: THREE.Object3D;
  shin: THREE.Object3D | null;
  isFront: boolean;
  phaseShift: number;
}

interface CourtyardAnimal {
  root: THREE.Object3D;
  head: THREE.Object3D | null;
  legs: CourtyardAnimalLeg[];
  kind: 'deer' | 'sheep';
  homeX: number;
  homeZ: number;
  radiusX: number;
  radiusZ: number;
  speed: number;
  phase: number;
  gaitPhase: number;
  baseScale: number;
}

const FLAME_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FLAME_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform float uBoost;
varying vec2 vUv;

float fHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.5);
  return fract(p.x * p.y);
}

float fNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(fHash(i), fHash(i + vec2(1.0, 0.0)), u.x),
    mix(fHash(i + vec2(0.0, 1.0)), fHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

void main() {
  vec2 uv = vUv;
  float n1 = fNoise(vec2(uv.x * 4.5, uv.y * 4.0 - uTime * 3.8));
  float n2 = fNoise(vec2(uv.x * 9.0 + 3.1, uv.y * 7.5 - uTime * 6.2));
  float turb = n1 * 0.65 + n2 * 0.35;

  float centeredX = abs(uv.x - 0.5) * 2.0;
  float taper = mix(0.95, 0.08, pow(uv.y, 0.85));
  float heightLimit = mix(0.76, 1.0, uBoost);
  float shape = smoothstep(taper, taper - 0.42, centeredX + (turb - 0.5) * 0.55);
  shape *= smoothstep(heightLimit, heightLimit - 0.35, uv.y + (turb - 0.5) * 0.25);
  shape *= smoothstep(0.0, 0.14, uv.y);

  if (shape < 0.03) discard;

  vec3 core = vec3(2.4, 1.95, 0.85);
  vec3 mid = vec3(2.0, 0.72, 0.14);
  vec3 tip = vec3(1.15, 0.18, 0.04);

  vec3 col = mix(core, mid, smoothstep(0.1, 0.55, uv.y));
  col = mix(col, tip, smoothstep(0.5, 0.92, uv.y));
  col *= (1.0 + uBoost * 0.45);

  gl_FragColor = vec4(col, shape * 0.92);
}
`;

export class ChaletWorld {
  public readonly group: THREE.Group;

  private readonly loader = createGltfLoader();
  private readonly disposableGeos: THREE.BufferGeometry[] = [];
  private readonly disposableMats: THREE.Material[] = [];
  private readonly disposableTextures: THREE.Texture[] = [];

  private readonly fireLight: THREE.PointLight;
  private readonly cabinFillLight: THREE.PointLight;
  private readonly mobileLiteLights: boolean;
  private porchLight: THREE.PointLight | null = null;
  private exteriorWindowGlowMats: THREE.MeshStandardMaterial[] = [];
  private readonly flameUniforms = {
    uTime: { value: 0 },
    uBoost: { value: 0 },
  };
  private flameGroup: THREE.Group | null = null;
  private emberPoints: THREE.Points | null = null;
  private emberPositions: Float32Array | null = null;
  private emberPhases: Float32Array | null = null;
  private fireBoost = 0;

  // Steaming hot cocoa wisps
  private tableMug: THREE.Object3D | null = null;
  private mugVisible = true;
  private readonly cocoaMugOrigin = new THREE.Vector3(1.05, 0.606, 0.85);
  private steamPoints: THREE.Points | null = null;
  private steamPositions: Float32Array | null = null;
  private steamPhases: Float32Array | null = null;

  private readonly bowlOrigin = new THREE.Vector3(1.05, 0.72, 2.45);
  private readonly tangerines: THREE.Mesh[] = [];
  private refillIn = 0;
  private citrusBurst: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial> | null = null;
  private burstAge = 0;
  private festiveDecor: ChaletFestiveHandles | null = null;
  private sofaGrinch: FriendlyGrinchRig | null = null;
  private yardSnowballFight: YardSnowballFight | null = null;

  // Swinging front exit door state + exterior New Year wreath & jingle bells
  private doorHingePivot: THREE.Group | null = null;
  private doorBellsPivot: THREE.Group | null = null;
  private doorWreathBulbMat: THREE.MeshStandardMaterial | null = null;
  private readonly doorWorldPos = new THREE.Vector3(0, 0, -6.5);
  private doorOpenTimer = 0;
  private doorOpenAmount = 0;
  private readonly lastPlayerPos = new THREE.Vector3(0, 0, 0);
  private hasPlayerPos = false;

  // Persistent cloven hoofprints stamped in snowy yard while Rudolf walks around
  private readonly maxFootprints = 180;
  private footprintMesh: THREE.InstancedMesh | null = null;
  private footprintCursor = 0;
  private footprintCount = 0;
  private footprintNextSide: -1 | 1 = -1;
  private footprintStrideAccum = 0;
  private readonly lastFootprintCheckPos = new THREE.Vector3();
  private hasLastFootprintCheck = false;
  private readonly fpDummy = new THREE.Object3D();

  // Dynamic contact shadow anchor centers
  private readonly sofaShadowCenter = new THREE.Vector3(4.25, 0.042, 2.2);
  private readonly tableShadowCenter = new THREE.Vector3(1.05, 0.042, 1.75);
  private readonly treeShadowCenter = new THREE.Vector3(-5.6, 0.014, 4.8);
  private readonly hearthShadowCenter = new THREE.Vector3(-2.85, 0.014, 1.15);

  private readonly fireplaceOrigin = new THREE.Vector3(-2.85, 0.398, 1.15);
  private readonly interactables: ChaletInteractable[];
  private chaletBoxColliders: BoxCollider2D[] = [];
  private chaletCircleColliders: CircleCollider2D[] = [];
  private readonly loftBoxColliders: BoxCollider2D[] = [];
  private readonly cameraOccluders: { object: THREE.Object3D; box: THREE.Box3 }[] = [];
  private readonly sightLine = new THREE.Ray();
  private readonly sightHit = new THREE.Vector3();
  private village: HobbitonVillage | null = null;
  private yardBoxColliders: BoxCollider2D[] = [];
  private yardCircleColliders: CircleCollider2D[] = [];
  private readonly interiorEnvMaterials: THREE.MeshStandardMaterial[] = [];
  private interiorEnvRT: THREE.WebGLRenderTarget | null = null;
  private propContactShadows: THREE.InstancedMesh | null = null;
  private readonly courtyardAnimals: CourtyardAnimal[] = [];
  private backdropMountains: AlpineMountainRange | null = null;
  private loaded = false;

  constructor(options?: { mobileLiteLights?: boolean }) {
    this.mobileLiteLights = Boolean(options?.mobileLiteLights);
    this.group = new THREE.Group();
    this.group.name = 'ChaletWorld';

    // Cozy flickering fireplace light (kept low & compact so it never bleeds through ceiling flue!)
    this.fireLight = new THREE.PointLight(0xff8432, 7.6, 8.2, 1.85);
    this.fireLight.position.set(this.fireplaceOrigin.x + 0.23, 0.62, this.fireplaceOrigin.z);
    this.fireLight.castShadow = false;
    this.group.add(this.fireLight);

    // Soft warm interior timber ceiling glow (boosted on mobile to replace secondary accent lights)
    this.cabinFillLight = new THREE.PointLight(
      0xffd29d,
      this.mobileLiteLights ? 7.4 : 5.4,
      this.mobileLiteLights ? 20 : 18,
      1.4,
    );
    this.cabinFillLight.position.set(0, 4.65, 0);
    this.group.add(this.cabinFillLight);

    if (!this.mobileLiteLights) {
      const artWash = new THREE.PointLight(0xffcf88, 3.5, 6.5, 1.5);
      artWash.position.set(6.27, 2.55, 1.65);
      const chandelier = new THREE.PointLight(0xffdfb1, 3.4, 6, 1.65);
      chandelier.position.set(-5.6, 2.13, 0.4);
      const loftLamp = new THREE.PointLight(0xffbf78, 2.15, 5, 1.6);
      loftLamp.position.set(-6.48, 4.99, 2.42);
      this.group.add(artWash, chandelier, loftLamp);
    }

    this.interactables = [
      {
        id: 'fireplace',
        label: 'Подбросить дрова в камин',
        keyHint: 'E',
        position: new THREE.Vector3(-2.225, 0, 1.15),
        radius: 2.2,
        zone: 'chalet',
      },
      {
        id: 'sofa',
        label: 'Отдохнуть у окна',
        keyHint: 'E',
        position: new THREE.Vector3(3.4, 0, 2.2),
        radius: 2.1,
        zone: 'chalet',
      },
      {
        id: 'cocoa',
        label: 'Выпить горячее какао',
        keyHint: 'E',
        position: new THREE.Vector3(1.05, 0, 0.85),
        radius: 1.9,
        zone: 'chalet',
      },
      {
        id: 'tangerines',
        label: 'Съесть мандаринку',
        keyHint: 'E',
        position: new THREE.Vector3(1.05, 0, 2.45),
        radius: 1.9,
        zone: 'chalet',
      },
      {
        id: 'chess',
        label: 'Сыграть в шахматы с Груммом',
        keyHint: 'E',
        position: new THREE.Vector3(1.35, 3.55, -4.55),
        radius: 2.35,
        zone: 'chalet',
      },
      {
        id: 'door_exit',
        label: 'Выйти во двор',
        keyHint: 'E',
        position: new THREE.Vector3(0, 0, -5.85),
        radius: 1.9,
        zone: 'chalet',
      },
      {
        id: 'door_enter',
        label: 'Войти в шале',
        keyHint: 'E',
        position: new THREE.Vector3(0, 0, -7.25),
        radius: 2.0,
        zone: 'yard',
      },
      {
        id: 'ski_rack',
        label: 'Выбрать лыжи, сноуборд, санки или ледянку',
        keyHint: 'E',
        position: new THREE.Vector3(0, 0, RACK_Z + 0.25),
        radius: 3.15,
        zone: 'yard',
      },
      {
        id: 'snowballs',
        label: 'Взять снежок (игра с Груммом)',
        keyHint: 'E',
        position: new THREE.Vector3(RUDOLF_SNOWBALL_PILE_POS.x, 0, RUDOLF_SNOWBALL_PILE_POS.z),
        radius: 2.35,
        zone: 'yard',
      },
    ];
  }

  public async load(snowUniforms?: SnowUniforms, progress?: AssetProgress): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;

    const snowMat = createSnowMaterial(snowUniforms);
    this.disposableMats.push(snowMat);

    // Load GLBs in parallel, falling back gracefully if any asset is absent
    const [chaletGltf, propsGltf, spruceGltf, wildlifeGltf, rudolfGltf, chaletsGltf, floorGI] = await Promise.all([
      this.tryLoadGltf('./assets/chalet.glb?v=7', progress),
      this.tryLoadGltf('./assets/props.glb?v=7', progress),
      this.tryLoadGltf('./assets/spruce.glb?v=10', progress),
      this.tryLoadGltf('./assets/wildlife.glb?v=4', progress),
      this.tryLoadGltf('./assets/rudolf.glb?v=8', progress),
      this.tryLoadGltf('./assets/alpine_chalets.glb?v=4'),
      new THREE.TextureLoader().loadAsync('./assets/textures/chalet_gi_lightmap.webp').catch(() => null),
    ]);

    // A cached single-storey asset would put walls across the new walking routes.
    const chalet = chaletGltf?.scene.getObjectByName('ChaletStairs') ? chaletGltf.scene : null;
    if (chalet) {
      this.setupLoadedChalet(chalet);
      if (floorGI) this.addFloorGI(floorGI);
    } else {
      floorGI?.dispose();
      this.buildFallbackChalet();
    }

    if (propsGltf) applyPBRTexturesToModel(propsGltf.scene, 'props');
    if (spruceGltf) applyPBRTexturesToModel(spruceGltf.scene, 'tree');
    if (chaletsGltf) applyPBRTexturesToModel(chaletsGltf.scene, 'chalets');

    this.buildAnimatedFireplace();
    this.buildCocoaSteam();
    this.buildContactShadows(!!floorGI && !!chalet);
    this.buildExteriorChaletLighting();
    this.buildSnowyYard(
      snowMat,
      propsGltf?.scene ?? null,
      spruceGltf?.scene ?? null,
      rudolfGltf?.scene ?? null,
      wildlifeGltf?.scene ?? null,
      chaletsGltf?.scene ?? null,
    );
    this.buildCourtyardWildlife(wildlifeGltf?.scene ?? null);
    this.buildYardFootprints();
    this.buildFriendlyGrinches();
    this.buildScenicValleyBackdrop(snowMat, spruceGltf?.scene ?? null);
  }

  private async tryLoadGltf(
    url: string,
    progress?: AssetProgress,
  ): Promise<{ scene: THREE.Group } | null> {
    const name = url.slice(url.lastIndexOf('/') + 1, url.indexOf('.glb'));
    try {
      const gltf = await this.loader.loadAsync(url, (e) => progress?.update(name, e.loaded));
      return gltf;
    } catch {
      return null;
    } finally {
      progress?.settle(name);
    }
  }

  private setupLoadedChalet(root: THREE.Group): void {
    if (root.name !== 'FallbackChalet') {
      root.name = 'LoadedChaletGLB';
      const chalet = root.getObjectByName('ChaletRoot') ?? root;
      for (const piece of chalet.children) {
        // The global matcher treats "Wall" and "Bench" as wood, even for plaster and granite.
        if (!['ChaletFloor', 'Fireplace', 'BrassWallArt'].includes(piece.name)) {
          applyPBRTexturesToModel(piece, 'chalet');
        }
      }
    }
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mat = obj.material;
        if (mat.name?.startsWith('Smoked_Oak')) {
          // Keep the dark stain when the shared wood map upgrades to the photographic texture.
          const wood = getPBRTextureSet('woodLog');
          ensureModelUVs(obj, 0.39);
          mat.map = wood.map;
          mat.normalMap = wood.normalMap;
          mat.roughnessMap = wood.roughnessMap;
          mat.roughness = 0.44;
          mat.normalScale.set(0.28, 0.28);
          mat.color.multiplyScalar(1.55);
          this.interiorEnvMaterials.push(mat);
        } else if (mat.name === 'Slate_Monolith' || mat.name === 'Granite_Bench') {
          const rock = getPBRTextureSet('graniteRock');
          ensureModelUVs(obj, 0.68);
          mat.normalMap = rock.normalMap;
          mat.roughnessMap = rock.roughnessMap;
          mat.roughness = mat.name === 'Slate_Monolith' ? 0.68 : 0.42;
          mat.normalScale.setScalar(mat.name === 'Slate_Monolith' ? 0.14 : 0.25);
        } else if (mat.name === 'Plaster_Wall') {
          const plaster = getPBRTextureSet('plasterWall');
          ensureModelUVs(obj, 0.52);
          mat.normalMap = plaster.normalMap;
          mat.roughnessMap = plaster.roughnessMap;
          mat.roughness = 0.86;
          mat.normalScale.setScalar(0.36);
        } else if (/Wood_Warm|Timber|Cladding|Rafter|Board|Beam|Chair_Wood|DiningTable/i.test(mat.name || obj.name)) {
          if (mat instanceof THREE.MeshStandardMaterial) {
            mat.roughness = 0.56;
            mat.metalness = 0.05;
            if (/Cladding/i.test(obj.name) || /Dark_Timber|Oak_Timber|Timber_Honey/i.test(mat.name || '')) {
              mat.color.lerp(new THREE.Color(0x6e4d35), 0.72);
            }
          }
        } else if (/Black_Steel|Steel|Iron|Mullion|Dark_Metal|Frame/i.test(mat.name || obj.name)) {
          if (mat instanceof THREE.MeshStandardMaterial) {
            mat.roughness = 0.28;
            mat.metalness = 1.0;
            mat.envMapIntensity = 0.85;
            this.interiorEnvMaterials.push(mat);
          }
        } else if (/Sofa|Fabric|Rug|Carpet|Curtain|Pillow|Wool|Boucle/i.test(mat.name || obj.name)) {
          if (mat instanceof THREE.MeshStandardMaterial) {
            mat.roughness = 0.92;
            mat.metalness = 0.0;
          }
        } else if (/glass/i.test(mat.name || obj.name) && mat.transparent) {
          if (mat instanceof THREE.MeshStandardMaterial) {
            mat.roughness = Math.max(mat.roughness, 0.48);
            mat.metalness = 0.0;
            mat.envMapIntensity = 0.35;
            this.interiorEnvMaterials.push(mat);
          }
        }
        // The photo grain runs along V. Follow the length of the horizontal timbers.
        if (/^(Rafter_|Cladding|Board|Window_Header|Window_Sill)/.test(obj.name)) {
          const uv = obj.geometry.getAttribute('uv');
          if (uv) {
            for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), -uv.getX(i) * 0.66);
            uv.needsUpdate = true;
          }
        }

        if (mat.transparent || obj.name.startsWith('Halo_')) {
          obj.castShadow = false;
          mat.depthWrite = false;
        }
      }
    });

    root.updateMatrixWorld(true);

    this.chaletBoxColliders = [];
    this.chaletCircleColliders = [];
    const solid = (name: string, colliders = this.chaletBoxColliders) => {
      const obj = root.getObjectByName(name);
      if (!obj) return;
      const box = new THREE.Box3().setFromObject(obj, true);
      if (box.isEmpty()) return;
      colliders.push({
        minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z,
      });
      return box;
    };
    const align = (id: InteractablePrompt['id'], pos: THREE.Vector3) => {
      const prompt = this.interactables.find((item) => item.id === id);
      prompt?.position.set(pos.x, 0, pos.z);
    };

    const hearth = solid('GraniteBench') ?? solid('Fireplace');
    if (hearth) {
      hearth.getCenter(this.hearthShadowCenter).y = 0.014;
      this.fireplaceOrigin.copy(this.hearthShadowCenter).y = 0.398;
      root.getObjectByName('FireplaceEmbers')?.getWorldPosition(this.fireplaceOrigin);
      this.fireLight.position.copy(this.fireplaceOrigin).add(new THREE.Vector3(0.23, 0.48, 0));
      align('fireplace', new THREE.Vector3(hearth.max.x, 0, this.fireplaceOrigin.z));
    }

    // One box per seat group and per dining chair. Never fill the aisle between pieces.
    const main = solid('SofaMain') ?? solid('AlpineSofa');
    if (main) {
      main.getCenter(this.sofaShadowCenter).y = 0.042;
      align('sofa', new THREE.Vector3(main.min.x, 0, this.sofaShadowCenter.z));
    }
    solid('SofaAccent');
    solid('SwivelChair_0');
    solid('SwivelChair_1');
    for (let i = 0; i < 4; i++) {
      const name = 'GalleryPost_' + i;
      solid(name);
      const post = root.getObjectByName(name);
      if (post) this.registerCameraOccluder(post);
    }
    for (const name of ['ReadingChair', 'Bookshelf', 'ReadingLamp']) solid(name, this.loftBoxColliders);
    // Solid 2nd-floor Chess Lounge table & chairs so Rudolf walks around them cleanly
    this.loftBoxColliders.push({ minX: 0.72, maxX: 1.98, minZ: -5.18, maxZ: -3.92 });
    solid('DiningTable');
    root.getObjectByName('DiningNook')?.children.forEach((child) => {
      if (child.name.startsWith('DiningChair_')) solid(child.name);
    });
    solid('CoffeeTable')?.getCenter(this.tableShadowCenter).setY(0.042);
    const mug = root.getObjectByName('CocoaMug');
    if (mug) {
      this.tableMug = mug;
      mug.visible = this.mugVisible;
      // Anchor steam to the liquid, even when the candy straw rises above the rim.
      (mug.getObjectByName('Cocoa') ?? mug).getWorldPosition(this.cocoaMugOrigin);
      this.cocoaMugOrigin.y += 0.022;
      align('cocoa', this.cocoaMugOrigin);
    }
    const bowl = root.getObjectByName('TangerineBowl');
    if (bowl) {
      bowl.getWorldPosition(this.bowlOrigin);
      this.bowlOrigin.y = new THREE.Box3().setFromObject(bowl).max.y + 0.025;
      align('tangerines', this.bowlOrigin);
      bowl.traverse((obj) => {
        if (obj instanceof THREE.Mesh && /^Tangerine_\d+$/.test(obj.name)) this.tangerines.push(obj);
      });
      this.tangerines.sort((a, b) => b.matrixWorld.elements[13] - a.matrixWorld.elements[13]);
    }
    const tree = root.getObjectByName('ChristmasTree');
    if (tree) {
      const bounds = new THREE.Box3().setFromObject(tree, true);
      const size = bounds.getSize(new THREE.Vector3());
      tree.getWorldPosition(this.treeShadowCenter).y = 0.014;
      this.chaletCircleColliders.push({
        x: this.treeShadowCenter.x, z: this.treeShadowCenter.z, radius: Math.max(size.x, size.z) / 2,
      });
    }
    const art = root.getObjectByName('BrassWallArt');
    if (art) this.lightBrassDiscs(art);

    // Mount glowing red Christmas tree star + gift boxes, steaming roast-duck dining banquet,
    // and 2nd-floor chess lounge, plants, glowing LED reindeer & Rudolf travel paintings
    this.festiveDecor = buildChaletFestiveDecor(
      root,
      this.loftBoxColliders,
      (sz, stops) => this.createSoftRadialTexture(sz, stops),
    );
    this.group.add(this.festiveDecor.group);

    // Setup hinged swinging FrontExitDoor (keeps DoorFrame posts fixed while swinging the leaf + handle + wreath!)
    const doorNode = root.getObjectByName('FrontExitDoor');
    if (doorNode) {
      doorNode.getWorldPosition(this.doorWorldPos);
      this.doorWorldPos.y = 0;

      const movableChildren = doorNode.children.filter(
        (child) => !child.name.toLowerCase().includes('frame'),
      );
      if (movableChildren.length > 0) {
        const invDoorMat = new THREE.Matrix4().copy(doorNode.matrixWorld).invert();
        const leafBox = new THREE.Box3();
        for (const child of movableChildren) {
          const childBox = new THREE.Box3().setFromObject(child);
          childBox.applyMatrix4(invDoorMat);
          leafBox.union(childBox);
        }
        const hingeX = Number.isFinite(leafBox.min.x) ? leafBox.min.x : -0.82;
        const pivot = new THREE.Group();
        pivot.name = 'FrontExitDoorHinge';
        pivot.position.set(hingeX, 0, 0);
        doorNode.add(pivot);
        doorNode.updateMatrixWorld(true);
        for (const child of movableChildren) {
          pivot.attach(child);
        }
        this.doorHingePivot = pivot;
        this.decorateFrontDoor(pivot, leafBox, hingeX);
      }
    }

    this.group.add(root);
  }

  private lightBrassDiscs(art: THREE.Object3D): void {
    const halos = art.children.filter((piece) => piece.name.startsWith('Halo_'));
    if (!halos.length) return;
    const texture = this.createSoftRadialTexture(96, [
      [0, 'rgba(255,235,197,1)'], [0.42, 'rgba(255,218,156,0.84)'],
      [0.65, 'rgba(255,189,108,0.28)'], [1, 'rgba(255,156,80,0)'],
    ]);
    const glow = new THREE.InstancedMesh(
      this.trackGeo(new THREE.PlaneGeometry(0.9, 0.9)),
      this.trackMat(new THREE.MeshBasicMaterial({
        map: texture, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      })), halos.length,
    );
    glow.name = 'BrassBacklight';
    halos.forEach((halo, i) => {
      const matrix = new THREE.Matrix4().makeRotationY(-Math.PI / 2);
      matrix.setPosition(halo.position.x - 0.007, halo.position.y, halo.position.z);
      glow.setMatrixAt(i, matrix);
    });
    art.add(glow);
  }

  /**
   * Restyles the chalet front door into a contrasting festive Alpine forest-green timber door
   * with warm honey-oak molding, brass hardware, and a lush exterior New Year pine wreath
   * adorned with a crimson velvet bow, round red berries, twinkling fairy lights, and
   * three swaying metallic golden jingle bells (mounted on the door pivot so it swings with the door!).
   */
  private decorateFrontDoor(pivot: THREE.Group, leafBox: THREE.Box3, hingeX: number): void {
    const centerX = (Number.isFinite(leafBox.min.x) && Number.isFinite(leafBox.max.x)
      ? (leafBox.min.x + leafBox.max.x) * 0.5
      : 0) - hingeX;
    const minZ = Number.isFinite(leafBox.min.z) ? leafBox.min.z : -0.055;
    const leafW = Number.isFinite(leafBox.max.x - leafBox.min.x)
      ? Math.max(1.2, leafBox.max.x - leafBox.min.x)
      : 1.64;
    const leafH = Number.isFinite(leafBox.max.y - leafBox.min.y)
      ? Math.max(2.0, leafBox.max.y - leafBox.min.y)
      : 2.3;

    // 1. Repaint the door leaf planks into rich festive Alpine pine-emerald so it stands out
    //    warmly against the brown timber facade while preserving woodgrain bump relief
    pivot.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const n = obj.name.toLowerCase();
      if (n.includes('handle') || n.includes('wreath') || n.includes('bow') || n.includes('brass')) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (let i = 0; i < mats.length; i++) {
        const m = mats[i];
        if (!(m instanceof THREE.MeshStandardMaterial)) continue;
        const cloned = this.trackMat(m.clone());
        // Distinguish raised rail/trim strips in warm honey-oak vs deep festive alpine green panels
        if (n.includes('rail') || n.includes('trim') || n.includes('bar') || n.includes('strip')) {
          cloned.color.setHex(0xb87d42);
          cloned.roughness = 0.62;
        } else {
          cloned.color.setHex(0x23523d);
          cloned.roughness = 0.58;
        }
        cloned.needsUpdate = true;
        if (Array.isArray(obj.material)) obj.material[i] = cloned;
        else obj.material = cloned;
      }
    });

    const exteriorZ = minZ - 0.014;
    const decor = new THREE.Group();
    decor.name = 'FrontDoorFestiveDecor';
    pivot.add(decor);

    // 2. Warm sculpted honey-oak raised border & cross-molding framing the painted green door
    const trimMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xc28a4e, roughness: 0.56, metalness: 0.06 }),
    );
    const ironMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x26292f, roughness: 0.45, metalness: 0.78 }),
    );
    const brassMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf0c25a, roughness: 0.22, metalness: 0.9 }),
    );

    const frameT = 0.055;
    const trimDepth = 0.022;
    const trimTop = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(leafW - 0.16, frameT, trimDepth)), trimMat);
    trimTop.position.set(centerX, leafH - 0.12, exteriorZ);
    const trimBot = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(leafW - 0.16, frameT, trimDepth)), trimMat);
    trimBot.position.set(centerX, 0.14, exteriorZ);
    const trimMid = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(leafW - 0.2, 0.07, trimDepth)), trimMat);
    trimMid.position.set(centerX, 1.02, exteriorZ);
    const trimL = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(frameT, leafH - 0.26, trimDepth)), trimMat);
    trimL.position.set(centerX - leafW * 0.5 + 0.11, leafH * 0.5, exteriorZ);
    const trimR = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(frameT, leafH - 0.26, trimDepth)), trimMat);
    trimR.position.set(centerX + leafW * 0.5 - 0.11, leafH * 0.5, exteriorZ);
    decor.add(trimTop, trimBot, trimMid, trimL, trimR);

    // Forged Alpine strap hinges on the hinge edge + polished brass ring handle on the latch edge
    for (const hy of [0.46, 1.84]) {
      const strap = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.46, 0.06, 0.024)), ironMat);
      strap.position.set(centerX - leafW * 0.5 + 0.28, hy, exteriorZ - 0.008);
      decor.add(strap);
    }
    const handlePlate = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.08, 0.24, 0.024)), brassMat);
    handlePlate.position.set(centerX + leafW * 0.5 - 0.19, 1.04, exteriorZ - 0.01);
    const handleKnob = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.045, 14, 12)), brassMat);
    handleKnob.position.set(centerX + leafW * 0.5 - 0.19, 1.04, exteriorZ - 0.065);
    decor.add(handlePlate, handleKnob);

    // 3. Lush 3D New Year Pine Wreath centered on the upper door exterior (facing -Z yard!)
    const wreathGroup = new THREE.Group();
    wreathGroup.name = 'ExteriorNewYearWreath';
    wreathGroup.position.set(centerX, 1.58, exteriorZ - 0.045);
    decor.add(wreathGroup);

    const pineDeepMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x164a2b, roughness: 0.78, metalness: 0.02 }),
    );
    const pineBrightMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x22683b, roughness: 0.74, metalness: 0.02 }),
    );
    const frostTipMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xeaf4ff, roughness: 0.86 }),
    );
    const bowMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xcf1f2e, roughness: 0.42, metalness: 0.04 }),
    );
    const berryMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xe62632, roughness: 0.24, metalness: 0.08 }),
    );
    const goldBellMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffd15c,
        emissive: new THREE.Color(0x5a3a08),
        emissiveIntensity: 0.25,
        roughness: 0.18,
        metalness: 0.92,
      }),
    );
    this.doorWreathBulbMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff3c4,
        emissive: new THREE.Color(0xffbd4a),
        emissiveIntensity: 2.6,
        roughness: 0.2,
      }),
    );

    const wreathR = 0.30;
    const baseRing = new THREE.Mesh(
      this.trackGeo(new THREE.TorusGeometry(wreathR, 0.072, 12, 32)),
      pineDeepMat,
    );
    wreathGroup.add(baseRing);

    // Layered radiating pine bough tufts & soft snow-dusted accents for rich fluffy volume
    const tuftGeo = this.trackGeo(new THREE.ConeGeometry(0.068, 0.18, 7));
    const snowDotGeo = this.trackGeo(new THREE.SphereGeometry(0.026, 8, 6));
    const berryGeo = this.trackGeo(new THREE.SphereGeometry(0.022, 10, 8));
    const bulbGeo = this.trackGeo(new THREE.SphereGeometry(0.018, 8, 8));

    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2;
      const cx = Math.cos(ang) * wreathR;
      const cy = Math.sin(ang) * wreathR;

      const tuft = new THREE.Mesh(tuftGeo, i % 2 === 0 ? pineBrightMat : pineDeepMat);
      tuft.position.set(cx, cy, -0.025 + (i % 2) * 0.012);
      tuft.rotation.z = ang - Math.PI * 0.22;
      tuft.rotation.x = 0.28;
      wreathGroup.add(tuft);

      if (i % 3 === 0) {
        const frost = new THREE.Mesh(snowDotGeo, frostTipMat);
        frost.position.set(cx * 1.08, cy * 1.08, -0.065);
        frost.scale.set(1.2, 0.85, 0.65);
        wreathGroup.add(frost);
      }

      if (i % 2 === 1) {
        const berry = new THREE.Mesh(berryGeo, berryMat);
        berry.position.set(cx * 0.94, cy * 0.94, -0.072);
        wreathGroup.add(berry);
      }

      if (i % 2 === 0) {
        const bulb = new THREE.Mesh(bulbGeo, this.doorWreathBulbMat);
        bulb.position.set(cx * 1.02, cy * 1.02, -0.078);
        wreathGroup.add(bulb);
      }
    }

    // Sculpted festive crimson velvet bow at top of the wreath
    const bowGroup = new THREE.Group();
    bowGroup.position.set(0, wreathR + 0.02, -0.075);
    const knot = new THREE.Mesh(this.trackGeo(new THREE.SphereGeometry(0.044, 12, 10)), bowMat);
    knot.scale.set(1.15, 0.95, 0.8);
    bowGroup.add(knot);
    for (const side of [-1, 1]) {
      const loop = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(0.068, 0.026, 8, 16)), bowMat);
      loop.position.set(side * 0.075, 0.022, -0.008);
      loop.rotation.z = side * -0.35;
      loop.scale.set(1.25, 0.82, 0.65);
      bowGroup.add(loop);

      const tail = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.042, 0.16, 0.014)), bowMat);
      tail.position.set(side * 0.052, -0.095, 0.008);
      tail.rotation.z = side * 0.34;
      bowGroup.add(tail);
    }
    wreathGroup.add(bowGroup);

    // 4. Three gleaming golden jingle bells suspended from the wreath center (gently swaying!)
    const bellsPivot = new THREE.Group();
    bellsPivot.name = 'DoorJingleBells';
    bellsPivot.position.set(0, wreathR - 0.04, -0.078);
    wreathGroup.add(bellsPivot);
    this.doorBellsPivot = bellsPivot;

    const bellConfigs: Array<{ x: number; drop: number; tiltZ: number; scale: number }> = [
      { x: -0.082, drop: 0.22, tiltZ: 0.22, scale: 0.88 },
      { x: 0.0, drop: 0.29, tiltZ: 0.0, scale: 1.05 },
      { x: 0.082, drop: 0.22, tiltZ: -0.22, scale: 0.88 },
    ];
    const bellTopGeo = this.trackGeo(new THREE.SphereGeometry(0.044, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55));
    const bellBodyGeo = this.trackGeo(new THREE.CylinderGeometry(0.042, 0.068, 0.085, 16));
    const bellRimGeo = this.trackGeo(new THREE.TorusGeometry(0.068, 0.011, 8, 18));
    bellRimGeo.rotateX(Math.PI / 2);
    const clapperGeo = this.trackGeo(new THREE.SphereGeometry(0.018, 10, 8));

    for (const cfg of bellConfigs) {
      const ribbon = new THREE.Mesh(
        this.trackGeo(new THREE.CylinderGeometry(0.008, 0.008, cfg.drop, 6)),
        bowMat,
      );
      ribbon.position.set(cfg.x * 0.55, -cfg.drop * 0.5, 0);
      ribbon.rotation.z = Math.atan2(cfg.x, cfg.drop);
      bellsPivot.add(ribbon);

      const bell = new THREE.Group();
      bell.position.set(cfg.x, -cfg.drop, -0.006);
      bell.rotation.z = cfg.tiltZ;
      bell.scale.setScalar(cfg.scale);

      const crown = new THREE.Mesh(bellTopGeo, goldBellMat);
      crown.position.y = 0.025;
      const body = new THREE.Mesh(bellBodyGeo, goldBellMat);
      body.position.y = -0.016;
      const rim = new THREE.Mesh(bellRimGeo, goldBellMat);
      rim.position.y = -0.058;
      const clapper = new THREE.Mesh(clapperGeo, goldBellMat);
      clapper.position.y = -0.066;

      bell.add(crown, body, rim, clapper);
      bellsPivot.add(bell);
    }
  }

  /**
   * Exact snowy yard terrain height formula shared by the yard terrain mesh, footprints, and courtyard animals.
   */
  public getYardSnowHeight(x: number, z: number): number {
    const inFootprint = Math.abs(x) < 7.85 && z > -6.85 && z < 6.85;
    if (inFootprint) return -0.22;

    if (villageFloor(x, z, 0.1)) return -0.18;
    const distToPath = Math.abs(x);
    const onPath = z <= -6.5 && z >= -20.5 && distToPath < 2.2;
    if (onPath) {
      return -0.04 + (distToPath / 2.2) * 0.06;
    }

    const wave = Math.sin(x * 0.22 + z * 0.16) * 0.09 + Math.cos(x * 0.15 - z * 0.24) * 0.07;
    // Keep the original courtyard and arena heights, fading into the village street.
    const yardWeight = THREE.MathUtils.smoothstep(z, -21, -18);
    const roadDistance = Math.min(
      Math.abs(x) - 4.5, Math.hypot(x, z + 42) - 12,
      Math.abs(z + (x < 0 ? 30 : 28)) - 1.65,
    );
    const ripple = (0.03 + wave * 0.18) * THREE.MathUtils.smoothstep(roadDistance, 0, 3);
    const meadow = THREE.MathUtils.lerp(ripple, Math.max(-0.04, wave * 0.6), yardWeight);
    const radial = Math.hypot(Math.max(0, Math.abs(x) - 33), Math.max(0, -58 - z, z - 14));
    return meadow + radial * THREE.MathUtils.smoothstep(radial, 0, 12) *
      (0.18 + 0.05 * Math.sin(x * 0.21 + z * 0.15));
  }

  /**
   * Builds a single-draw-call InstancedMesh pool of 180 cloven reindeer hoofprints pressed
   * into the snowy yard with cool glacier-blue trough shading and raised powdery rims.
   */
  private buildYardFootprints(): void {
    const size = 256;
    const diffCanvas = document.createElement('canvas');
    diffCanvas.width = size;
    diffCanvas.height = size;
    const dCtx = diffCanvas.getContext('2d');

    const norCanvas = document.createElement('canvas');
    norCanvas.width = size;
    norCanvas.height = size;
    const nCtx = norCanvas.getContext('2d');

    if (dCtx && nCtx) {
      dCtx.clearRect(0, 0, size, size);
      nCtx.fillStyle = 'rgb(128,128,255)';
      nCtx.fillRect(0, 0, size, size);

      const drawLobe = (
        ctx: CanvasRenderingContext2D,
        cx: number,
        cy: number,
        rx: number,
        ry: number,
        rot: number,
        fill: string | CanvasGradient,
      ) => {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rot);
        ctx.beginPath();
        ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
        ctx.fillStyle = fill;
        ctx.fill();
        ctx.restore();
      };

      // Subtle powdery snow rim pushed up around the cloven hoofprint
      const rimGrad = dCtx.createRadialGradient(128, 128, 34, 128, 128, 114);
      rimGrad.addColorStop(0.0, 'rgba(136, 162, 198, 0.36)');
      rimGrad.addColorStop(0.58, 'rgba(165, 188, 218, 0.26)');
      rimGrad.addColorStop(0.76, 'rgba(248, 252, 255, 0.38)');
      rimGrad.addColorStop(1.0, 'rgba(248, 252, 255, 0.0)');
      dCtx.fillStyle = rimGrad;
      dCtx.fillRect(0, 0, size, size);

      // Two curved cloven hoof toes pressed deeply into snow (cool glacier-blue shadow depression)
      for (const side of [-1, 1]) {
        const cx = 128 + side * 34;
        const cy = 126;
        const lobeGrad = dCtx.createRadialGradient(cx, cy + 4, 4, cx, cy, 58);
        lobeGrad.addColorStop(0.0, 'rgba(72, 102, 146, 0.74)');
        lobeGrad.addColorStop(0.62, 'rgba(104, 134, 174, 0.56)');
        lobeGrad.addColorStop(1.0, 'rgba(130, 158, 194, 0.0)');
        drawLobe(dCtx, cx, cy, 29, 64, side * -0.14, lobeGrad);

        // Matching concave normal indentation so directional sunlight catches the depressed rim
        drawLobe(nCtx, cx - 5, cy - 5, 28, 60, side * -0.14, 'rgba(92, 96, 240, 0.65)');
        drawLobe(nCtx, cx + 6, cy + 6, 26, 56, side * -0.14, 'rgba(168, 164, 245, 0.65)');
      }

      // Small dewclaw heel dots behind main hooves for authentic reindeer tracks
      for (const side of [-1, 1]) {
        const hx = 128 + side * 26;
        const hy = 204;
        const hGrad = dCtx.createRadialGradient(hx, hy, 2, hx, hy, 18);
        hGrad.addColorStop(0.0, 'rgba(84, 114, 156, 0.56)');
        hGrad.addColorStop(1.0, 'rgba(120, 148, 188, 0.0)');
        drawLobe(dCtx, hx, hy, 14, 15, 0, hGrad);
      }
    }

    const diffTex = new THREE.CanvasTexture(diffCanvas);
    diffTex.colorSpace = THREE.SRGBColorSpace;
    diffTex.anisotropy = 4;
    const norTex = new THREE.CanvasTexture(norCanvas);
    norTex.anisotropy = 4;
    this.disposableTextures.push(diffTex, norTex);

    const fpGeo = this.trackGeo(new THREE.PlaneGeometry(0.28, 0.34));
    fpGeo.rotateX(-Math.PI / 2);

    const fpMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        map: diffTex,
        normalMap: norTex,
        normalScale: new THREE.Vector2(0.85, 0.85),
        transparent: true,
        opacity: 0.92,
        roughness: 0.88,
        metalness: 0.0,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    );

    const inst = new THREE.InstancedMesh(fpGeo, fpMat, this.maxFootprints);
    inst.name = 'YardSnowFootprints';
    inst.receiveShadow = true;
    inst.castShadow = false;
    inst.frustumCulled = false;

    // Hide all unused slots initially with zero-scale matrices
    this.fpDummy.scale.set(0, 0, 0);
    this.fpDummy.updateMatrix();
    for (let i = 0; i < this.maxFootprints; i++) {
      inst.setMatrixAt(i, this.fpDummy.matrix);
    }
    inst.instanceMatrix.needsUpdate = true;
    inst.count = 0;

    this.footprintMesh = inst;
    this.group.add(inst);
  }

  public resetFootprints(): void {
    this.footprintCursor = 0;
    this.footprintCount = 0;
    this.footprintStrideAccum = 0;
    this.hasLastFootprintCheck = false;
    if (this.footprintMesh) {
      this.footprintMesh.count = 0;
      this.footprintMesh.instanceMatrix.needsUpdate = true;
    }
  }

  /**
   * Stamps alternating left/right cloven hoofprints into the snow as Rudolf walks around the yard.
   * Automatically skips the wooden interior floor and wooden porch deck.
   */
  public updateWalkFootprints(pos: Vec3, yaw: number, speed: number, inChalet: boolean): void {
    if (!this.footprintMesh || inChalet) {
      this.hasLastFootprintCheck = false;
      this.footprintStrideAccum = 0;
      return;
    }

    if (!this.hasLastFootprintCheck) {
      this.lastFootprintCheckPos.set(pos.x, pos.y, pos.z);
      this.hasLastFootprintCheck = true;
      return;
    }

    const dx = pos.x - this.lastFootprintCheckPos.x;
    const dz = pos.z - this.lastFootprintCheckPos.z;
    const moved = Math.hypot(dx, dz);
    this.lastFootprintCheckPos.set(pos.x, pos.y, pos.z);

    // Ignore teleports (e.g. exiting door) or standing still
    if (moved > 2.0 || speed < 0.15) return;

    this.footprintStrideAccum += moved;
    const strideLen = 0.44;
    if (this.footprintStrideAccum < strideLen) return;
    this.footprintStrideAccum -= strideLen;

    // Right vector perpendicular to walking direction (forward = (sin(yaw), cos(yaw)))
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const side = this.footprintNextSide;
    this.footprintNextSide = side === -1 ? 1 : -1;

    const fx = pos.x + rightX * (side * 0.125);
    const fz = pos.z + rightZ * (side * 0.125);

    // Skip footprints on the wooden chalet interior & wooden front porch deck
    const onWoodenDeck = (Math.abs(fx) < 2.68 && fz > -8.95 && fz < -6.4) || (Math.abs(fx) < 7.85 && fz > -6.85 && fz < 6.85);
    if (onWoodenDeck) return;

    // Conform precisely to the yard snow height + tiny offset (and local snow slope tilt)
    const fy = this.getYardSnowHeight(fx, fz);
    const eps = 0.18;
    const hx = (this.getYardSnowHeight(fx + eps, fz) - this.getYardSnowHeight(fx - eps, fz)) / (2 * eps);
    const hz = (this.getYardSnowHeight(fx, fz + eps) - this.getYardSnowHeight(fx, fz - eps)) / (2 * eps);

    this.fpDummy.position.set(fx, fy + 0.012, fz);
    // Align hoofprint forward (+Z plane -> walking direction + slight natural toe-out)
    this.fpDummy.rotation.set(hz * 0.85, yaw + Math.PI + side * 0.08, -hx * 0.85, 'YXZ');
    const s = 0.94 + (this.footprintCursor % 5) * 0.03;
    this.fpDummy.scale.set(s, 1, s);
    this.fpDummy.updateMatrix();

    this.footprintMesh.setMatrixAt(this.footprintCursor, this.fpDummy.matrix);
    this.footprintCursor = (this.footprintCursor + 1) % this.maxFootprints;
    this.footprintCount = Math.min(this.maxFootprints, this.footprintCount + 1);
    this.footprintMesh.count = this.footprintCount;
    this.footprintMesh.instanceMatrix.needsUpdate = true;
  }

  private buildFallbackChalet(): void {
    const cabin = new THREE.Group();
    cabin.name = 'FallbackChalet';

    const woodDark = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x5c3a21, roughness: 0.78 }));
    const woodWarm = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x8a5a32, roughness: 0.72 }));
    const floorMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x3e3938, roughness: 0.65 }));
    const stoneMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x363434, roughness: 0.9 }));
    const rugMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xdbcab5, roughness: 0.92 }));
    const sofaMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xa18e83, roughness: 0.88 }));
    const glassMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xdaf0ff,
        transparent: true,
        opacity: 0.22,
        roughness: 0.08,
        metalness: 0.1,
        reflectivity: 0.9,
      }),
    );

    const snow = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf2f7ff }));
    const glow = this.trackMat(new THREE.MeshBasicMaterial({ color: 0xffdfa1 }));
    const brass = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xc8924b, metalness: 0.6 }));
    const pine = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x21533b }));
    const ruby = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xbc1f22, roughness: 0.32 }));
    const group = (name: string, x = 0, y = 0, z = 0) => {
      const node = new THREE.Group();
      node.name = name;
      node.position.set(x, y, z);
      cabin.add(node);
      return node;
    };
    const block = (
      name: string, parent: THREE.Object3D, size: [number, number, number],
      position: [number, number, number], mat: THREE.Material,
    ) => {
      const mesh = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(...size)), mat);
      mesh.name = name;
      mesh.position.set(...position);
      parent.add(mesh);
      return mesh;
    };
    block('Floor', cabin, [15.2, 0.18, 13.2], [0, -0.09, 0], floorMat);
    block('WovenRug', cabin, [5.87, 0.034, 4.93], [1.065, 0.017, 1.81], rugMat);
    block('PorchDeck', cabin, [5, 0.18, 2.26], [0, -0.09, -7.68], woodDark);
    block('Canopy', cabin, [5.5, 0.22, 2.65], [0, 3.06, -7.79], woodWarm);
    block('Snow', cabin, [5.54, 0.16, 2.7], [0, 3.25, -7.79], snow);
    for (const side of [-1, 1]) {
      block('PorchPost', cabin, [0.21, 3, 0.21], [side * 2.23, 1.5, -8.44], woodDark);
      block('Side', cabin, [0.24, 5.4, 13.2], [side * 7.5, 2.7, 0], side > 0 ? sofaMat : woodWarm);
      // Cut real see-through window openings (|x| in [3.84, 5.36], y in [1.28, 2.56]) in the front wall
      block('FrontBot', cabin, [6.57, 1.28, 0.24], [side * 4.215, 0.64, -6.5], woodWarm);
      block('FrontTop', cabin, [6.57, 2.84, 0.24], [side * 4.215, 3.98, -6.5], woodWarm);
      block('FrontMidIn', cabin, [2.91, 1.28, 0.24], [side * 2.385, 1.92, -6.5], woodWarm);
      block('FrontMidOut', cabin, [2.14, 1.28, 0.24], [side * 6.43, 1.92, -6.5], woodWarm);
      block('Return', cabin, [1.1, 5.4, 0.24], [side * 6.95, 2.7, 6.5], woodDark);
      block('Roof', cabin, [8.64, 0.18, 14.8], [side * 4.1, 6.58, 0], woodDark).rotation.z = -side * Math.atan(0.32);
      block('SnowCap', cabin, [8.76, 0.28, 14.94], [side * 4.13, 6.81, 0], snow).rotation.z = -side * Math.atan(0.32);
    }
    block('FrontLintel', cabin, [1.86, 3, 0.24], [0, 3.9, -6.5], woodWarm);
    const door = group('FrontExitDoor', 0, 0, -6.5);
    for (const s of [-1, 1]) block('DoorFrame_Post', door, [0.16, 2.42, 0.36], [s * 0.9, 1.21, 0], woodDark);
    block('DoorFrame_Header', door, [2.05, 0.18, 0.38], [0, 2.42, 0], woodDark);
    block('Door_Leaf', door, [1.64, 2.3, 0.1], [0, 1.15, 0], woodDark);
    block('Door_Handle', door, [0.12, 0.08, 0.23], [0.64, 1.05, 0], brass);

    const wreath = new THREE.Mesh(this.trackGeo(new THREE.TorusGeometry(0.24, 0.065, 6, 24)), pine);
    wreath.name = 'DoorWreath';
    wreath.position.set(0, 1.72, 0.087);
    door.add(wreath);
    block('Bow', door, [0.17, 0.09, 0.06], [0, 1.5, 0.145], ruby);

    glassMat.opacity = 0.08;
    glassMat.side = THREE.DoubleSide;
    block('Sill', cabin, [13, 0.18, 0.27], [0, 0.09, 6.5], woodDark);
    const gable = new THREE.Shape();
    gable.moveTo(-7.5, 5.4);
    gable.lineTo(0, 7.8);
    gable.lineTo(7.5, 5.4);
    const gableGeo = this.trackGeo(new THREE.ShapeGeometry(gable));
    woodWarm.side = THREE.DoubleSide;
    for (const side of [-1, 1]) {
      const triangle = new THREE.Mesh(gableGeo, side > 0 ? glassMat : woodWarm);
      triangle.position.z = side * 6.5;
      cabin.add(triangle);
    }
    block('Window_Glass', cabin, [12.8, 5.22, 0.012], [0, 2.79, 6.5], glassMat);
    for (let i = -4; i <= 4; i++) {
      const x = i * 1.6;
      const h = 7.8 - Math.abs(x) * 0.32;
      block('Mullion', cabin, [0.09, h, 0.2], [x, h / 2, 6.5], woodDark);
    }

    const deck = group('SecondFloor', 0, STAIRS.height);
    block('Landing', deck, [14.6, 0.24, 1.7], [0, -0.12, -5.45], woodWarm);
    block('Gallery', deck, [12.65, 0.24, 2.1], [-0.975, -0.12, -3.55], woodWarm);
    block('RightEdge', deck, [0.45, 0.24, 2.1], [7.075, -0.12, -3.55], woodWarm);
    block('Wing', deck, [3.2, 0.24, 6.1], [-5.7, -0.12, 0.55], woodWarm);
    [[-4.23, -2.65], [3.98, -2.65], [-4.23, 3.39], [-7.15, 3.39]].forEach(([x, z], i) => {
      block('GalleryPost_' + i, cabin, [0.24, 3.31, 0.24], [x, 1.655, z], woodDark);
    });
    for (const [x, z, w, d] of [[0.625, -2.5, 9.45, 0.03], [-4.1, 0.55, 0.03, 6.1],
      [-5.7, 3.6, 3.2, 0.03], [5.35, -3.55, 0.03, 2.1], [6.85, -3.55, 0.03, 2.1]]) {
      block('MezzanineGlass', deck, [w, 1, d], [x, 0.52, z], glassMat);
      block('Handrail', deck, [w + 0.04, 0.07, d + 0.04], [x, 1.05, z], woodDark);
      block('Strip', deck, [w + 0.01, 0.025, d + 0.01], [x, -0.04, z], glow);
    }
    block('Bookshelf', deck, [0.41, 1.63, 2.16], [-7.05, 0.815, -0.68], woodDark);
    block('ReadingChair', deck, [1, 0.82, 0.92], [-5.77, 0.41, 1.96], sofaMat);
    block('ReadingLamp', deck, [0.39, 0.33, 0.39], [-6.62, 1.48, 2.49], glow);
    const stairs = group('ChaletStairs', 6.1, 0, STAIRS.bottomZ);
    const run = STAIRS.bottomZ - STAIRS.topZ;
    for (let i = 0; i < 16; i++) {
      block('Tread', stairs, [1.5, 0.118, run / 16 + 0.026],
        [0, (i + 1) * STAIRS.height / 16 - 0.059, -(i + 0.5) * run / 16], woodWarm);
    }
    for (const side of [-1, 1]) {
      const pane = new THREE.Shape();
      pane.moveTo(0, 0.18);
      pane.lineTo(run, STAIRS.height + 0.18);
      pane.lineTo(run, STAIRS.height + 1.02);
      pane.lineTo(0, 1.02);
      const guard = new THREE.Mesh(this.trackGeo(new THREE.ShapeGeometry(pane)), glassMat);
      guard.rotation.y = Math.PI / 2;
      guard.position.x = side * 0.75;
      stairs.add(guard);
      for (const h of [-0.1, 1.05]) {
        block('Rail', stairs, [0.08, 0.09, Math.hypot(run, STAIRS.height)],
          [side * 0.73, STAIRS.height / 2 + h, -run / 2], h > 0 ? woodWarm : stoneMat)
          .rotation.x = Math.atan2(STAIRS.height, run);
      }
    }

    const fire = group('Fireplace', -2.85, 0, 1.15);
    block('GraniteBench', fire, [1.25, 0.36, 3.6], [0, 0.18, 0], stoneMat);
    block('Hood', fire, [1.15, 5.48, 1.55], [0, 4.36, 0], stoneMat);
    block('Firebox_Glass', fire, [1.1, 1.24, 1.5], [0, 1, 0], glassMat);
    const sofa = group('SofaMain', 4.25, 0, 2.2);
    block('Seat', sofa, [1.7, 0.51, 4.8], [0, 0.29, 0], sofaMat);
    block('Back', sofa, [0.36, 0.68, 4.8], [0.67, 0.74, 0], sofaMat);
    const accent = group('SofaAccent', 1.4, 0, -1.2);
    block('Seat', accent, [4.4, 0.51, 1.4], [0, 0.29, 0], sofaMat);
    block('Back', accent, [4.4, 0.68, 0.3], [0, 0.74, -0.55], sofaMat);
    for (const [i, x] of [-1.48, 2.39].entries()) {
      const chair = group('SwivelChair_' + i, x, 0, 4.51);
      block('Seat', chair, [1, 0.45, 0.9], [0, 0.225, 0], sofaMat);
      block('Back', chair, [1, 0.6, 0.2], [0, 0.6, 0.35], sofaMat);
    }
    block('CoffeeTable', cabin, [1.35, 0.1, 2.7], [1.05, 0.39, 1.75], woodWarm);
    block('Plinth', cabin, [1.06, 0.31, 2.35], [1.05, 0.188, 1.75], woodDark);
    const mug = group('CocoaMug', 1.05, 0.44, 0.85);
    const cup = new THREE.Mesh(this.trackGeo(new THREE.CylinderGeometry(0.08, 0.065, 0.15, 16)), rugMat);
    cup.position.y = 0.075;
    mug.add(cup);
    block('Cocoa', mug, [0.09, 0.01, 0.09], [0, 0.15, 0], woodDark);
    for (let i = 0; i < 12; i++) {
      block('Straw', mug, [0.018, 0.021, 0.018], [-0.02 - i * 0.005, 0.15 + i * 0.02, 0],
        i % 2 ? ruby : rugMat).rotation.z = 0.245;
    }

    const bowl = new THREE.Group();
    bowl.name = 'TangerineBowl';
    bowl.position.set(1.05, 0.44, 2.45);
    cabin.add(bowl);
    bowl.add(new THREE.Mesh(
      this.trackGeo(new THREE.LatheGeometry([
        new THREE.Vector2(0, 0), new THREE.Vector2(0.11, 0),
        new THREE.Vector2(0.19, 0.06), new THREE.Vector2(0.23, 0.13),
      ], 32)),
      this.trackMat(new THREE.MeshStandardMaterial({
        color: 0x303337, roughness: 0.26, side: THREE.DoubleSide,
      })),
    ));
    const fruitGeo = this.trackGeo(new THREE.SphereGeometry(0.062, 16, 12));
    const fruitMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xff7909, roughness: 0.32 }));
    for (let i = 0; i < 10; i++) {
      const fruit = new THREE.Mesh(fruitGeo, fruitMat);
      fruit.name = 'Tangerine_' + i;
      const a = i < 6 ? i * Math.PI / 3 : (i - 7) * Math.PI * 2 / 3 + Math.PI / 6;
      const r = i < 6 ? 0.129 : i === 6 ? 0 : 0.072;
      fruit.scale.y = 0.88;
      fruit.position.set(Math.cos(a) * r, i < 7 ? 0.12 : 0.205, Math.sin(a) * r);
      bowl.add(fruit);
    }

    const dining = group('DiningNook', -5.6, 0, 0.4);
    block('DiningTable', dining, [1.04, 0.08, 3.04], [0, 0.75, 0], woodWarm);
    for (const side of [-1, 1]) {
      block('Leg', dining, [0.75, 0.71, 0.12], [0, 0.355, side * 1.07], woodDark);
      for (let j = -1; j <= 1; j++) {
        block('DiningChair_' + side + '_' + j, dining, [0.5, 0.53, 0.48], [side * 0.79, 0.265, j * 0.97], woodDark);
      }
    }
    block('Chandelier', dining, [0.23, 0.19, 2.48], [0, 2.27, 0], glow);
    const tree = group('ChristmasTree', -5.6, 0, 4.8);
    const ornament = this.trackGeo(new THREE.SphereGeometry(0.052, 8, 6));
    for (let i = 0; i < 5; i++) {
      const tier = new THREE.Mesh(this.trackGeo(new THREE.ConeGeometry(1.13 - i * 0.175, 1.72, 16)), pine);
      tier.position.y = 1.1 + i * 0.66;
      tree.add(tier);
      for (let j = 0; j < 16; j++) {
        const a = j * Math.PI / 8 + i;
        const radius = (1.13 - i * 0.175) * 0.87;
        const ball = new THREE.Mesh(ornament, j % 2 ? glow : ruby);
        ball.position.set(radius * Math.cos(a), tier.position.y - 0.62, radius * Math.sin(a));
        tree.add(ball);
      }
    }
    const art = group('BrassWallArt');
    const discGeo = this.trackGeo(new THREE.CylinderGeometry(0.175, 0.175, 0.035, 24));
    [1, 2, 3, 4, 4, 3, 2, 3, 4, 5, 5, 4, 4, 3, 1].forEach((count, i) => {
      for (let j = 0; j < count; j++) {
        const disc = new THREE.Mesh(discGeo, brass);
        disc.position.set(7.25, 2.45 + 0.127 * Math.sin(1.11 * i + 0.2) + (j - (count - 1) / 2) * 0.416,
          1.65 + (i - 7) * 0.418);
        disc.rotation.z = Math.PI / 2;
        const halo = new THREE.Mesh(discGeo, glow);
        halo.name = 'Halo_' + i + '_' + j;
        halo.position.copy(disc.position).x = 7.32;
        halo.rotation.copy(disc.rotation);
        halo.scale.setScalar(1.14);
        art.add(disc, halo);
      }
    });

    this.setupLoadedChalet(cabin);
  }

  private buildAnimatedFireplace(): void {
    const fpGroup = new THREE.Group();
    fpGroup.name = 'AnimatedFireplace';
    fpGroup.position.copy(this.fireplaceOrigin);

    // The exported model already has its own stacked logs.
    if (!this.group.getObjectByName('FireplaceEmbers')) {
      const logMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0x2a1810,
          emissive: new THREE.Color(0x9a2a06),
          emissiveIntensity: 0.7,
          roughness: 0.92,
        }),
      );
      const logGeo = this.trackGeo(new THREE.CylinderGeometry(0.08, 0.09, 0.72, 7));
      for (let i = 0; i < 3; i++) {
        const log = new THREE.Mesh(logGeo, logMat);
        log.position.set((i - 1) * 0.09, 0.08 + (i === 1 ? 0.08 : 0), (i - 1) * 0.14);
        log.rotation.set(Math.PI / 2, 0.35 * (i - 1), 0.18 * (i - 1));
        fpGroup.add(log);
      }
    }

    // Layered crossed volumetric-style flame planes
    const flameMat = this.trackMat(
      new THREE.ShaderMaterial({
        uniforms: this.flameUniforms,
        vertexShader: FLAME_VERTEX,
        fragmentShader: FLAME_FRAGMENT,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    const flameGeo = this.trackGeo(new THREE.PlaneGeometry(0.61, 0.77));

    this.flameGroup = new THREE.Group();
    this.flameGroup.position.set(0.025, 0.48, 0);
    for (let i = 0; i < 3; i++) {
      const plane = new THREE.Mesh(flameGeo, flameMat);
      plane.rotation.y = Math.PI / 2 + (i - 1) * 0.87;
      plane.position.z = (i - 1) * 0.235;
      plane.scale.setScalar(1.0 - Math.abs(i - 1) * 0.13);
      this.flameGroup.add(plane);
    }
    fpGroup.add(this.flameGroup);

    // Rising glowing ember sparks
    const emberCount = 48;
    this.emberPositions = new Float32Array(emberCount * 3);
    this.emberPhases = new Float32Array(emberCount);
    for (let i = 0; i < emberCount; i++) {
      this.emberPhases[i] = Math.random();
      this.emberPositions[i * 3] = (Math.random() - 0.5) * 0.5;
      this.emberPositions[i * 3 + 1] = Math.random() * 0.72;
      this.emberPositions[i * 3 + 2] = (Math.random() - 0.5) * 0.65;
    }

    const emberGeo = this.trackGeo(new THREE.BufferGeometry());
    emberGeo.setAttribute('position', new THREE.BufferAttribute(this.emberPositions, 3));
    const emberMat = this.trackMat(
      new THREE.PointsMaterial({
        color: 0xffaa38,
        size: 0.048,
        map: this.createSoftRadialTexture(32, [
          [0, '#fff'], [0.27, '#ffffffcc'], [1, '#ffffff00'],
        ]),
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.emberPoints = new THREE.Points(emberGeo, emberMat);
    this.emberPoints.position.set(0.02, 0.13, 0);
    fpGroup.add(this.emberPoints);

    this.group.add(fpGroup);
  }

  private createSoftRadialTexture(
    size: number,
    stops: Array<[number, string]>,
  ): THREE.CanvasTexture {
    const tex = radialTexture(size, stops);
    this.disposableTextures.push(tex);
    return tex;
  }

  private buildCocoaSteam(): void {
    const wispCount = 24;
    this.steamPositions = new Float32Array(wispCount * 3);
    this.steamPhases = new Float32Array(wispCount);
    for (let i = 0; i < wispCount; i++) {
      this.steamPhases[i] = i / wispCount + Math.random() * 0.08;
      this.steamPositions[i * 3] = 0;
      this.steamPositions[i * 3 + 1] = this.steamPhases[i] * 0.52;
      this.steamPositions[i * 3 + 2] = 0;
    }

    const steamTex = this.createSoftRadialTexture(64, [
      [0.0, 'rgba(255, 250, 242, 0.78)'],
      [0.45, 'rgba(255, 246, 234, 0.32)'],
      [1.0, 'rgba(255, 246, 234, 0.0)'],
    ]);

    const steamGeo = this.trackGeo(new THREE.BufferGeometry());
    steamGeo.setAttribute('position', new THREE.BufferAttribute(this.steamPositions, 3));
    const steamMat = this.trackMat(
      new THREE.PointsMaterial({
        map: steamTex,
        color: 0xfff8ef,
        size: 0.16,
        transparent: true,
        opacity: 0.42,
        depthWrite: false,
      }),
    );

    this.steamPoints = new THREE.Points(steamGeo, steamMat);
    this.steamPoints.name = 'CocoaSteamWisps';
    this.steamPoints.visible = this.mugVisible;
    this.steamPoints.position.copy(this.cocoaMugOrigin);
    this.group.add(this.steamPoints);
  }

  private addFloorGI(map: THREE.Texture): void {
    map.colorSpace = THREE.SRGBColorSpace;
    map.minFilter = map.magFilter = THREE.LinearFilter;
    map.generateMipmaps = false;
    // Plane rotated -90°: u grows with X, v with -Z (Blender Y). Window at +Z is the bottom row.
    map.flipY = true;
    this.disposableTextures.push(map);
    const material = this.trackMat(new THREE.ShaderMaterial({
      uniforms: { uGI: { value: map }, uStrength: { value: 0.5 } },
      transparent: true, depthWrite: false, blending: THREE.MultiplyBlending,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
      toneMapped: false,
      vertexShader: `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D uGI;
        uniform float uStrength;
        void main() {
          // Multiply in the active target's color space, with a linear floor of 50%.
          vec3 gain = mix(vec3(1.0), texture2D(uGI, vUv).rgb, uStrength);
          gl_FragColor = vec4(gain, 1.0);
          #include <colorspace_fragment>
        }`,
    }));
    const floor = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(15.2, 13.2)), material);
    floor.name = 'ChaletFloorGI';
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = 0.008;
    floor.userData.__excludeAO = true;
    this.group.add(floor);
  }

  private buildContactShadows(hasFloorGI: boolean): void {
    const shadowTex = this.createSoftRadialTexture(128, [
      [0.0, 'rgba(22, 11, 5, 0.56)'],
      [0.52, 'rgba(28, 14, 6, 0.28)'],
      [0.82, 'rgba(28, 14, 6, 0.08)'],
      [1.0, 'rgba(28, 14, 6, 0.0)'],
    ]);

    const shadowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: shadowTex,
        transparent: true,
        opacity: 0.88,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
    );

    const decals: Array<{ name: string; pos: THREE.Vector3; sx: number; sz: number }> = [
      { name: 'AO_Sofa', pos: this.sofaShadowCenter, sx: 2.65, sz: 5.85 },
      { name: 'AO_Return', pos: new THREE.Vector3(1.4, 0.042, -1.2), sx: 5.4, sz: 2.32 },
      { name: 'AO_Dining', pos: new THREE.Vector3(-5.6, 0.014, 0.4), sx: 3.2, sz: 4.25 },
      { name: 'AO_Loft', pos: new THREE.Vector3(-5.77, 3.562, 1.96), sx: 1.6, sz: 1.6 },
      { name: 'AO_SwivelL', pos: new THREE.Vector3(-1.48, 0.014, 4.51), sx: 1.54, sz: 1.54 },
      { name: 'AO_SwivelR', pos: new THREE.Vector3(2.39, 0.014, 4.51), sx: 1.54, sz: 1.54 },
      { name: 'AO_CoffeeTable', pos: this.tableShadowCenter, sx: 2.32, sz: 3.65 },
      { name: 'AO_ChristmasTree', pos: this.treeShadowCenter, sx: 3.15, sz: 3.15 },
      { name: 'AO_FireplaceHearth', pos: this.hearthShadowCenter, sx: 2.16, sz: 4.4 },
    ];

    const unitPlane = this.trackGeo(new THREE.PlaneGeometry(1, 1));
    unitPlane.rotateX(-Math.PI / 2);

    const aoGroup = new THREE.Group();
    aoGroup.name = 'ChaletContactShadows';
    for (const d of decals) {
      // The bake already contains the ground-floor contacts. Keep the loft and rug shadows.
      if (hasFloorGI && d.pos.y < 0.03) continue;
      const mesh = new THREE.Mesh(unitPlane, shadowMat);
      mesh.name = d.name;
      mesh.position.copy(d.pos);
      mesh.scale.set(d.sx, 1, d.sz);
      mesh.renderOrder = 1;
      aoGroup.add(mesh);
    }
    this.group.add(aoGroup);
  }

  private buildExteriorChaletLighting(): void {
    const extGroup = new THREE.Group();
    extGroup.name = 'ChaletExteriorGlow';

    // Warm golden porch PointLight illuminating the front facade, doorway, and snow overhang from the yard
    this.porchLight = new THREE.PointLight(0xffaa4c, 4.4, 15, 1.55);
    this.porchLight.position.set(0, 2.46, -7.52);
    this.porchLight.castShadow = false;
    extGroup.add(this.porchLight);

    const ironMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.44, metalness: 0.78 }),
    );
    const bronzeAccentMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x7c5a2e, roughness: 0.36, metalness: 0.68 }),
    );
    const frameWoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x422614, roughness: 0.78 }),
    );
    const sconceGlassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff0cc,
        emissive: new THREE.Color(0xffa738),
        emissiveIntensity: 2.35,
        roughness: 0.16,
        transparent: true,
        opacity: 0.86,
      }),
    );
    const sconceFilamentMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: new THREE.Color(0xffe08a),
        emissiveIntensity: 4.8,
        roughness: 0.1,
      }),
    );
    // Real crystal-clear reflective alpine window glass so the cozy interior (fireplace, tree, sofa, Грумм) is visible from the yard!
    const clearWindowGlassMat = this.trackMat(
      new THREE.MeshPhysicalMaterial({
        color: 0xdfeeff,
        emissive: new THREE.Color(0xffb454),
        emissiveIntensity: 0.08,
        roughness: 0.08,
        metalness: 0.06,
        reflectivity: 0.75,
        transparent: true,
        opacity: 0.18,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    const sillSnowMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf1f7ff, roughness: 0.82 }),
    );
    this.exteriorWindowGlowMats = [sconceGlassMat];

    // Two detailed wrought-iron porch wall lantern sconces flanking the Front Exit Door
    const plateGeo = this.trackGeo(new THREE.CylinderGeometry(0.085, 0.095, 0.036, 12));
    plateGeo.rotateX(Math.PI / 2);
    const sconceArmCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.08, 0),
      new THREE.Vector3(0, 0.18, -0.09),
      new THREE.Vector3(0, 0.21, -0.22),
      new THREE.Vector3(0, 0.16, -0.26),
    ]);
    const sconceArmGeo = this.trackGeo(new THREE.TubeGeometry(sconceArmCurve, 12, 0.016, 8, false));
    const sconceRoofGeo = this.trackGeo(new THREE.ConeGeometry(0.145, 0.12, 6));
    const sconceFinialGeo = this.trackGeo(new THREE.SphereGeometry(0.022, 8, 6));
    const sconceGlassGeo = this.trackGeo(new THREE.CylinderGeometry(0.092, 0.068, 0.22, 6));
    const sconceBulbGeo = this.trackGeo(new THREE.SphereGeometry(0.038, 10, 8));
    const sconceRimGeo = this.trackGeo(new THREE.CylinderGeometry(0.074, 0.056, 0.032, 6));
    const sconceMullionGeo = this.trackGeo(new THREE.CylinderGeometry(0.006, 0.006, 0.23, 5));

    for (const side of [-1, 1]) {
      const sx = side * 1.32;
      const sy = 2.12;
      const sz = -6.64;
      const sconce = new THREE.Group();
      sconce.position.set(sx, sy, sz);

      const plate = new THREE.Mesh(plateGeo, ironMat);
      plate.position.set(0, 0.06, 0);
      sconce.add(plate);

      const arm = new THREE.Mesh(sconceArmGeo, ironMat);
      sconce.add(arm);

      const hx = 0;
      const hy = 0.0;
      const hz = -0.26;
      const roof = new THREE.Mesh(sconceRoofGeo, ironMat);
      roof.position.set(hx, hy + 0.14, hz);
      sconce.add(roof);

      const finial = new THREE.Mesh(sconceFinialGeo, bronzeAccentMat);
      finial.position.set(hx, hy + 0.21, hz);
      sconce.add(finial);

      const glass = new THREE.Mesh(sconceGlassGeo, sconceGlassMat);
      glass.position.set(hx, hy - 0.02, hz);
      sconce.add(glass);

      const bulb = new THREE.Mesh(sconceBulbGeo, sconceFilamentMat);
      bulb.position.set(hx, hy, hz);
      sconce.add(bulb);

      const rim = new THREE.Mesh(sconceRimGeo, ironMat);
      rim.position.set(hx, hy - 0.145, hz);
      sconce.add(rim);

      for (let m = 0; m < 6; m++) {
        const a = (m / 6) * Math.PI * 2;
        const bar = new THREE.Mesh(sconceMullionGeo, ironMat);
        bar.position.set(hx + Math.cos(a) * 0.086, hy - 0.02, hz + Math.sin(a) * 0.086);
        sconce.add(bar);
      }
      extGroup.add(sconce);
    }

    // Two real transparent alpine chalet windows on the front facade (x = ±4.6, y = 1.92) looking directly into the interior!
    const paneGeo = this.trackGeo(new THREE.PlaneGeometry(1.52, 1.28));
    const sillSnowGeo = this.trackGeo(new THREE.BoxGeometry(1.66, 0.065, 0.18));
    const hFrameGeo = this.trackGeo(new THREE.BoxGeometry(1.74, 0.10, 0.14));
    const vFrameGeo = this.trackGeo(new THREE.BoxGeometry(0.10, 1.44, 0.14));
    const mullionVGeo = this.trackGeo(new THREE.BoxGeometry(0.048, 1.28, 0.08));
    const mullionHGeo = this.trackGeo(new THREE.BoxGeometry(1.52, 0.048, 0.08));

    for (const side of [-1, 1]) {
      const wx = side * 4.6;
      const wy = 1.92;
      const wz = -6.62;

      const pane = new THREE.Mesh(paneGeo, clearWindowGlassMat);
      pane.position.set(wx, wy, -6.50);
      extGroup.add(pane);

      // Exterior timber trim & snowy window sill
      const topF = new THREE.Mesh(hFrameGeo, frameWoodMat);
      topF.position.set(wx, wy + 0.68, wz);
      const botF = new THREE.Mesh(hFrameGeo, frameWoodMat);
      botF.position.set(wx, wy - 0.68, wz - 0.04);
      const sillSnow = new THREE.Mesh(sillSnowGeo, sillSnowMat);
      sillSnow.position.set(wx, wy - 0.60, wz - 0.08);
      const leftF = new THREE.Mesh(vFrameGeo, frameWoodMat);
      leftF.position.set(wx - 0.81, wy, wz);
      const rightF = new THREE.Mesh(vFrameGeo, frameWoodMat);
      rightF.position.set(wx + 0.81, wy, wz);
      const mulV = new THREE.Mesh(mullionVGeo, frameWoodMat);
      mulV.position.set(wx, wy, wz + 0.06);
      const mulH = new THREE.Mesh(mullionHGeo, frameWoodMat);
      mulH.position.set(wx, wy, wz + 0.06);
      extGroup.add(topF, botF, sillSnow, leftF, rightF, mulV, mulH);
    }

    // Warm indoor window-side fill lights (skipped on mobileLiteLights to keep village shader light loops lean)
    if (!this.mobileLiteLights) {
      const windowInteriorFillL = new THREE.PointLight(0xffb454, 6.2, 13, 1.45);
      windowInteriorFillL.position.set(-4.0, 2.25, -4.4);
      const windowInteriorFillR = new THREE.PointLight(0xffb454, 6.2, 13, 1.45);
      windowInteriorFillR.position.set(4.0, 2.25, -4.4);
      extGroup.add(windowInteriorFillL, windowInteriorFillR);
    }

    // Soft warm amber interior spill glow plane right behind the front doorway so opening the door radiates hearth warmth
    const glowTex = this.createSoftRadialTexture(128, [
      [0.0, 'rgba(255, 190, 96, 0.44)'],
      [0.55, 'rgba(255, 152, 56, 0.18)'],
      [1.0, 'rgba(255, 140, 42, 0.0)'],
    ]);
    const doorwayGlowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: glowTex,
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        side: THREE.DoubleSide,
      }),
    );
    const doorwayGlow = new THREE.Mesh(this.trackGeo(new THREE.PlaneGeometry(3.2, 2.7)), doorwayGlowMat);
    doorwayGlow.position.set(0, 1.35, -6.56);
    extGroup.add(doorwayGlow);

    this.group.add(extGroup);
  }

  private buildSnowyYard(
    snowMat: THREE.MeshStandardMaterial,
    propsScene: THREE.Group | null,
    spruceScene: THREE.Group | null,
    rudolfScene: THREE.Group | null = null,
    wildlifeScene: THREE.Group | null = null,
    chaletsScene: THREE.Group | null = null,
  ): void {
    const yard = new THREE.Group();
    yard.name = 'SnowyAlpineYard';

    const segX = 96;
    const segZ = 96;
    const geo = this.trackGeo(new THREE.PlaneGeometry(144, 144, segX, segZ));
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, -22);

    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);

      // Sink the full triangle crossing a floor edge, including its outer vertex.
      const terrain = this.getYardSnowHeight(x, z);
      const h = villageFloor(x, z, 1.5) ? Math.min(-0.025, terrain) : terrain;
      const inFootprint = Math.abs(x) < 7.85 && z > -6.85 && z < 6.85;
      const distToPath = Math.abs(x);
      const onPath = z <= -6.5 && z >= -20.5 && distToPath < 2.2;

      let pisteMask = 0.0;
      let snowAO = 1.0;

      if (inFootprint) {
        snowAO = 0.6;
      } else if (onPath) {
        pisteMask = 0.85;
        snowAO = 0.94;
      } else {
        const drift =
          Math.sin(x * 0.24 + z * 0.17) * 0.32 +
          Math.cos(x * 0.13 - z * 0.28) * 0.24;
        pisteMask = 0.15;
        snowAO = THREE.MathUtils.clamp(0.86 + drift * 0.15, 0.72, 1.0);
      }

      pos.setY(i, h);
      colors[i * 3] = pisteMask;
      colors[i * 3 + 1] = 0.0; // no ice in yard
      colors[i * 3 + 2] = snowAO;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const groundMesh = new THREE.Mesh(geo, snowMat);
    groundMesh.receiveShadow = true;
    yard.add(groundMesh);

    // High-detail forged wrought-iron & carved alpine timber lanterns lining the path from chalet door to SkiRack
    const granitePlinthMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x6c727d, roughness: 0.9, metalness: 0.06 }),
    );
    const wroughtIronMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1e2228, roughness: 0.42, metalness: 0.82 }),
    );
    const antiqueBrassMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x9c7436, roughness: 0.34, metalness: 0.72 }),
    );
    const postWoodMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x4b2f1b, roughness: 0.74, metalness: 0.04 }),
    );
    const pineRibbonMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0x1d5836, roughness: 0.88 }),
    );
    const redBowMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xc2232c, roughness: 0.56 }),
    );
    const snowCapMat = this.trackMat(
      new THREE.MeshStandardMaterial({ color: 0xf2f7ff, roughness: 0.84 }),
    );
    const lanternGlassMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffefc6,
        emissive: new THREE.Color(0xffa634),
        emissiveIntensity: 2.3,
        roughness: 0.16,
        metalness: 0.05,
        transparent: true,
        opacity: 0.86,
      }),
    );
    const filamentCoreMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: new THREE.Color(0xffe7a8),
        emissiveIntensity: 5.0,
        roughness: 0.08,
      }),
    );
    const haloTex = this.createSoftRadialTexture(128, [
      [0.0, 'rgba(255, 224, 150, 0.58)'],
      [0.42, 'rgba(255, 174, 68, 0.22)'],
      [1.0, 'rgba(255, 148, 42, 0.0)'],
    ]);
    const lanternHaloMat = this.trackMat(
      new THREE.SpriteMaterial({
        map: haloTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
      }),
    );

    // Shared sculptural geometries for all 6 yard lanterns
    const plinthGeo = this.trackGeo(new THREE.CylinderGeometry(0.145, 0.195, 0.24, 8));
    const snowCollarGeo = this.trackGeo(new THREE.TorusGeometry(0.165, 0.042, 7, 14));
    snowCollarGeo.rotateX(Math.PI / 2);
    const ironBootGeo = this.trackGeo(new THREE.CylinderGeometry(0.086, 0.125, 0.22, 12));
    const ironRingGeo = this.trackGeo(new THREE.TorusGeometry(0.072, 0.015, 8, 16));
    ironRingGeo.rotateX(Math.PI / 2);
    const postShaftGeo = this.trackGeo(new THREE.CylinderGeometry(0.056, 0.074, 1.44, 16));
    const postCapGeo = this.trackGeo(new THREE.CylinderGeometry(0.078, 0.068, 0.08, 12));
    const postFinialGeo = this.trackGeo(new THREE.SphereGeometry(0.044, 12, 8));
    const wreathSprigGeo = this.trackGeo(new THREE.TorusGeometry(0.076, 0.026, 7, 14));
    wreathSprigGeo.rotateX(Math.PI / 2);
    const bowKnotGeo = this.trackGeo(new THREE.SphereGeometry(0.026, 8, 6));
    const bowLoopGeo = this.trackGeo(new THREE.TorusGeometry(0.028, 0.011, 6, 10));

    // Curved wrought-iron swan-neck bracket & decorative scroll (oriented toward +X in local space; rotated per side)
    const swanCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.0, 1.56, 0),
      new THREE.Vector3(0.14, 1.66, 0),
      new THREE.Vector3(0.32, 1.78, 0),
      new THREE.Vector3(0.42, 1.72, 0),
      new THREE.Vector3(0.42, 1.62, 0),
    ]);
    const swanBracketGeo = this.trackGeo(new THREE.TubeGeometry(swanCurve, 18, 0.018, 8, false));

    const scrollCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.05, 1.24, 0),
      new THREE.Vector3(0.16, 1.38, 0),
      new THREE.Vector3(0.24, 1.54, 0),
      new THREE.Vector3(0.18, 1.60, 0),
      new THREE.Vector3(0.12, 1.54, 0),
    ]);
    const scrollBraceGeo = this.trackGeo(new THREE.TubeGeometry(scrollCurve, 16, 0.011, 7, false));

    const chainLinkGeo = this.trackGeo(new THREE.TorusGeometry(0.022, 0.006, 6, 10));
    const hoodLowerGeo = this.trackGeo(new THREE.ConeGeometry(0.175, 0.11, 6));
    const hoodUpperGeo = this.trackGeo(new THREE.ConeGeometry(0.095, 0.08, 6));
    const hoodSpireGeo = this.trackGeo(new THREE.CylinderGeometry(0.006, 0.018, 0.075, 8));
    const hoodSnowGeo = this.trackGeo(new THREE.ConeGeometry(0.148, 0.068, 8));
    const glassPaneGeo = this.trackGeo(new THREE.CylinderGeometry(0.116, 0.082, 0.25, 6));
    const filamentGeo = this.trackGeo(new THREE.SphereGeometry(0.042, 10, 8));
    const mullionBarGeo = this.trackGeo(new THREE.CylinderGeometry(0.007, 0.007, 0.265, 6));
    const lanternTopRimGeo = this.trackGeo(new THREE.CylinderGeometry(0.124, 0.124, 0.024, 6));
    const lanternBotRimGeo = this.trackGeo(new THREE.CylinderGeometry(0.092, 0.064, 0.038, 6));
    const botFinialGeo = this.trackGeo(new THREE.ConeGeometry(0.022, 0.065, 6));
    botFinialGeo.rotateX(Math.PI);

    const pools: LightPool[] = [
      { x: 0, y: 0.014, z: -7.52, radius: 2.45, radiusZ: 1.34 },
      { x: 0, y: 0.085, z: 7.7, radius: 5.5, radiusZ: 1.85 },
    ];
    const lanternZList = [-9.35, -12.8, -16.25];
    for (const lz of lanternZList) {
      for (const side of [-1, 1]) {
        const lx = side * 2.55;
        const groundY = this.getYardSnowHeight(lx, lz);
        const lamp = new THREE.Group();
        lamp.name = 'AlpinePathLantern';
        lamp.position.set(lx, groundY - 0.04, lz);
        // Aim swan-neck arm inward toward the snowy walkway (side = -1 -> +X; side = +1 -> -X)
        lamp.rotation.y = side < 0 ? 0 : Math.PI;

        const plinth = new THREE.Mesh(plinthGeo, granitePlinthMat);
        plinth.position.y = 0.12;
        plinth.castShadow = true;
        plinth.receiveShadow = true;
        lamp.add(plinth);

        const snowCollar = new THREE.Mesh(snowCollarGeo, snowCapMat);
        snowCollar.position.y = 0.05;
        lamp.add(snowCollar);

        const boot = new THREE.Mesh(ironBootGeo, wroughtIronMat);
        boot.position.y = 0.34;
        boot.castShadow = true;
        lamp.add(boot);

        const shaft = new THREE.Mesh(postShaftGeo, postWoodMat);
        shaft.position.y = 1.08;
        shaft.castShadow = true;
        shaft.receiveShadow = true;
        lamp.add(shaft);

        for (const ry of [0.46, 1.24, 1.56]) {
          const ring = new THREE.Mesh(ironRingGeo, wroughtIronMat);
          ring.position.y = ry;
          lamp.add(ring);
        }

        const cap = new THREE.Mesh(postCapGeo, wroughtIronMat);
        cap.position.y = 1.82;
        lamp.add(cap);

        const finial = new THREE.Mesh(postFinialGeo, antiqueBrassMat);
        finial.position.y = 1.89;
        lamp.add(finial);

        // Festive pine cuff & red ribbon bow around upper post
        const sprig = new THREE.Mesh(wreathSprigGeo, pineRibbonMat);
        sprig.position.y = 1.46;
        lamp.add(sprig);
        const bowKnot = new THREE.Mesh(bowKnotGeo, redBowMat);
        bowKnot.position.set(0.082, 1.46, 0);
        lamp.add(bowKnot);
        for (const bz of [-0.025, 0.025]) {
          const loop = new THREE.Mesh(bowLoopGeo, redBowMat);
          loop.position.set(0.088, 1.46, bz);
          loop.rotation.y = Math.PI / 2;
          lamp.add(loop);
        }

        // Curved wrought-iron swan-neck bracket & decorative scroll
        const bracket = new THREE.Mesh(swanBracketGeo, wroughtIronMat);
        bracket.castShadow = true;
        lamp.add(bracket);
        const scroll = new THREE.Mesh(scrollBraceGeo, wroughtIronMat);
        lamp.add(scroll);

        // Hanging hexagonal vintage lantern head suspended from the swan-neck tip (x = 0.42)
        const hx = 0.42;
        const lightX = lx - side * hx;
        pools.push({ x: lightX, y: Math.max(0.04, groundY + 0.045), z: lz, radius: 2.15 });
        const hy = 1.38;
        const link = new THREE.Mesh(chainLinkGeo, wroughtIronMat);
        link.position.set(hx, 1.60, 0);
        lamp.add(link);

        const hoodLow = new THREE.Mesh(hoodLowerGeo, wroughtIronMat);
        hoodLow.position.set(hx, hy + 0.175, 0);
        hoodLow.castShadow = true;
        lamp.add(hoodLow);

        const hoodUp = new THREE.Mesh(hoodUpperGeo, antiqueBrassMat);
        hoodUp.position.set(hx, hy + 0.245, 0);
        lamp.add(hoodUp);

        const spire = new THREE.Mesh(hoodSpireGeo, wroughtIronMat);
        spire.position.set(hx, hy + 0.295, 0);
        lamp.add(spire);

        const roofSnow = new THREE.Mesh(hoodSnowGeo, snowCapMat);
        roofSnow.position.set(hx, hy + 0.205, 0);
        lamp.add(roofSnow);

        const topRim = new THREE.Mesh(lanternTopRimGeo, wroughtIronMat);
        topRim.position.set(hx, hy + 0.115, 0);
        lamp.add(topRim);

        const glass = new THREE.Mesh(glassPaneGeo, lanternGlassMat);
        glass.position.set(hx, hy - 0.015, 0);
        lamp.add(glass);

        const filament = new THREE.Mesh(filamentGeo, filamentCoreMat);
        filament.position.set(hx, hy, 0);
        lamp.add(filament);

        const botRim = new THREE.Mesh(lanternBotRimGeo, wroughtIronMat);
        botRim.position.set(hx, hy - 0.155, 0);
        lamp.add(botRim);

        const botFinial = new THREE.Mesh(botFinialGeo, antiqueBrassMat);
        botFinial.position.set(hx, hy - 0.205, 0);
        lamp.add(botFinial);

        // 6 slender corner mullions around the hexagonal lantern glass
        for (let m = 0; m < 6; m++) {
          const a = (m / 6) * Math.PI * 2;
          const bar = new THREE.Mesh(mullionBarGeo, wroughtIronMat);
          bar.position.set(hx + Math.cos(a) * 0.105, hy - 0.015, Math.sin(a) * 0.105);
          bar.rotation.z = -Math.cos(a) * 0.13;
          bar.rotation.x = Math.sin(a) * 0.13;
          lamp.add(bar);
        }

        const halo = new THREE.Sprite(lanternHaloMat);
        halo.position.set(hx, hy, 0);
        halo.scale.set(0.95, 0.95, 1);
        lamp.add(halo);

        yard.add(lamp);
      }
    }
    yard.add(new LightPools(pools));

    // SkiRack trailhead at (0, 0, -17.5)
    const skiRackNode = propsScene?.getObjectByName('SkiRack');
    if (skiRackNode) {
      const rack = skiRackNode.clone(true);
      rack.position.set(0, 0, RACK_Z);
      rack.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      yard.add(rack);
    } else {
      yard.add(this.buildFallbackSkiRack(0, 0, RACK_Z));
    }

    // Display wooden Alpine sled (left of rack) and glossy crimson snow saucer (leaning right of rack)
    // so all 4 selectable gears (skis, snowboard, sled, saucer) are visibly parked at the trailhead!
    const sledTpl = rudolfScene?.getObjectByName('Rudolf_Sled');
    if (sledTpl) {
      const sledDisplay = sledTpl.clone(true);
      sledDisplay.name = 'YardDisplaySled';
      sledDisplay.visible = true;
      sledDisplay.scale.setScalar(1.42);
      sledDisplay.rotation.set(0, 0.42, 0);
      sledDisplay.position.set(0, 0, 0);
      sledDisplay.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      sledDisplay.updateMatrixWorld(true);
      const sledBox = new THREE.Box3().setFromObject(sledDisplay);
      const sx = -1.96;
      const sz = RACK_Z + 0.56;
      sledDisplay.position.set(sx, this.getYardSnowHeight(sx, sz) - sledBox.min.y + 0.01, sz);
      yard.add(sledDisplay);
    }

    const saucerTpl = rudolfScene?.getObjectByName('Rudolf_Saucer');
    if (saucerTpl) {
      const saucerDisplay = saucerTpl.clone(true);
      saucerDisplay.name = 'YardDisplaySaucer';
      saucerDisplay.visible = true;
      saucerDisplay.scale.setScalar(1.08);
      // Tilt upright leaning against the right rack post so the crimson bowl & gold snowflake face Rudolf!
      saucerDisplay.rotation.order = 'YXZ';
      saucerDisplay.rotation.set(1.18, -0.36, 0);
      saucerDisplay.position.set(0, 0, 0);
      saucerDisplay.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      saucerDisplay.updateMatrixWorld(true);
      const saucerBox = new THREE.Box3().setFromObject(saucerDisplay);
      const ux = 1.66;
      const uz = RACK_Z + 0.34;
      saucerDisplay.position.set(ux, this.getYardSnowHeight(ux, uz) - saucerBox.min.y + 0.01, uz);
      yard.add(saucerDisplay);
    }

    // Surrounding snow-laden spruces around the yard perimeter
    const yardTreePositions: Array<[number, number, number]> = [
      [-10.5, -7.2, 1.05],
      [-11.2, -10.5, 1.25],
      [-9.0, -15.5, 1.15],
      [7.2, -18.5, 1.18],
      [9.8, -14.0, 1.3],
      [11.0, -9.0, 1.1],
      [10.6, -6.8, 0.98],
      [-14.5, -14.5, 1.4],
      [14.2, -13.2, 1.35],
      [-12.5, -2.0, 1.2],
      [12.8, -1.5, 1.25],
      [-38.0, -16, 1.45], [-39.5, -28.5, 1.35], [-38.5, -43, 1.55], [-36.5, -55, 1.3],
      [38.0, -18, 1.38], [39.5, -28.5, 1.55], [38.5, -40, 1.22], [39.5, -53, 1.5],
      ...Array.from({ length: 14 }, (_, i): [number, number, number] => {
        const tx = -29 + 4.5 * i;
        const tz = -73.0 + Math.sin(i * 3.7) * 1.6;
        return [tx, tz, 1.28 + 0.4 * Math.cos(i * 2.4)];
      }),
    ];
    const trees = this.buildSpruceCluster(
      yardTreePositions,
      spruceScene,
      (x, z) => this.getYardSnowHeight(x, z) - 0.12,
    );
    yard.add(trees);

    // Register solid yard colliders for SkiRack, snow fort, chalet exterior walls, parked gear, lanterns, and trees
    this.yardBoxColliders = [
      { minX: -2.42, maxX: 2.05, minZ: RACK_Z - 0.38, maxZ: RACK_Z + 0.95 },
      { minX: -7.95, maxX: 7.95, minZ: -6.82, maxZ: 6.95 },
      // Grinch's packed-snow fort wall in the yard snowball arena
      { minX: 3.28, maxX: 7.52, minZ: -11.55, maxZ: -10.88 },
    ];
    this.yardCircleColliders = yardTreePositions.map(([tx, tz, sc]) => ({
      x: tx,
      z: tz,
      radius: 0.65 * sc,
    }));

    for (const x of [-2.23, 2.23]) this.yardCircleColliders.push({ x, z: -8.44, radius: 0.18 });
    for (const z of lanternZList) {
      for (const x of [-2.55, 2.55]) this.yardCircleColliders.push({ x, z, radius: 0.22 });
    }
    // Parked display sled & saucer beside SkiRack + both yard snowball piles
    this.yardCircleColliders.push(
      { x: -1.96, z: RACK_Z + 0.56, radius: 0.62 },
      { x: 1.66, z: RACK_Z + 0.34, radius: 0.52 },
      { x: RUDOLF_SNOWBALL_PILE_POS.x, z: RUDOLF_SNOWBALL_PILE_POS.z, radius: 0.44 },
      { x: 8.27, z: -12.5, radius: 0.44 },
    );
    this.group.add(yard);
    this.buildVillage(spruceScene, wildlifeScene, chaletsScene);
  }

  private buildVillage(
    spruceScene: THREE.Group | null = null,
    wildlifeScene: THREE.Group | null = null,
    chaletsScene: THREE.Group | null = null,
  ): void {
    this.village = new HobbitonVillage({
      spruceScene,
      wildlifeScene,
      chaletsScene,
      mobileLite: this.mobileLiteLights,
    });
    this.group.add(this.village.group);
    this.yardBoxColliders.push(...this.village.boxColliders);
    this.yardCircleColliders.push(...this.village.circleColliders);
    this.interactables.push(...this.village.interactables);
    this.buildPropContactShadows();
  }

  /**
   * One-shot local PMREM reflection probe matching the cozy chalet interior (walnut walls,
   * espresso floor, warm amber hearth glow, and cool alpine window opening) so interior
   * steel/wood/glass reflect the room instead of the outdoor sky dome (B1.4).
   */
  public applyInteriorReflectionProbe(renderer: THREE.WebGLRenderer): void {
    if (this.interiorEnvRT || this.interiorEnvMaterials.length === 0) return;
    if (typeof document === 'undefined') return;
    const pmrem = new THREE.PMREMGenerator(renderer);
    const room = new THREE.Scene();
    const back = THREE.BackSide;
    const shell = new THREE.Mesh(
      new THREE.BoxGeometry(10, 6, 10),
      new THREE.MeshBasicMaterial({ color: 0x3b2a1e, side: back }),
    );
    room.add(shell);
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      new THREE.MeshBasicMaterial({ color: 0x1c140e }),
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -2.99;
    room.add(floor);
    const ceiling = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      new THREE.MeshBasicMaterial({ color: 0x523c2a }),
    );
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = 2.99;
    room.add(ceiling);
    const hearth = new THREE.Mesh(
      new THREE.PlaneGeometry(3.2, 2.2),
      new THREE.MeshBasicMaterial({ color: 0xffa452 }),
    );
    hearth.position.set(-4.98, -1.2, 0.2);
    hearth.rotation.y = Math.PI / 2;
    room.add(hearth);
    const windowGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 3.8),
      new THREE.MeshBasicMaterial({ color: 0x99c6f5 }),
    );
    windowGlow.position.set(0, 0.2, 4.98);
    windowGlow.rotation.y = Math.PI;
    room.add(windowGlow);
    this.interiorEnvRT = pmrem.fromScene(room, 0.04);
    pmrem.dispose();
    room.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    for (const mat of this.interiorEnvMaterials) {
      mat.envMap = this.interiorEnvRT.texture;
      mat.needsUpdate = true;
    }
  }

  /**
   * Single batched InstancedMesh placing soft dark-blue contact AO pools beneath yard
   * lanterns, barrels, bushes, trees, and village props so objects stay grounded even
   * on mobile/medium tiers where GTAO is disabled (B2.4).
   */
  private buildPropContactShadows(): void {
    if (this.propContactShadows) {
      this.group.remove(this.propContactShadows);
      this.propContactShadows.dispose();
      this.propContactShadows = null;
    }
    if (this.yardCircleColliders.length === 0 || typeof document === 'undefined') return;
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d');
    if (!ctx || typeof ctx.createRadialGradient !== 'function') return;
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 31);
    g.addColorStop(0, 'rgba(18, 34, 68, 0.44)');
    g.addColorStop(0.55, 'rgba(24, 42, 78, 0.20)');
    g.addColorStop(1, 'rgba(24, 42, 78, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.disposableTextures.push(tex);
    const geo = this.trackGeo(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2));
    const mat = this.trackMat(
      new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -4,
      }),
    );
    const mesh = new THREE.InstancedMesh(geo, mat, this.yardCircleColliders.length);
    mesh.name = 'PropContactShadows';
    mesh.userData.__excludeAO = true;
    mesh.receiveShadow = false;
    mesh.castShadow = false;
    mesh.renderOrder = 1;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < this.yardCircleColliders.length; i++) {
      const col = this.yardCircleColliders[i]!;
      const diam = Math.max(0.75, Math.min(4.2, col.radius * 3.1));
      dummy.position.set(col.x, 0.025, col.z);
      dummy.scale.set(diam, 1, diam);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    this.propContactShadows = mesh;
    this.group.add(mesh);
  }

  public setZoneVisibility(inChalet: boolean, playerPos?: Vec3): void {
    if (this.village) {
      this.village.group.visible = !inChalet;
    }
    if (this.festiveDecor) {
      // Keep indoor banquet visible inside the chalet or when peering through front windows; hide once in village!
      this.festiveDecor.group.visible =
        inChalet || !playerPos || (playerPos.z > -13.0 && Math.abs(playerPos.x) < 9.5);
    }
  }

  public prepareForCompile(): () => void {
    const prevVillageVis = this.village?.group.visible ?? true;
    const prevDecorVis = this.festiveDecor?.group.visible ?? true;
    if (this.village) {
      this.village.group.visible = true;
      this.village.setAllInteriorsVisible(true);
    }
    if (this.festiveDecor) this.festiveDecor.group.visible = true;
    return () => {
      if (this.village) this.village.group.visible = prevVillageVis;
      if (this.festiveDecor) this.festiveDecor.group.visible = prevDecorVis;
    };
  }

  public getVillageZoneInfo(pos: Vec3): VillageZoneInfo {
    return this.village?.getZoneInfo(pos) ?? { label: 'Заснеженный двор', indoorBounds: null, insideBuilding: null };
  }

  public triggerPubToast(): void { this.village?.triggerPubToast(); }
  public triggerGrummWorkshopSpark(): void { this.village?.triggerGrummWorkshopSpark(); }
  public triggerSavoyardTreat(): void { this.village?.triggerSavoyardTreat(); }
  public boostCarousel(): void { this.village?.boostCarousel(); }

  private buildFallbackSkiRack(x: number, y: number, z: number): THREE.Group {
    const rack = new THREE.Group();
    rack.name = 'FallbackSkiRack';
    rack.position.set(x, y, z);

    const wood = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x6b4226, roughness: 0.78 }));
    const redSki = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xc92a2a, roughness: 0.32, metalness: 0.2 }));
    const blueBoard = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x1c7ed6, roughness: 0.28, metalness: 0.15 }));
    const goldSign = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffd460,
        emissive: new THREE.Color(0xff9a2e),
        emissiveIntensity: 0.45,
        roughness: 0.4,
      }),
    );

    const postGeo = this.trackGeo(new THREE.BoxGeometry(0.14, 2.2, 0.14));
    for (const sx of [-1.25, 1.25]) {
      const p = new THREE.Mesh(postGeo, wood);
      p.position.set(sx, 1.1, 0);
      p.castShadow = true;
      rack.add(p);
    }

    const bar = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.7, 0.12, 0.16)), wood);
    bar.position.set(0, 1.25, 0);
    rack.add(bar);

    const signBoard = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(2.4, 0.48, 0.1)), goldSign);
    signBoard.position.set(0, 2.08, 0);
    rack.add(signBoard);

    // Pair of red skis leaning against rack
    const skiGeo = this.trackGeo(new THREE.BoxGeometry(0.11, 1.75, 0.035));
    for (const sx of [-0.68, -0.46]) {
      const ski = new THREE.Mesh(skiGeo, redSki);
      ski.position.set(sx, 0.88, 0.18);
      ski.rotation.x = -0.16;
      ski.castShadow = true;
      rack.add(ski);
    }

    // Blue snowboard leaning on the right
    const board = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.32, 1.62, 0.04)), blueBoard);
    board.position.set(0.55, 0.82, 0.18);
    board.rotation.x = -0.18;
    board.castShadow = true;
    rack.add(board);

    return rack;
  }

  /**
   * Builds a charming split-rail winter fairytale courtyard & grazing paddock encircling the chalet,
   * populated with strolling & grazing fairytale reindeer and fluffy sheep wearing New Year elf hats!
   */
  private buildCourtyardWildlife(wildlifeRoot: THREE.Group | null): void {
    this.courtyardAnimals.length = 0;
    const courtyard = new THREE.Group();
    courtyard.name = 'FairytaleCourtyardPaddock';
    this.group.add(courtyard);

    const fenceMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x5c3e26, roughness: 0.88 }));
    const snowCapMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xeef5ff, roughness: 0.85 }));
    const postGeo = this.trackGeo(new THREE.CylinderGeometry(0.065, 0.075, 1.05, 7));

    const addFenceSpan = (x0: number, z0: number, x1: number, z1: number) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const posts = Math.max(2, Math.round(len / 3.2) + 1);
      const yaw = Math.atan2(x1 - x0, z1 - z0);
      for (let i = 0; i < posts; i++) {
        const t = i / (posts - 1);
        const px = x0 + (x1 - x0) * t;
        const pz = z0 + (z1 - z0) * t;
        const py = this.getYardSnowHeight(px, pz);
        const post = new THREE.Mesh(postGeo, fenceMat);
        post.position.set(px, py + 0.5, pz);
        post.castShadow = true;
        courtyard.add(post);
      }
      const midX = (x0 + x1) * 0.5;
      const midZ = (z0 + z1) * 0.5;
      const midY = this.getYardSnowHeight(midX, midZ);
      const railGeo = this.trackGeo(new THREE.BoxGeometry(0.08, 0.09, len));
      for (const ry of [0.38, 0.78]) {
        const rail = new THREE.Mesh(railGeo, fenceMat);
        rail.position.set(midX, midY + ry, midZ);
        rail.rotation.y = yaw;
        rail.castShadow = true;
        courtyard.add(rail);
      }
      const snowTop = new THREE.Mesh(this.trackGeo(new THREE.BoxGeometry(0.095, 0.045, len)), snowCapMat);
      snowTop.position.set(midX, midY + 0.84, midZ);
      snowTop.rotation.y = yaw;
      courtyard.add(snowTop);
    };

    addFenceSpan(-16.8, -14.5, -16.8, 13.2);
    addFenceSpan(16.8, -14.5, 16.8, 13.2);
    addFenceSpan(-16.8, 13.2, 16.8, 13.2);

    if (!wildlifeRoot) return;
    const deerTpl = wildlifeRoot.getObjectByName('Courtyard_Deer') ?? wildlifeRoot.getObjectByName('Spectator_Deer');
    const sheepTpl = wildlifeRoot.getObjectByName('Courtyard_Sheep');
    if (!deerTpl && !sheepTpl) return;

    const specs: Array<{
      kind: 'deer' | 'sheep';
      homeX: number;
      homeZ: number;
      rx: number;
      rz: number;
      speed: number;
      phase: number;
      scale: number;
    }> = [
      { kind: 'sheep', homeX: -11.4, homeZ: -9.8, rx: 1.9, rz: 2.3, speed: 0.24, phase: 0.4, scale: 1.05 },
      { kind: 'sheep', homeX: -12.6, homeZ: -4.2, rx: 2.1, rz: 2.6, speed: 0.20, phase: 2.1, scale: 0.96 },
      { kind: 'deer', homeX: -11.2, homeZ: 2.4, rx: 2.4, rz: 2.8, speed: 0.18, phase: 1.1, scale: 1.04 },
      { kind: 'deer', homeX: 11.4, homeZ: -6.4, rx: 2.2, rz: 2.6, speed: 0.19, phase: 3.3, scale: 1.06 },
      { kind: 'sheep', homeX: 12.2, homeZ: 1.6, rx: 2.0, rz: 2.4, speed: 0.23, phase: 4.7, scale: 1.02 },
      { kind: 'deer', homeX: -3.2, homeZ: 10.2, rx: 3.1, rz: 1.4, speed: 0.16, phase: 0.8, scale: 1.08 },
      { kind: 'sheep', homeX: 3.8, homeZ: 10.4, rx: 2.5, rz: 1.3, speed: 0.21, phase: 2.8, scale: 1.0 },
    ];

    for (const sp of specs) {
      const tpl = sp.kind === 'deer' ? (deerTpl ?? sheepTpl) : (sheepTpl ?? deerTpl);
      if (!tpl) continue;
      const clone = tpl.clone(true);
      clone.scale.setScalar(sp.scale);
      const y = this.getYardSnowHeight(sp.homeX, sp.homeZ);
      clone.position.set(sp.homeX, y, sp.homeZ);
      clone.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      courtyard.add(clone);
      const head =
        sp.kind === 'deer'
          ? (clone.getObjectByName('Deer_Head') ?? null)
          : (clone.getObjectByName('Sheep_Head') ?? null);
      const legPrefix = sp.kind === 'deer' ? 'CDeer' : 'Sheep';
      const legDefs: Array<[string, boolean, number]> = [
        ['FL', true, 0],
        ['BR', false, 0.25],
        ['FR', true, Math.PI],
        ['BL', false, Math.PI + 0.25],
      ];
      const legs: CourtyardAnimalLeg[] = [];
      for (const [suffix, isFront, phaseShift] of legDefs) {
        const hip = clone.getObjectByName(`${legPrefix}_Leg_${suffix}`);
        if (hip) {
          const shin = clone.getObjectByName(`${legPrefix}_Shin_${suffix}`) ?? null;
          legs.push({ hip, shin, isFront, phaseShift });
        }
      }
      this.courtyardAnimals.push({
        root: clone,
        head,
        legs,
        kind: sp.kind,
        homeX: sp.homeX,
        homeZ: sp.homeZ,
        radiusX: sp.rx,
        radiusZ: sp.rz,
        speed: sp.speed,
        phase: sp.phase,
        gaitPhase: sp.phase * 2.0,
        baseScale: sp.scale,
      });
    }
  }

  /**
   * Spawns our Friendly Grinch lounging on the big chalet sofa (waving when Rudolf walks nearby!)
   * AND sets up the playful Yard Snowball Fight mini-game right outside the chalet.
   */
  private buildFriendlyGrinches(): void {
    // 1. Kind Grinch relaxing cozily on the main taupe sofa beside Rudolf's seat
    //    (SofaMain front edge is at X=3.40m, seat top ~0.51m -> placing hips at X=3.62 lets his
    //    spindly green legs & elfin feet dangle playfully right over the front edge of the sofa!)
    this.sofaGrinch = new FriendlyGrinchRig();
    this.sofaGrinch.root.position.set(3.62, 0, 3.05);
    this.sofaGrinch.root.rotation.y = -1.52;
    this.sofaGrinch.root.scale.setScalar(0.86);
    this.group.add(this.sofaGrinch.root);

    // 2. Playful Yard Snowball Fight arena with Grinch & snow fort outside the chalet!
    this.yardSnowballFight = new YardSnowballFight((x, z) => this.getYardSnowHeight(x, z));
    this.group.add(this.yardSnowballFight.group);
  }

  public startYardSnowballFight(): void {
    this.yardSnowballFight?.startFight();
  }

  public throwYardSnowball(origin: Vec3, yaw: number, useExactOrigin = false): boolean {
    if (!this.yardSnowballFight) return false;
    return this.yardSnowballFight.throwPlayerSnowball(
      useExactOrigin ? origin : { x: origin.x, y: origin.y + 1.12, z: origin.z },
      yaw,
    );
  }

  public updateYardSnowballFight(
    dt: number,
    elapsedTime: number,
    playerPos: Vec3,
    inChalet: boolean,
  ): YardSnowballEvent | null {
    if (!this.yardSnowballFight) return null;
    return this.yardSnowballFight.update(dt, elapsedTime, playerPos, inChalet);
  }

  private buildScenicValleyBackdrop(
    snowMat: THREE.MeshStandardMaterial,
    spruceScene: THREE.Group | null,
  ): void {
    const backdrop = new THREE.Group();
    backdrop.name = 'ScenicValleyBackdrop';
    backdrop.userData.__excludeAO = true;

    // Rolling snowy valley descending away from the chalet panoramic window (Z > +6.5)
    const valGeo = this.trackGeo(new THREE.PlaneGeometry(360, 320, 64, 56));
    valGeo.rotateX(-Math.PI / 2);
    valGeo.translate(0, 0, 166.75);

    const pos = valGeo.getAttribute('position') as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const distZ = Math.max(0, z - 6.75);
      // Gentle drop into valley then rising flanks
      const valleyDip = -Math.sin(Math.min(1, distZ / 210) * Math.PI) * 34;
      const flanks = Math.pow(Math.abs(x) / 145, 2.0) * 48;
      const undulation = Math.sin(x * 0.045 + z * 0.03) * 4.5 + Math.cos(x * 0.09 - z * 0.05) * 2.2;
      pos.setY(i, -0.6 + valleyDip + flanks + undulation * Math.min(1, distZ / 25));

      colors[i * 3] = 0.12;
      colors[i * 3 + 1] = 0.0;
      colors[i * 3 + 2] = 0.94;
    }
    valGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    valGeo.computeVertexNormals();

    const valleyMesh = new THREE.Mesh(valGeo, snowMat);
    valleyMesh.receiveShadow = true;
    backdrop.add(valleyMesh);

    // Distant snow-laden spruces dotting the valley below the window
    const valleyTrees: Array<[number, number, number]> = [];
    for (let i = 0; i < 36; i++) {
      const angle = (i / 36) * Math.PI * 0.85 - Math.PI * 0.425;
      const dist = 24 + (i % 5) * 18 + Math.sin(i * 2.7) * 6;
      const tx = Math.sin(angle) * dist * 1.4;
      const tz = 10 + Math.cos(angle) * dist;
      const scale = 1.1 + (i % 4) * 0.35;
      valleyTrees.push([tx, tz, scale]);
    }
    backdrop.add(this.buildSpruceCluster(valleyTrees, spruceScene, -3.5, false));

    // Continuous procedural Alpine cathedral mountain amphitheater visible through the panoramic window
    this.backdropMountains = new AlpineMountainRange({
      length: 420,
      verticalDrop: 40,
      seed: 42,
      forChaletBackdrop: true,
    });
    backdrop.add(this.backdropMountains.group);

    this.group.add(backdrop);
  }

  private createMatterhornPeakGeometry(radius: number, height: number, seed: number): THREE.BufferGeometry {
    const geo = this.trackGeo(new THREE.ConeGeometry(radius, height, 18, 12, true));
    geo.translate(0, height * 0.5, 0);

    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      let x = pos.getX(i);
      const y = pos.getY(i);
      let z = pos.getZ(i);

      const hFrac = THREE.MathUtils.clamp(y / height, 0, 1);
      const ang = Math.atan2(z, x);

      // Sharp alpine arête ridges (4-sided pyramidal horn character)
      const ridge = Math.abs(Math.cos(ang * 2.0 + seed)) * 0.34 + Math.sin(ang * 5.0 + seed * 1.7) * 0.14;
      const crag = Math.sin(y * 0.08 + ang * 3.0 + seed) * 0.12;
      const scale = 1.0 + (ridge + crag) * (1.0 - hFrac * 0.65);

      x *= scale;
      z *= scale;
      // Slight iconic horn bend near summit
      x += Math.pow(hFrac, 2.4) * Math.sin(seed) * radius * 0.12;

      pos.setXYZ(i, x, y, z);

      // Snow on upper faces & sunlit ridges vs dark alpine granite cliffs
      const snowMix = THREE.MathUtils.clamp(
        (hFrac - 0.18) * 1.35 + Math.cos(ang * 2.0 + seed) * 0.25,
        0,
        1,
      );
      const rockR = 0.24, rockG = 0.27, rockB = 0.34;
      const snowR = 0.90, snowG = 0.94, snowB = 0.99;
      colors[i * 3] = THREE.MathUtils.lerp(rockR, snowR, snowMix);
      colors[i * 3 + 1] = THREE.MathUtils.lerp(rockG, snowG, snowMix);
      colors[i * 3 + 2] = THREE.MathUtils.lerp(rockB, snowB, snowMix);
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    return geo;
  }

  private buildSpruceCluster(
    placements: Array<[number, number, number]>,
    spruceScene: THREE.Group | null,
    baseY: number | ((x: number, z: number) => number),
    castShadows = true,
  ): THREE.Group {
    const cluster = new THREE.Group();
    const resolveY = (x: number, z: number): number => (typeof baseY === 'function' ? baseY(x, z) : baseY);

    if (spruceScene) {
      const preferredNames = [
        'Spruce_Tall',
        'Spruce_Wide',
        'Fir_Silver',
        'Pine_Swiss',
        'Larch_Winter',
        'Mugo_Bush',
        'Rowan_Winter',
        'Birch_Frost',
        'Cedar_Twisted',
        'Spruce_0',
        'Spruce_1',
        'Spruce_2',
      ];
      const speciesNodes: THREE.Object3D[] = [];
      for (const name of preferredNames) {
        const found = spruceScene.getObjectByName(name);
        if (found) speciesNodes.push(found);
      }
      if (speciesNodes.length === 0) {
        speciesNodes.push(spruceScene);
      }

      const berryGeoCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
      placements.forEach(([x, z, scale], idx) => {
        const source = speciesNodes[idx % speciesNodes.length];
        const clone = source.clone(true);
        const hVar = 0.86 + ((idx * 19) % 10) * 0.035;
        const wVar = 0.88 + ((idx * 11) % 10) * 0.028;
        clone.position.set(x, resolveY(x, z), z);
        clone.scale.set(scale * wVar, scale * hVar, scale * wVar);
        clone.rotation.set(
          (((idx * 7) % 9) - 4) * 0.014,
          (x * 1.7 + z * 0.9 + idx * 1.3) % (Math.PI * 2),
          (((idx * 13) % 9) - 4) * 0.014,
        );
        clone.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            const matName = Array.isArray(o.material)
              ? o.material.map((m) => m.name).join(' ')
              : o.material?.name ?? '';
            const isFrond = /frond/i.test(o.name) || /frond/i.test(matName);
            const isBerry = /berr(y|ies)/i.test(o.name) || /berr(y|ies)/i.test(matName);
            const triCount = o.geometry.index
              ? o.geometry.index.count / 3
              : (o.geometry.attributes.position?.count ?? 0) / 3;
            if (isBerry || triCount > 10000) {
              let lite = berryGeoCache.get(o.geometry);
              if (!lite) {
                lite = this.trackGeo(createLightBerryGeometry(o.geometry));
                berryGeoCache.set(o.geometry, lite);
              }
              o.geometry = lite;
            }
            o.castShadow = castShadows && !isFrond && !isBerry;
            o.receiveShadow = true;
          }
        });
        cluster.add(clone);
      });
      return cluster;
    }

    // Procedural tiered snow-laden alpine spruces using InstancedMesh
    const count = placements.length;
    const trunkGeo = this.trackGeo(new THREE.CylinderGeometry(0.16, 0.28, 1.5, 6));
    trunkGeo.translate(0, 0.75, 0);
    const trunkMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x4b3322, roughness: 0.9 }));

    const tier1Geo = this.trackGeo(new THREE.ConeGeometry(1.7, 2.7, 7));
    tier1Geo.translate(0, 2.35, 0);
    const tier2Geo = this.trackGeo(new THREE.ConeGeometry(1.3, 2.4, 7));
    tier2Geo.translate(0, 3.85, 0);
    const tier3Geo = this.trackGeo(new THREE.ConeGeometry(0.85, 1.9, 7));
    tier3Geo.translate(0, 5.15, 0);

    const foliageMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0x1f4733, roughness: 0.86 }));
    const snowCapGeo = this.trackGeo(new THREE.ConeGeometry(0.82, 1.15, 7));
    snowCapGeo.translate(0, 5.55, 0);
    const snowCapMat = this.trackMat(new THREE.MeshStandardMaterial({ color: 0xf0f6ff, roughness: 0.72 }));

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
    const t1 = new THREE.InstancedMesh(tier1Geo, foliageMat, count);
    const t2 = new THREE.InstancedMesh(tier2Geo, foliageMat, count);
    const t3 = new THREE.InstancedMesh(tier3Geo, foliageMat, count);
    const caps = new THREE.InstancedMesh(snowCapGeo, snowCapMat, count);

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i++) {
      const [x, z, scale] = placements[i];
      dummy.position.set(x, resolveY(x, z), z);
      dummy.rotation.set(0, (i * 2.39996) % (Math.PI * 2), 0);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      t1.setMatrixAt(i, dummy.matrix);
      t2.setMatrixAt(i, dummy.matrix);
      t3.setMatrixAt(i, dummy.matrix);
      caps.setMatrixAt(i, dummy.matrix);
    }

    for (const m of [trunks, t1, t2, t3, caps]) {
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      m.instanceMatrix.needsUpdate = true;
      cluster.add(m);
    }

    return cluster;
  }

  public getChaletEntrySpawn(): Vec3 {
    return { x: 0, y: 0, z: -4.85 };
  }

  private registerCameraOccluder(object: THREE.Object3D): void {
    this.cameraOccluders.push({ object, box: new THREE.Box3().setFromObject(object).expandByScalar(0.12) });
  }

  // Only hide thin indoor structural pillars when strictly between camera and Rudolf (never yard trees!).
  public updateCameraOcclusion(camera: THREE.Vector3, player: THREE.Vector3): void {
    const ray = this.sightLine;
    ray.origin.copy(camera);
    ray.direction.copy(player).sub(camera);
    ray.direction.y += 1.25;
    const distance = ray.direction.length();
    if (distance < 0.8) {
      for (const { object } of this.cameraOccluders) object.visible = true;
      return;
    }
    ray.direction.multiplyScalar(1 / distance);
    const maxBlockDistSq = Math.max(0, distance - 0.75) ** 2;
    for (const { object, box } of this.cameraOccluders) {
      const hit = ray.intersectBox(box, this.sightHit);
      const blocksLine = hit !== null && camera.distanceToSquared(this.sightHit) < maxBlockDistSq;
      object.visible = !box.containsPoint(camera) && !blocksLine;
    }
  }

  public getYardEntrySpawn(): Vec3 {
    const x = 0, z = -8.35;
    return { x, y: this.yardWalkHeight(x, z), z };
  }

  private yardWalkHeight(x: number, z: number): number {
    const floorY = villageWalkHeight(x, z);
    if (floorY !== null) return floorY;
    // Distance outside the deck rectangle, including rounded transitions at its corners.
    const dx = Math.max(0, Math.abs(x) - 2.68);
    const dz = Math.max(0, -8.95 - z, z + 6.4);
    const blend = THREE.MathUtils.smoothstep(Math.hypot(dx, dz), 0, 0.5);
    return blend === 0 ? 0 : blend * this.getYardSnowHeight(x, z);
  }

  public getChaletBounds(): Required<ChaletBounds> {
    return { ...DEFAULT_CHALET_BOUNDS };
  }

  public setTableMugVisible(visible: boolean): void {
    this.mugVisible = visible;
    if (this.tableMug) this.tableMug.visible = visible;
    if (this.steamPoints) this.steamPoints.visible = visible;
  }

  public getSofaSitPose(): {
    sitPos: Vec3; sitYaw: number; standPos: Vec3; cameraPos: Vec3; cameraLookAt: Vec3;
  } {
    // The gap between throw pillows on the second module, facing the hearth and glazing.
    return {
      sitPos: { x: 3.83, y: 0.35, z: 1.58 },
      sitYaw: -1.14,
      standPos: { x: 2.67, y: 0, z: 1.58 },
      cameraPos: { x: 5.24, y: 2.05, z: -0.74 },
      cameraLookAt: { x: -0.64, y: 1.28, z: 2.52 },
    };
  }

  private refillTangerines(): void {
    for (const fruit of this.tangerines) fruit.visible = true;
    this.refillIn = 0;
  }

  public eatTangerine(): { remaining: number; refilled: boolean; pos: Vec3 } {
    const next = this.tangerines.find((fruit) => fruit.visible);
    const pos = this.bowlOrigin.clone();
    if (!next) {
      this.refillTangerines();
      return { remaining: this.tangerines.length, refilled: true, pos };
    }
    next.visible = false; // The stem and leaves inherit visibility.
    const remaining = this.tangerines.filter((fruit) => fruit.visible).length;
    if (remaining === 0) this.refillIn = 2.2;
    if (!this.citrusBurst) {
      const geometry = this.trackGeo(new THREE.BufferGeometry());
      const colors = new Float32Array(24 * 3);
      for (let i = 0; i < 24; i++) {
        new THREE.Color(i % 3 ? 0xff8a0d : 0xffed86).toArray(colors, i * 3);
      }
      geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(colors.length), 3));
      const material = this.trackMat(new THREE.PointsMaterial({
        vertexColors: true, size: 0.074, transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending,
        map: this.createSoftRadialTexture(32, [
          [0, '#fff'], [0.4, '#ffffffcc'], [1, '#ffffff00'],
        ]),
      }));
      this.citrusBurst = new THREE.Points(geometry, material);
      this.citrusBurst.name = 'CitrusSparkles';
      this.citrusBurst.frustumCulled = false;
      this.group.add(this.citrusBurst);
    }
    this.citrusBurst.position.copy(pos);
    this.citrusBurst.visible = true;
    this.burstAge = 0;
    this.updateCitrus(0);
    return { remaining, refilled: false, pos };
  }

  private updateCitrus(dt: number): void {
    if (this.refillIn > 0) {
      this.refillIn -= dt;
      if (this.refillIn <= 1e-6) this.refillTangerines();
    }
    const burst = this.citrusBurst;
    if (!burst?.visible) return;
    this.burstAge += dt;
    const t = this.burstAge / 0.72;
    if (t >= 1) {
      burst.visible = false;
      return;
    }
    const positions = burst.geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      const angle = i * 2.4 + t * 0.65;
      const r = (0.08 + t * 0.37) * (0.55 + (i % 5) * 0.12);
      positions.setXYZ(i, r * Math.cos(angle), t * (1.35 + (i % 7) * 0.1 - 1.29 * t), r * Math.sin(angle));
    }
    positions.needsUpdate = true;
    burst.material.opacity = 1 - t * t;
  }

  public stokeFire(): void {
    this.fireBoost = 1.0;
  }

  public getFireBoost(): number {
    return this.fireBoost;
  }

  public triggerDoorOpen(): void {
    this.doorOpenTimer = 2.6;
  }

  private resolveCircleBox(
    x: number,
    z: number,
    radius: number,
    box: BoxCollider2D,
  ): { x: number; z: number } {
    const closestX = THREE.MathUtils.clamp(x, box.minX, box.maxX);
    const closestZ = THREE.MathUtils.clamp(z, box.minZ, box.maxZ);
    const dx = x - closestX;
    const dz = z - closestZ;
    const distSq = dx * dx + dz * dz;

    if (distSq >= radius * radius) {
      return { x, z };
    }

    if (distSq > 1e-8) {
      const dist = Math.sqrt(distSq);
      const push = radius - dist;
      return {
        x: x + (dx / dist) * push,
        z: z + (dz / dist) * push,
      };
    }

    // Center is strictly inside the box: push out through the nearest face
    const dLeft = Math.abs(x - box.minX);
    const dRight = Math.abs(box.maxX - x);
    const dFront = Math.abs(z - box.minZ);
    const dBack = Math.abs(box.maxZ - z);
    const minD = Math.min(dLeft, dRight, dFront, dBack);
    if (minD === dLeft) return { x: box.minX - radius, z };
    if (minD === dRight) return { x: box.maxX + radius, z };
    if (minD === dFront) return { x, z: box.minZ - radius };
    return { x, z: box.maxZ + radius };
  }

  private resolveCircleObstacle(
    x: number,
    z: number,
    radius: number,
    obs: CircleCollider2D,
  ): { x: number; z: number } {
    const dx = x - obs.x;
    const dz = z - obs.z;
    const minDist = radius + obs.radius;
    const distSq = dx * dx + dz * dz;
    if (distSq >= minDist * minDist) {
      return { x, z };
    }
    const dist = Math.sqrt(distSq);
    if (dist < 1e-5) {
      return { x: obs.x + minDist, z: obs.z };
    }
    const push = minDist - dist;
    return {
      x: x + (dx / dist) * push,
      z: z + (dz / dist) * push,
    };
  }

  public clampWalkPosition(pos: Vec3, inChalet: boolean): Vec3 {
    const bounds = inChalet ? ROOM : YARD;
    const clamp = THREE.MathUtils.clamp;
    let x = clamp(pos.x, bounds.minX, bounds.maxX);
    let z = clamp(pos.z, bounds.minZ, bounds.maxZ);
    const r = WALK_PLAYER_RADIUS;
    const { minX, maxX, topZ, bottomZ, height } = STAIRS;
    if (inChalet && x >= minX && x <= maxX && z >= topZ && z <= bottomZ) {
      return {
        x: clamp(x, minX + r, maxX - r),
        y: height * ((bottomZ - z) / (bottomZ - topZ)),
        z,
      };
    }

    const upstairs = inChalet && pos.y >= 1.8;
    const boxes = upstairs ? this.loftBoxColliders : inChalet ? this.chaletBoxColliders : this.yardBoxColliders;
    const circles = upstairs ? [] : inChalet ? this.chaletCircleColliders : this.yardCircleColliders;
    for (let pass = 0; pass < 3; pass++) {
      for (const box of boxes) ({ x, z } = this.resolveCircleBox(x, z, r, box));
      for (const circle of circles) ({ x, z } = this.resolveCircleObstacle(x, z, r, circle));
      if (!inChalet) {
        // Solid collision against live strolling courtyard reindeer, sheep, and Yard Grinch!
        for (let i = 0; i < this.courtyardAnimals.length; i++) {
          const a = this.courtyardAnimals[i];
          const aRadius = (a.kind === 'deer' ? 0.62 : 0.48) * a.baseScale;
          ({ x, z } = this.resolveCircleObstacle(x, z, r, {
            x: a.root.position.x,
            z: a.root.position.z,
            radius: aRadius,
          }));
        }
        if (this.yardSnowballFight) {
          const gp = this.yardSnowballFight.getGrinchPosition();
          ({ x, z } = this.resolveCircleObstacle(x, z, r, { x: gp.x, z: gp.z, radius: 0.48 }));
        }
      }

      x = clamp(x, bounds.minX, bounds.maxX);
      z = clamp(z, bounds.minZ, bounds.maxZ);
      if (upstairs) {
        // Project onto the nearer arm of the L so movement can slide along either rail.
        z = Math.min(z, 3.3);
        if (x > -4.45 && z > -2.85) {
          if (x + 4.45 < z + 2.85) x = -4.45;
          else z = -2.85;
        }
      }
      if (inChalet) {
        // Side rails block lateral entry. Only the upper floor opens onto the landing.
        if (z >= topZ && z <= bottomZ) x = Math.min(x, minX - r);
        if (!upstairs && z < topZ && x >= minX) z = Math.min(z, topZ - r);
      }
    }
    if (!inChalet) return { x, y: this.yardWalkHeight(x, z), z };
    return { x, y: upstairs ? height : 0, z };
  }

  public getInteractables(): ChaletInteractable[] {
    return this.interactables;
  }

  public findNearestInteractable(pos: Vec3, inChalet: boolean): ChaletInteractable | null {
    this.lastPlayerPos.set(pos.x, pos.y, pos.z);
    this.hasPlayerPos = true;

    if (inChalet && pos.y > 0.45) return null;
    const targetZone = inChalet ? 'chalet' : 'yard';
    let best: ChaletInteractable | null = null;
    let bestDistSq = Infinity;

    for (const item of this.interactables) {
      if (item.zone !== targetZone) continue;
      if (Math.abs(pos.y - item.position.y) > 1.65) continue;
      const dx = pos.x - item.position.x;
      const dz = pos.z - item.position.z;
      const distSq = dx * dx + dz * dz;
      if (distSq <= item.radius * item.radius && distSq < bestDistSq) {
        best = item;
        bestDistSq = distSq;
      }
    }

    return best;
  }

  public update(
    dt: number,
    elapsedTime: number,
    weather?: WeatherState,
    sunDir?: THREE.Vector3,
    playerPos?: Vec3,
  ): void {
    const safeDt = Math.min(dt, 0.1);
    this.updateCitrus(dt);
    if (playerPos) {
      this.lastPlayerPos.set(playerPos.x, playerPos.y, playerPos.z);
      this.hasPlayerPos = true;
    }

    this.village?.update(safeDt, elapsedTime, this.hasPlayerPos ? this.lastPlayerPos : undefined, weather?.kind);
    this.fireBoost = Math.max(0, this.fireBoost - safeDt / 18.0);
    if (this.backdropMountains && weather && sunDir) {
      this.backdropMountains.update(weather, sunDir);
    }

    this.flameUniforms.uTime.value = elapsedTime;
    this.flameUniforms.uBoost.value = this.fireBoost;

    // Flicker warm fireplace PointLight
    const flicker =
      Math.sin(elapsedTime * 11.3) * 0.45 +
      Math.sin(elapsedTime * 19.7 + 1.4) * 0.3 +
      Math.cos(elapsedTime * 7.1) * 0.25;
    this.fireLight.intensity = 5.8 + this.fireBoost * 4.5 + flicker * (0.7 + this.fireBoost * 0.5);
    this.fireLight.distance = 8.2 + this.fireBoost * 2.2;

    // Warm living pulse on exterior porch sconce & chalet facade windows
    if (this.porchLight) {
      this.porchLight.intensity = 4.2 + this.fireBoost * 1.4 + flicker * 0.25;
    }
    if (this.exteriorWindowGlowMats.length > 1) {
      this.exteriorWindowGlowMats[1].emissiveIntensity = 2.0 + this.fireBoost * 0.9 + flicker * 0.14;
    }

    if (this.flameGroup) {
      const s = 1.0 + this.fireBoost * 0.24 + flicker * 0.04;
      this.flameGroup.scale.set(1.0 + this.fireBoost * 0.18, s, 1.0 + this.fireBoost * 0.18);
    }

    // Animate rising fireplace embers
    if (this.emberPoints && this.emberPositions && this.emberPhases) {
      const count = this.emberPhases.length;
      const speed = 0.65 + this.fireBoost * 0.85;
      for (let i = 0; i < count; i++) {
        this.emberPhases[i] = (this.emberPhases[i] + safeDt * speed * (0.6 + (i % 5) * 0.15)) % 1.0;
        const p = this.emberPhases[i];
        const i3 = i * 3;
        this.emberPositions[i3] = Math.sin(elapsedTime * 3.0 + i * 1.7) * 0.22 * (1.0 - p * 0.4);
        this.emberPositions[i3 + 1] = p * (0.7 + this.fireBoost * 0.14);
        this.emberPositions[i3 + 2] = Math.cos(elapsedTime * 2.4 + i * 2.3) * 0.28;
      }
      (this.emberPoints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }

    // Animate rising hot cocoa steam wisps
    if (this.steamPoints?.visible && this.steamPositions && this.steamPhases) {
      const count = this.steamPhases.length;
      for (let i = 0; i < count; i++) {
        this.steamPhases[i] = (this.steamPhases[i] + safeDt * (0.28 + (i % 4) * 0.055)) % 1.0;
        const p = this.steamPhases[i];
        const i3 = i * 3;
        const curlRadius = 0.015 + p * 0.065;
        this.steamPositions[i3] = Math.sin(elapsedTime * 1.8 + i * 1.3 + p * 4.2) * curlRadius;
        this.steamPositions[i3 + 1] = p * 0.55;
        this.steamPositions[i3 + 2] = Math.cos(elapsedTime * 1.5 + i * 1.9 + p * 3.6) * curlRadius;
      }
      (this.steamPoints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
    }

    // Smoothly swing FrontExitDoor open ~75° when triggered or when Rudolf walks within 1.8m
    if (this.doorOpenTimer > 0) {
      this.doorOpenTimer = Math.max(0, this.doorOpenTimer - safeDt);
    }
    let nearDoor = false;
    if (this.hasPlayerPos) {
      const dx = this.lastPlayerPos.x - this.doorWorldPos.x;
      const dz = this.lastPlayerPos.z - this.doorWorldPos.z;
      nearDoor = this.lastPlayerPos.y < 0.45 && dx * dx + dz * dz <= 1.8 * 1.8;
    }
    const targetOpen = this.doorOpenTimer > 0 || nearDoor ? 1.0 : 0.0;
    const doorLambda = targetOpen > this.doorOpenAmount ? 5.5 : 3.2;
    this.doorOpenAmount = THREE.MathUtils.lerp(
      this.doorOpenAmount,
      targetOpen,
      1 - Math.exp(-doorLambda * safeDt),
    );
    if (this.doorHingePivot) {
      const prevOpen = this.doorHingePivot.rotation.y;
      const nextOpen = this.doorOpenAmount * THREE.MathUtils.degToRad(110);
      this.doorHingePivot.rotation.y = nextOpen;

      // Gentle jingle-bell sway in the breeze + cheerful extra swing when the door opens/closes!
      if (this.doorBellsPivot) {
        const doorVel = Math.abs(nextOpen - prevOpen) / Math.max(0.004, safeDt);
        const breeze = Math.sin(elapsedTime * 2.6) * 0.045;
        const swing = Math.sin(elapsedTime * 11.5) * Math.min(0.28, doorVel * 0.12);
        this.doorBellsPivot.rotation.z = breeze + swing;
        this.doorBellsPivot.rotation.x = Math.cos(elapsedTime * 2.1) * 0.03 + Math.min(0.16, doorVel * 0.07);
      }
      if (this.doorWreathBulbMat) {
        this.doorWreathBulbMat.emissiveIntensity = 2.3 + Math.sin(elapsedTime * 3.8) * 0.45;
      }
    }
    if (this.festiveDecor) {
      this.festiveDecor.update(safeDt, elapsedTime);
    }
    if (this.sofaGrinch) {
      this.sofaGrinch.update(safeDt, elapsedTime, 'sit_sofa', {
        playerPos: this.hasPlayerPos ? this.lastPlayerPos : undefined,
        seatHeight: 0.56,
      });
    }

    // Animate strolling & grazing fairytale reindeer and sheep with real bending 2-bone legs!
    for (let i = 0; i < this.courtyardAnimals.length; i++) {
      const a = this.courtyardAnimals[i];
      const grazeCycle = Math.sin(elapsedTime * 0.42 + a.phase * 1.7);
      const isGrazing = grazeCycle > 0.55;
      const t = elapsedTime * a.speed + a.phase;
      const nx = a.homeX + Math.cos(t) * a.radiusX;
      const nz = a.homeZ + Math.sin(t) * a.radiusZ;
      const curX = a.root.position.x;
      const curZ = a.root.position.z;

      let walkBlend = 0;
      const aRadius = (a.kind === 'deer' ? 0.62 : 0.48) * a.baseScale;
      const minPlayerDist = aRadius + WALK_PLAYER_RADIUS + 0.14;
      const playerNearby =
        this.hasPlayerPos &&
        Math.hypot(this.lastPlayerPos.x - curX, this.lastPlayerPos.z - curZ) < minPlayerDist + 0.45;
      if (!isGrazing && !playerNearby) {
        const moveAlpha = 1 - Math.exp(-safeDt * 2.2);
        let px = THREE.MathUtils.lerp(curX, nx, moveAlpha);
        let pz = THREE.MathUtils.lerp(curZ, nz, moveAlpha);
        // Keep strolling animals from walking into Rudolf, chalet walls, or the SkiRack
        if (this.hasPlayerPos) {
          ({ x: px, z: pz } = this.resolveCircleObstacle(px, pz, aRadius, {
            x: this.lastPlayerPos.x,
            z: this.lastPlayerPos.z,
            radius: WALK_PLAYER_RADIUS + 0.12,
          }));
        }
        for (const box of this.yardBoxColliders) {
          ({ x: px, z: pz } = this.resolveCircleBox(px, pz, aRadius, box));
        }
        const stepDist = Math.hypot(px - curX, pz - curZ);
        const strideRate = a.kind === 'sheep' ? 11.5 : 8.2;
        a.gaitPhase += Math.max(stepDist * strideRate, safeDt * 3.8);
        walkBlend = 1;

        const py = this.getYardSnowHeight(px, pz);
        const stepBounce = Math.abs(Math.sin(a.gaitPhase)) * (a.kind === 'sheep' ? 0.032 : 0.038);
        a.root.position.set(px, py + stepBounce, pz);

        const vx = nx - curX;
        const vz = nz - curZ;
        if (vx * vx + vz * vz > 0.01) {
          const targetYaw = Math.atan2(vx, vz);
          let diff = targetYaw - a.root.rotation.y;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          a.root.rotation.y += diff * (1 - Math.exp(-safeDt * 3.5));
        }
        if (a.head) {
          a.head.rotation.x = THREE.MathUtils.lerp(
            a.head.rotation.x,
            Math.sin(a.gaitPhase * 2) * 0.055,
            1 - Math.exp(-safeDt * 5),
          );
          a.head.rotation.y = Math.sin(elapsedTime * 1.3 + a.phase) * 0.16;
        }
      } else {
        const py = this.getYardSnowHeight(curX, curZ);
        a.root.position.y = THREE.MathUtils.lerp(a.root.position.y, py, 1 - Math.exp(-safeDt * 6));
        if (a.head) {
          const lookAtPlayer =
            this.hasPlayerPos &&
            Math.hypot(this.lastPlayerPos.x - curX, this.lastPlayerPos.z - curZ) < 4.5;
          const targetPitch = lookAtPlayer ? -0.05 : 0.42 + Math.sin(elapsedTime * 4.5 + a.phase) * 0.08;
          a.head.rotation.x = THREE.MathUtils.lerp(a.head.rotation.x, targetPitch, 1 - Math.exp(-safeDt * 4.5));
        }
      }

      // Quadruped hip swing + natural knee/hock bending during each leg's forward swing phase!
      const legLerp = 1 - Math.exp(-safeDt * 12);
      const hipAmp = a.kind === 'deer' ? 0.42 : 0.46;
      const kneeAmp = a.kind === 'deer' ? 0.72 : 0.64;
      for (let li = 0; li < a.legs.length; li++) {
        const leg = a.legs[li];
        const ph = a.gaitPhase + leg.phaseShift;
        const swingForward = Math.max(0, Math.cos(ph)); // peaks as hoof lifts & swings forward
        const targetHipX = walkBlend > 0 ? -Math.sin(ph) * hipAmp : 0;
        // Front knees fold backward (+X), hind hocks flex cleanly (-X) while swinging forward!
        const targetShinX =
          walkBlend > 0 ? (leg.isFront ? swingForward * kneeAmp : -swingForward * kneeAmp * 0.78) : 0;
        leg.hip.rotation.x += (targetHipX - leg.hip.rotation.x) * legLerp;
        if (leg.shin) {
          leg.shin.rotation.x += (targetShinX - leg.shin.rotation.x) * legLerp;
        }
      }
    }
  }

  private trackGeo<T extends THREE.BufferGeometry>(geo: T): T {
    this.disposableGeos.push(geo);
    return geo;
  }

  private trackMat<T extends THREE.Material>(mat: T): T {
    this.disposableMats.push(mat);
    return mat;
  }

  public dispose(): void {
    this.interiorEnvRT?.dispose();
    this.interiorEnvRT = null;
    this.interiorEnvMaterials.length = 0;
    if (this.propContactShadows) {
      this.group.remove(this.propContactShadows);
      this.propContactShadows.dispose();
      this.propContactShadows = null;
    }
    this.village?.dispose();
    this.village = null;
    this.courtyardAnimals.length = 0;
    if (this.sofaGrinch) {
      this.group.remove(this.sofaGrinch.root);
      this.sofaGrinch.dispose();
      this.sofaGrinch = null;
    }
    if (this.yardSnowballFight) {
      this.group.remove(this.yardSnowballFight.group);
      this.yardSnowballFight.dispose();
      this.yardSnowballFight = null;
    }
    if (this.festiveDecor) {
      this.group.remove(this.festiveDecor.group);
      this.festiveDecor.dispose();
      this.festiveDecor = null;
    }
    this.group.traverse((obj) => {
      if (obj instanceof LightPools) {
        obj.dispose();
        return;
      }
      if (obj instanceof THREE.InstancedMesh && obj.name === 'BrassBacklight') obj.dispose();
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
        if (obj.geometry && !this.disposableGeos.includes(obj.geometry)) {
          obj.geometry.dispose();
        }
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => {
            if (!this.disposableMats.includes(m)) m.dispose();
          });
        } else if (obj.material && !this.disposableMats.includes(obj.material)) {
          obj.material.dispose();
        }
      }
    });
    for (const g of this.disposableGeos) g.dispose();
    for (const m of this.disposableMats) m.dispose();
    for (const t of this.disposableTextures) t.dispose();
    this.disposableGeos.length = 0;
    this.disposableMats.length = 0;
    this.disposableTextures.length = 0;
    this.group.clear();
  }
}
