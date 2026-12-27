import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export interface BoxCollider2D {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface ChaletFestiveHandles {
  group: THREE.Group;
  update(dt: number, elapsedTime: number): void;
  dispose(): void;
}

/**
 * Rich festive interior showcase for Rudolf's 2-story Alpine Chalet:
 * 1. Glowing 3D faceted crimson Christmas star + 14 wrapped gift boxes under ChristmasTree
 * 2. Abundant New Year banquet on DiningTable: giant steaming stuffed roasted duck,
 *    kids' champagne bottles, fruit juice carafes, glasses, fruits, tart & flickering candles
 * 3. 2nd-floor mezzanine (Y = 3.55m): walnut chess lounge with 3D chessmen & 2 plush armchairs,
 *    potted indoor greenery & festive red poinsettias, luxury glowing golden LED wireframe
 *    Christmas reindeer sculptures, and 4 gilded-frame oil paintings of Rudolf's world travels.
 */
export function buildChaletFestiveDecor(
  chaletRoot: THREE.Object3D,
  loftBoxColliders: BoxCollider2D[],
  createSoftRadialTexture: (size: number, stops: Array<[number, string]>) => THREE.CanvasTexture,
): ChaletFestiveHandles {
  const root = new THREE.Group();
  root.name = 'ChaletFestiveDecor';

  const disposableGeos: THREE.BufferGeometry[] = [];
  const disposableMats: THREE.Material[] = [];
  const disposableTextures: THREE.Texture[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposableGeos.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposableMats.push(m);
    return m;
  };
  const texLoader = new THREE.TextureLoader();

  // Animated handles
  let redStarGroup: THREE.Group | null = null;
  let redStarLight: THREE.PointLight | null = null;
  let redStarMat: THREE.MeshStandardMaterial | null = null;
  let roastSteamPoints: THREE.Points | null = null;
  let roastSteamPos: Float32Array | null = null;
  let roastSteamPhases: Float32Array | null = null;
  const ledDeerBulbMats: THREE.MeshStandardMaterial[] = [];
  const candleFlameMeshes: Array<{ mesh: THREE.Mesh; phase: number; baseY: number }> = [];

  // =========================================================================
  // 1. CHRISTMAS TREE: GLOWING 3D RUBY RED STAR + 14 RIBBON-WRAPPED GIFTS
  // =========================================================================
  const treeObj = chaletRoot.getObjectByName('ChristmasTree');
  const treeCenter = new THREE.Vector3(-5.6, 0, 4.8);
  let treeTopY = 4.58;
  if (treeObj) {
    treeObj.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(treeObj);
    treeObj.getWorldPosition(treeCenter);
    treeCenter.y = 0;
    if (Number.isFinite(box.max.y) && box.max.y > 2.0) {
      treeTopY = box.max.y - 0.14;
    }
    // Hide the thin flat yellow Star_Glow so our rich 3D glowing red star crowns the tree cleanly
    treeObj.traverse((o) => {
      if (o.name.toLowerCase().includes('star')) {
        o.visible = false;
      }
    });
  }

  // Sculpted 3D faceted 5-pointed glowing crimson Christmas star (visible from all 360°!)
  redStarGroup = new THREE.Group();
  redStarGroup.name = 'GlowingRedTreeStar';
  redStarGroup.position.set(treeCenter.x, treeTopY + 0.18, treeCenter.z);

  const starPos: number[] = [];
  const outerR = 0.27;
  const innerR = 0.115;
  const depthZ = 0.095;
  const starPts: Array<[number, number]> = [];
  for (let i = 0; i < 10; i++) {
    const ang = (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outerR : innerR;
    starPts.push([Math.sin(ang) * r, Math.cos(ang) * r]);
  }
  for (let i = 0; i < 10; i++) {
    const [x0, y0] = starPts[i]!;
    const [x1, y1] = starPts[(i + 1) % 10]!;
    // Front pyramid facet
    starPos.push(0, 0, depthZ, x0, y0, 0, x1, y1, 0);
    // Back pyramid facet
    starPos.push(0, 0, -depthZ, x1, y1, 0, x0, y0, 0);
  }
  const starGeo = trackGeo(new THREE.BufferGeometry());
  starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  starGeo.computeVertexNormals();

  redStarMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff293b,
      emissive: new THREE.Color(0xff182e),
      emissiveIntensity: 3.4,
      roughness: 0.18,
      metalness: 0.25,
    }),
  );
  const starMeshA = new THREE.Mesh(starGeo, redStarMat);
  // Second crossed 3D star rotated 90° so it reads plump & dimensional even from the side!
  const starMeshB = new THREE.Mesh(starGeo, redStarMat);
  starMeshB.rotation.y = Math.PI * 0.5;
  starMeshB.scale.set(0.86, 1.0, 0.86);

  const starGoldCollar = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.032, 0.048, 0.14, 10)),
    trackMat(new THREE.MeshStandardMaterial({ color: 0xf4c455, metalness: 0.88, roughness: 0.22 })),
  );
  starGoldCollar.position.y = -0.18;

  redStarLight = new THREE.PointLight(0xff3b47, 0.9, 2.2, 2.0);
  redStarLight.position.set(-0.22, -0.05, -0.18);
  redStarGroup.add(starMeshA, starMeshB, starGoldCollar, redStarLight);
  root.add(redStarGroup);

  // Festive Gift Boxes piled abundantly under the Christmas tree (red, gold, emerald, royal blue, cream)
  const giftsGroup = new THREE.Group();
  giftsGroup.name = 'TreeGiftsPile';
  root.add(giftsGroup);

  const giftBoxPalettes: Array<{ box: number; ribbon: number; metal?: number }> = [
    { box: 0xd62839, ribbon: 0xffd15c }, // Classic crimson + gold ribbon
    { box: 0xf2bf4b, ribbon: 0xc91f30, metal: 0.48 }, // Metallic gold + crimson ribbon
    { box: 0x1d7044, ribbon: 0xffd15c }, // Alpine emerald + gold ribbon
    { box: 0xf8f1e5, ribbon: 0xd62839 }, // Snowy cream + red silk ribbon
    { box: 0x265999, ribbon: 0xf5c85b }, // Midnight blue + gold ribbon
    { box: 0xb81d2d, ribbon: 0xf9f3e8 }, // Deep ruby + ivory ribbon
  ];

  const giftMats = giftBoxPalettes.map((p) => ({
    box: trackMat(
      new THREE.MeshStandardMaterial({
        color: p.box,
        roughness: p.metal ? 0.3 : 0.48,
        metalness: p.metal ?? 0.08,
      }),
    ),
    ribbon: trackMat(
      new THREE.MeshStandardMaterial({
        color: p.ribbon,
        roughness: 0.28,
        metalness: 0.42,
      }),
    ),
  }));

  const giftSpecs: Array<{
    ang: number;
    dist: number;
    w: number;
    h: number;
    d: number;
    rotY: number;
    pal: number;
    yOffset?: number;
  }> = [
    { ang: -2.6, dist: 0.85, w: 0.44, h: 0.34, d: 0.38, rotY: 0.25, pal: 0 },
    { ang: -2.05, dist: 1.02, w: 0.38, h: 0.42, d: 0.36, rotY: -0.4, pal: 1 },
    { ang: -1.45, dist: 0.92, w: 0.50, h: 0.28, d: 0.40, rotY: 0.65, pal: 2 },
    { ang: -0.88, dist: 1.06, w: 0.36, h: 0.36, d: 0.36, rotY: 0.15, pal: 0 },
    { ang: -0.35, dist: 0.88, w: 0.42, h: 0.30, d: 0.34, rotY: -0.55, pal: 1 },
    { ang: 0.22, dist: 0.96, w: 0.34, h: 0.44, d: 0.32, rotY: 0.42, pal: 3 },
    { ang: 0.82, dist: 0.86, w: 0.46, h: 0.32, d: 0.42, rotY: -0.22, pal: 4 },
    { ang: 1.48, dist: 0.92, w: 0.36, h: 0.30, d: 0.36, rotY: 0.5, pal: 5 },
    { ang: -1.78, dist: 1.38, w: 0.34, h: 0.24, d: 0.30, rotY: 0.82, pal: 3 },
    { ang: -1.15, dist: 1.42, w: 0.40, h: 0.26, d: 0.34, rotY: -0.3, pal: 1 },
    { ang: -0.58, dist: 1.36, w: 0.30, h: 0.28, d: 0.30, rotY: 0.48, pal: 2 },
    { ang: -0.04, dist: 1.32, w: 0.36, h: 0.22, d: 0.32, rotY: -0.7, pal: 0 },
    // Two cute stacked smaller gift boxes perched on top of larger boxes!
    { ang: -2.6, dist: 0.85, w: 0.26, h: 0.22, d: 0.24, rotY: 0.72, pal: 1, yOffset: 0.34 },
    { ang: -1.45, dist: 0.92, w: 0.28, h: 0.20, d: 0.24, rotY: -0.18, pal: 0, yOffset: 0.28 },
  ];

  const bowLoopGeo = trackGeo(new THREE.TorusGeometry(0.052, 0.016, 7, 14));
  for (const gs of giftSpecs) {
    const gx = treeCenter.x + Math.cos(gs.ang) * gs.dist;
    const gz = treeCenter.z + Math.sin(gs.ang) * gs.dist;
    // Keep strictly inside the chalet walls (X > -7.15, Z < 6.15)
    if (gx < -7.05 || gz > 6.1) continue;
    const pm = giftMats[gs.pal % giftMats.length]!;
    const gift = new THREE.Group();
    gift.position.set(gx, gs.yOffset ?? 0, gz);
    gift.rotation.y = gs.rotY;

    const boxMesh = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(gs.w, gs.h, gs.d)), pm.box);
    boxMesh.position.y = gs.h * 0.5;
    boxMesh.castShadow = true;
    boxMesh.receiveShadow = true;

    const lidMesh = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(gs.w + 0.022, 0.045, gs.d + 0.022)),
      pm.box,
    );
    lidMesh.position.y = gs.h - 0.018;
    lidMesh.castShadow = true;

    // Crossed silk ribbons wrapping all four sides + top
    const ribW = Math.min(gs.w, gs.d) * 0.16;
    const ribA = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(ribW, gs.h + 0.012, gs.d + 0.028)),
      pm.ribbon,
    );
    ribA.position.y = gs.h * 0.5;
    const ribB = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(gs.w + 0.028, gs.h + 0.012, ribW)),
      pm.ribbon,
    );
    ribB.position.y = gs.h * 0.5;

    // Double silk bow loops right on top of the lid
    for (let b = 0; b < 4; b++) {
      const loop = new THREE.Mesh(bowLoopGeo, pm.ribbon);
      const ba = (b * Math.PI) / 2 + 0.35;
      loop.position.set(Math.cos(ba) * 0.036, gs.h + 0.038, Math.sin(ba) * 0.036);
      loop.rotation.set(0.45, ba, 0.3);
      loop.scale.set(1.0, 0.72, 0.72);
      gift.add(loop);
    }

    gift.add(boxMesh, lidMesh, ribA, ribB);
    giftsGroup.add(gift);
  }

  // =========================================================================
  // 2. DINING TABLE NEW YEAR FEAST: STEAMING STUFFED DUCK, CHAMPAGNE & FRUITS
  // =========================================================================
  const tableCenter = new THREE.Vector3(-5.6, 0.793, 0.4);
  const diningObj = chaletRoot.getObjectByName('DiningTable');
  if (diningObj) {
    diningObj.updateMatrixWorld(true);
    const tb = new THREE.Box3().setFromObject(diningObj);
    tb.getCenter(tableCenter);
    tableCenter.y = 0.794; // Exact tabletop surface below Ceramic_Plate (0.805)
  }

  const feast = new THREE.Group();
  feast.name = 'DiningHolidayFeast';
  feast.position.copy(tableCenter);
  root.add(feast);

  const porcelainMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xfaf6ee, roughness: 0.22, metalness: 0.04 }),
  );
  const goldTrimMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xefc054, roughness: 0.22, metalness: 0.88 }),
  );
  const roastMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xb85e24, roughness: 0.34, metalness: 0.06 }),
  );
  const roastGlazeMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xd4762c, roughness: 0.26, metalness: 0.08 }),
  );
  const herbMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x2c7d36, roughness: 0.72 }),
  );
  const paperCuffMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 }),
  );
  const glassMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xeef8ff,
      roughness: 0.08,
      metalness: 0.1,
      transparent: true,
      opacity: 0.42,
    }),
  );
  const champagneGreenMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0x165e32, roughness: 0.16, metalness: 0.14 }),
  );
  const champagneLabelMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xfff5de, roughness: 0.42 }),
  );
  const champagneRedLabelMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xd9303e, roughness: 0.36 }),
  );
  const orangeJuiceMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xff9d1c,
      emissive: new THREE.Color(0x522800),
      emissiveIntensity: 0.25,
      roughness: 0.18,
    }),
  );
  const berryJuiceMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xb5183e,
      emissive: new THREE.Color(0x3b0412),
      emissiveIntensity: 0.22,
      roughness: 0.16,
    }),
  );

  // --- Centerpiece: Giant Golden-Roasted Stuffed Holiday Duck on Oval Platter ---
  const duckPlatter = new THREE.Group();
  duckPlatter.position.set(0, 0, 0);
  feast.add(duckPlatter);

  const platterBase = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.28, 0.23, 0.026, 24)),
    porcelainMat,
  );
  platterBase.scale.set(0.88, 1.0, 1.38);
  platterBase.position.y = 0.014;
  platterBase.receiveShadow = true;
  const platterRim = new THREE.Mesh(
    trackGeo(new THREE.TorusGeometry(0.275, 0.011, 8, 28)),
    goldTrimMat,
  );
  platterRim.rotation.x = Math.PI / 2;
  platterRim.scale.set(0.88, 1.38, 1.0);
  platterRim.position.y = 0.027;
  duckPlatter.add(platterBase, platterRim);

  // Plump glazed golden-brown stuffed duck torso
  const duckBody = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.165, 20, 16)), roastMat);
  duckBody.scale.set(1.06, 0.78, 1.48);
  duckBody.position.set(0, 0.135, 0.01);
  duckBody.castShadow = true;
  const duckBreast = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.115, 16, 12)), roastGlazeMat);
  duckBreast.scale.set(1.02, 0.72, 1.32);
  duckBreast.position.set(0, 0.19, 0.0);
  duckPlatter.add(duckBody, duckBreast);

  // Two plump roasted drumsticks with crisp white paper frill cuffs (папильотки)
  for (const side of [-1, 1]) {
    const thigh = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.072, 14, 10)), roastGlazeMat);
    thigh.scale.set(0.85, 0.9, 1.35);
    thigh.position.set(side * 0.145, 0.125, -0.08);
    thigh.rotation.set(0.35, side * -0.22, side * 0.25);
    const bone = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.013, 0.018, 0.11, 8)),
      roastMat,
    );
    bone.position.set(side * 0.15, 0.19, -0.175);
    bone.rotation.set(-0.95, 0, side * -0.18);
    const cuff = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.032, 0.018, 0.048, 10)),
      paperCuffMat,
    );
    cuff.position.set(side * 0.155, 0.222, -0.215);
    cuff.rotation.set(-0.95, 0, side * -0.18);
    // Roasted tucked wing
    const wing = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.055, 12, 10)), roastMat);
    wing.scale.set(0.65, 0.75, 1.45);
    wing.position.set(side * 0.155, 0.12, 0.11);
    duckPlatter.add(thigh, bone, cuff, wing);
  }

  // Colorful baked stuffing, orange slices, roasted apples & parsley garnish ringing the platter
  const orangeMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf7861e, roughness: 0.42 }));
  const redAppleMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd62828, roughness: 0.22 }));
  const greenAppleMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x76b932, roughness: 0.26 }));
  const grapeMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x5c2678, roughness: 0.28 }));
  const pearMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd8c33a, roughness: 0.35 }));

  const herbGeo = trackGeo(new THREE.DodecahedronGeometry(0.032, 1));
  const sliceGeo = trackGeo(new THREE.CylinderGeometry(0.036, 0.036, 0.012, 12));
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const gx = Math.cos(a) * 0.205;
    const gz = Math.sin(a) * 0.31;
    const garnish = new THREE.Mesh(herbGeo, herbMat);
    garnish.position.set(gx, 0.045, gz);
    garnish.scale.set(1.1, 0.65, 1.1);
    duckPlatter.add(garnish);
    if (i % 3 === 0) {
      const slice = new THREE.Mesh(sliceGeo, orangeMat);
      slice.position.set(gx * 0.92, 0.068, gz * 0.92);
      slice.rotation.set(0.45, a, 0.2);
      duckPlatter.add(slice);
    } else if (i % 3 === 1) {
      const roastedApple = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.036, 12, 10)), redAppleMat);
      roastedApple.position.set(gx * 0.95, 0.062, gz * 0.95);
      duckPlatter.add(roastedApple);
    }
  }

  // Animated rising aromatic steam wisps curling up from the hot stuffed duck!
  const steamCount = 26;
  roastSteamPos = new Float32Array(steamCount * 3);
  roastSteamPhases = new Float32Array(steamCount);
  for (let i = 0; i < steamCount; i++) {
    roastSteamPhases[i] = i / steamCount;
    roastSteamPos[i * 3] = 0;
    roastSteamPos[i * 3 + 1] = roastSteamPhases[i]! * 0.72;
    roastSteamPos[i * 3 + 2] = 0;
  }
  const roastSteamTex = createSoftRadialTexture(64, [
    [0.0, 'rgba(255, 250, 240, 0.76)'],
    [0.5, 'rgba(255, 245, 232, 0.30)'],
    [1.0, 'rgba(255, 245, 232, 0.0)'],
  ]);
  const roastSteamGeo = trackGeo(new THREE.BufferGeometry());
  roastSteamGeo.setAttribute('position', new THREE.BufferAttribute(roastSteamPos, 3));
  const roastSteamMat = trackMat(
    new THREE.PointsMaterial({
      map: roastSteamTex,
      color: 0xfff8ee,
      size: 0.24,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    }),
  );
  roastSteamPoints = new THREE.Points(roastSteamGeo, roastSteamMat);
  roastSteamPoints.position.set(0, 0.24, 0.0);
  duckPlatter.add(roastSteamPoints);

  // --- Festive Kid's Champagne Bottles ("Детское шампанское") ---
  const addChampagneBottle = (x: number, z: number, festiveRed: boolean) => {
    const b = new THREE.Group();
    b.position.set(x, 0, z);
    const body = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.044, 0.046, 0.22, 14)),
      champagneGreenMat,
    );
    body.position.y = 0.11;
    body.castShadow = true;
    const shoulder = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.019, 0.044, 0.095, 14)),
      champagneGreenMat,
    );
    shoulder.position.y = 0.265;
    const foilNeck = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.0205, 0.022, 0.095, 12)),
      goldTrimMat,
    );
    foilNeck.position.y = 0.315;
    const label = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.0455, 0.0455, 0.095, 14)),
      festiveRed ? champagneRedLabelMat : champagneLabelMat,
    );
    label.position.y = 0.125;
    const goldBand = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.0462, 0.0462, 0.016, 14)),
      goldTrimMat,
    );
    goldBand.position.y = 0.165;
    b.add(body, shoulder, foilNeck, label, goldBand);
    feast.add(b);
  };
  addChampagneBottle(-0.11, -0.58, true);
  addChampagneBottle(0.11, 0.58, false);

  // --- Crystal Fruit Juice Carafes (Orange Juice & Ruby Berry Juice) ---
  const addJuiceCarafe = (x: number, z: number, liquidMat: THREE.Material) => {
    const c = new THREE.Group();
    c.position.set(x, 0, z);
    const glassOuter = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.056, 0.072, 0.24, 14)),
      glassMat,
    );
    glassOuter.position.y = 0.12;
    const liquid = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.052, 0.064, 0.18, 14)),
      liquidMat,
    );
    liquid.position.y = 0.095;
    const handle = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.048, 0.008, 6, 14, Math.PI)), glassMat);
    handle.position.set(0.062, 0.135, 0);
    handle.rotation.z = -Math.PI * 0.5;
    c.add(liquid, glassOuter, handle);
    feast.add(c);
  };
  addJuiceCarafe(0.12, -0.54, orangeJuiceMat);
  addJuiceCarafe(-0.11, 0.60, berryJuiceMat);

  // --- Six Sparkling Juice / Kids'-Champagne Glasses beside every dinner plate ---
  const stemGeo = trackGeo(new THREE.CylinderGeometry(0.005, 0.006, 0.065, 8));
  const footGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.03, 0.008, 12));
  const fluteGeo = trackGeo(new THREE.CylinderGeometry(0.028, 0.018, 0.095, 12));
  const fluteFillGeo = trackGeo(new THREE.CylinderGeometry(0.023, 0.015, 0.065, 12));
  for (const s of [-1, 1]) {
    for (let pi = 0; pi < 3; pi++) {
      const pz = [-0.97, 0, 0.97][pi]!;
      const gl = new THREE.Group();
      gl.position.set(s * 0.19, 0, pz + s * 0.16);
      const foot = new THREE.Mesh(footGeo, glassMat);
      foot.position.y = 0.004;
      const stem = new THREE.Mesh(stemGeo, glassMat);
      stem.position.y = 0.04;
      const flute = new THREE.Mesh(fluteGeo, glassMat);
      flute.position.y = 0.118;
      const fill = new THREE.Mesh(fluteFillGeo, (pi + (s > 0 ? 1 : 0)) % 2 === 0 ? orangeJuiceMat : berryJuiceMat);
      fill.position.y = 0.106;
      gl.add(foot, stem, fill, flute);
      feast.add(gl);
    }
  }

  // --- Abundant Holiday Fruit Bowls & Festive Berry Tart ---
  const addFruitBowl = (x: number, z: number) => {
    const bowl = new THREE.Group();
    bowl.position.set(x, 0, z);
    const dish = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.18, 0.10, 0.075, 18)),
      porcelainMat,
    );
    dish.position.y = 0.038;
    const rim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.178, 0.008, 6, 20)), goldTrimMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.075;
    bowl.add(dish, rim);

    const fruitItems: Array<[number, number, number, number, THREE.Material]> = [
      [-0.06, 0.092, -0.04, 0.046, redAppleMat],
      [0.06, 0.095, -0.03, 0.044, greenAppleMat],
      [0.0, 0.092, 0.065, 0.042, orangeMat],
      [-0.07, 0.095, 0.055, 0.040, orangeMat],
      [0.075, 0.092, 0.05, 0.045, pearMat],
      [0.0, 0.145, 0.0, 0.044, redAppleMat],
    ];
    for (const [fx, fy, fz, fr, fm] of fruitItems) {
      const f = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(fr, 12, 10)), fm);
      f.position.set(fx, fy, fz);
      f.castShadow = true;
      bowl.add(f);
    }
    // Hanging cluster of purple grapes cascading over the bowl edge
    const grapeGeo = trackGeo(new THREE.SphereGeometry(0.017, 8, 8));
    for (let g = 0; g < 9; g++) {
      const gr = new THREE.Mesh(grapeGeo, grapeMat);
      gr.position.set(
        -0.12 - (g % 3) * 0.018,
        0.105 - Math.floor(g / 3) * 0.022,
        -0.02 + (g % 2) * 0.024,
      );
      bowl.add(gr);
    }
    feast.add(bowl);
  };
  addFruitBowl(0.0, -1.04);
  addFruitBowl(0.0, 1.06);

  // Warm flickering holiday taper candles in brass candlesticks flanking the roast duck
  const candleWaxMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xfff5e4, roughness: 0.45 }));
  const candleFlameMat = trackMat(
    new THREE.MeshBasicMaterial({ color: 0xffd978 }),
  );
  for (const [idx, cz] of [-0.42, 0.42].entries()) {
    const holder = new THREE.Group();
    holder.position.set(0, 0, cz);
    const base = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.042, 0.052, 0.02, 12)), goldTrimMat);
    base.position.y = 0.01;
    const stem = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.012, 0.016, 0.11, 10)), goldTrimMat);
    stem.position.y = 0.065;
    const wax = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.016, 0.017, 0.16, 10)), candleWaxMat);
    wax.position.y = 0.195;
    const flame = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.012, 0.042, 8)), candleFlameMat);
    flame.position.y = 0.295;
    holder.add(base, stem, wax, flame);
    feast.add(holder);
    candleFlameMeshes.push({ mesh: flame, phase: idx * 2.1, baseY: 0.295 });
  }

  // =========================================================================
  // 3. SECOND-FLOOR MEZZANINE (Y = 3.55m):
  //    CHESS LOUNGE + PLANTS/POINSETTIAS + GLOWING LED REINDEER + 4 PAINTINGS
  // =========================================================================
  const LOFT_Y = 3.55;
  const loft = new THREE.Group();
  loft.name = 'SecondFloorFestiveLounge';
  loft.position.y = LOFT_Y;
  root.add(loft);

  const walnutMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x4b2c19, roughness: 0.46, metalness: 0.05 }));
  const ivoryWoodMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf4ead6, roughness: 0.32 }));
  const darkPieceMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x261812, roughness: 0.28, metalness: 0.12 }));
  const creamFabricMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xded3c3, roughness: 0.88 }));
  const crimsonVelvetMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x9e1f2d, roughness: 0.78 }));
  const rugMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x6f2830, roughness: 0.94 }));
  const rugBorderMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xd9b882, roughness: 0.92 }));

  // --- 3A. Chess Lounge (X = 1.35, Z = -4.55) ---
  const chessX = 1.35;
  const chessZ = -4.55;
  const chessGroup = new THREE.Group();
  chessGroup.position.set(chessX, 0, chessZ);
  loft.add(chessGroup);

  // Cozy circular woven wool rug under the chess lounge
  const rugOuter = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.62, 1.62, 0.016, 36)), rugBorderMat);
  rugOuter.position.y = 0.008;
  rugOuter.receiveShadow = true;
  const rugInner = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(1.44, 1.44, 0.018, 36)), rugMat);
  rugInner.position.y = 0.009;
  rugInner.receiveShadow = true;
  chessGroup.add(rugOuter, rugInner);

  // Sculpted walnut chess table with inlaid 8×8 chessboard & 3D chess pieces
  const tablePedestal = new THREE.Mesh(
    trackGeo(new THREE.CylinderGeometry(0.11, 0.16, 0.68, 16)),
    walnutMat,
  );
  tablePedestal.position.y = 0.36;
  tablePedestal.castShadow = true;
  const tableBase = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.36, 0.40, 0.055, 20)), walnutMat);
  tableBase.position.y = 0.03;
  const tableTop = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.86, 0.065, 0.86)), walnutMat);
  tableTop.position.y = 0.725;
  tableTop.castShadow = true;
  tableTop.receiveShadow = true;
  chessGroup.add(tableBase, tablePedestal, tableTop);

  // Crisp 8x8 canvas chessboard inlaid seamlessly into the walnut tabletop
  const boardCanvas = document.createElement('canvas');
  boardCanvas.width = 256;
  boardCanvas.height = 256;
  const bCtx = boardCanvas.getContext('2d');
  if (bCtx) {
    const sq = 32;
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        bCtx.fillStyle = (r + c) % 2 === 0 ? '#f3e5c8' : '#4a2b18';
        bCtx.fillRect(c * sq, r * sq, sq, sq);
      }
    }
    bCtx.strokeStyle = '#c89c56';
    bCtx.lineWidth = 4;
    bCtx.strokeRect(2, 2, 252, 252);
  }
  const boardTex = new THREE.CanvasTexture(boardCanvas);
  boardTex.colorSpace = THREE.SRGBColorSpace;
  disposableTextures.push(boardTex);
  const boardPlane = new THREE.Mesh(
    trackGeo(new THREE.PlaneGeometry(0.68, 0.68)),
    trackMat(new THREE.MeshStandardMaterial({ map: boardTex, roughness: 0.35 })),
  );
  boardPlane.rotation.x = -Math.PI / 2;
  boardPlane.position.y = 0.761;
  chessGroup.add(boardPlane);

  // Sculpted 3D chess pieces arranged in an active mid-game position!
  const pieceBaseGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.027, 0.018, 10));
  const pawnBodyGeo = trackGeo(new THREE.CylinderGeometry(0.011, 0.019, 0.044, 10));
  const pawnHeadGeo = trackGeo(new THREE.SphereGeometry(0.015, 10, 8));
  const royalBodyGeo = trackGeo(new THREE.CylinderGeometry(0.014, 0.022, 0.075, 10));
  const royalCrownGeo = trackGeo(new THREE.SphereGeometry(0.019, 10, 8));
  const sqSize = 0.68 / 8;

  const addChessPiece = (col: number, row: number, isWhite: boolean, tall: boolean) => {
    const pm = isWhite ? ivoryWoodMat : darkPieceMat;
    const p = new THREE.Group();
    const px = -0.34 + (col + 0.5) * sqSize;
    const pz = -0.34 + (row + 0.5) * sqSize;
    p.position.set(px, 0.761, pz);
    const base = new THREE.Mesh(pieceBaseGeo, pm);
    base.position.y = 0.009;
    const body = new THREE.Mesh(tall ? royalBodyGeo : pawnBodyGeo, pm);
    body.position.y = tall ? 0.052 : 0.036;
    const head = new THREE.Mesh(tall ? royalCrownGeo : pawnHeadGeo, pm);
    head.position.y = tall ? 0.098 : 0.064;
    p.add(base, body, head);
    chessGroup.add(p);
  };

  // White pieces (left player) & dark pieces (right player) in a classic lively opening!
  const chessLayout: Array<[number, number, boolean, boolean]> = [
    [0, 0, true, true], [0, 2, true, true], [0, 4, true, true], [0, 6, true, true], [0, 7, true, true],
    [1, 0, true, false], [1, 1, true, false], [1, 2, true, false], [1, 5, true, false], [1, 6, true, false],
    [2, 2, true, true], [3, 3, true, false], [3, 4, true, false], [2, 5, true, true],
    [7, 0, false, true], [7, 3, false, true], [7, 4, false, true], [7, 6, false, true], [7, 7, false, true],
    [6, 0, false, false], [6, 1, false, false], [6, 5, false, false], [6, 6, false, false], [6, 7, false, false],
    [5, 2, false, true], [4, 3, false, false], [4, 4, false, false], [5, 5, false, true],
  ];
  for (const [c, r, w, t] of chessLayout) addChessPiece(c, r, w, t);

  // Two plush upholstered Alpine club armchairs facing each other across the chessboard
  const buildClubArmchair = (lx: number, lz: number, rotY: number) => {
    const ch = new THREE.Group();
    ch.position.set(lx, 0, lz);
    ch.rotation.y = rotY;
    for (const sx of [-0.30, 0.30]) {
      for (const sz of [-0.28, 0.28]) {
        const leg = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.025, 0.02, 0.16, 8)), walnutMat);
        leg.position.set(sx, 0.08, sz);
        ch.add(leg);
      }
    }
    const seat = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.76, 0.24, 0.72)), creamFabricMat);
    seat.position.set(0, 0.28, 0);
    seat.castShadow = true;
    seat.receiveShadow = true;
    const back = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.76, 0.56, 0.18)), creamFabricMat);
    back.position.set(0, 0.64, -0.28);
    back.rotation.x = -0.1;
    back.castShadow = true;
    for (const side of [-1, 1]) {
      const arm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.14, 0.32, 0.68)), creamFabricMat);
      arm.position.set(side * 0.33, 0.44, -0.02);
      arm.castShadow = true;
      ch.add(arm);
    }
    const pillow = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.36, 0.30, 0.12)), crimsonVelvetMat);
    pillow.position.set(0.04, 0.54, -0.14);
    pillow.rotation.set(-0.22, 0.12, 0.06);
    ch.add(seat, back, pillow);
    chessGroup.add(ch);
  };
  buildClubArmchair(-1.05, 0, Math.PI * 0.5);
  buildClubArmchair(1.05, 0, -Math.PI * 0.5);

  // Register walkable loft collider around the chess table + chairs so Rudolf walks cleanly around them
  loftBoxColliders.push({
    minX: chessX - 1.45,
    maxX: chessX + 1.45,
    minZ: chessZ - 0.55,
    maxZ: chessZ + 0.55,
  });

  // --- 3B. Luxury Glowing Golden LED Wireframe / Acrylic Christmas Reindeer Sculptures ---
  const wireGoldMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xffdf96,
      emissive: new THREE.Color(0xffbe52),
      emissiveIntensity: 1.55,
      roughness: 0.2,
      metalness: 0.85,
    }),
  );
  const acrylicGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfff4d6,
      emissive: new THREE.Color(0xffc864),
      emissiveIntensity: 1.15,
      roughness: 0.14,
      metalness: 0.08,
      transparent: true,
      opacity: 0.55,
    }),
  );
  const furMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf7f2ea, roughness: 0.96 }));
  const pineTwigMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1b5230, roughness: 0.82 }));
  const ledBulbGeo = trackGeo(new THREE.SphereGeometry(0.017, 6, 6));

  const buildGlowingLEDReindeer = (
    px: number,
    pz: number,
    rotY: number,
    scale: number,
    withBaseDisplay: boolean,
  ) => {
    const deer = new THREE.Group();
    deer.position.set(px, 0, pz);
    deer.rotation.y = rotY;
    loft.add(deer);

    if (withBaseDisplay) {
      // Plush sheepskin fur pad + pine boughs grounding the sculpture in alpine chalet luxury
      const sheepskin = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.74 * scale, 0.78 * scale, 0.025, 22)),
        furMat,
      );
      sheepskin.position.y = 0.012;
      deer.add(sheepskin);
      for (let t = 0; t < 8; t++) {
        const ta = (t / 8) * Math.PI * 2;
        const twig = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.07 * scale, 0.34 * scale, 6)), pineTwigMat);
        twig.position.set(Math.cos(ta) * 0.58 * scale, 0.035, Math.sin(ta) * 0.58 * scale);
        twig.rotation.set(Math.PI * 0.46, 0, ta + Math.PI * 0.5);
        deer.add(twig);
      }
    }

    const bodyGrp = new THREE.Group();
    bodyGrp.scale.setScalar(scale);
    deer.add(bodyGrp);

    const bulbMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfff8e2,
        emissive: new THREE.Color(0xffcf6e),
        emissiveIntensity: 3.4,
        roughness: 0.15,
      }),
    );
    ledDeerBulbMats.push(bulbMat);

    // Translucent frosted crystalline acrylic torso + golden wireframe ribs
    const torsoCore = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.24, 16, 12)), acrylicGlowMat);
    torsoCore.scale.set(0.82, 0.92, 1.85);
    torsoCore.position.set(0, 0.78, 0);
    bodyGrp.add(torsoCore);

    // Golden structural rib hoops wrapping torso like luxury LED holiday sculptures
    for (let r = -2; r <= 2; r++) {
      const rz = r * 0.145;
      const rad = 0.215 * Math.sqrt(Math.max(0.2, 1 - (r * 0.34) ** 2));
      const rib = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(rad, 0.009, 6, 18)), wireGoldMat);
      rib.position.set(0, 0.78, rz);
      rib.scale.set(0.86, 0.95, 1.0);
      bodyGrp.add(rib);
    }

    // Four slender sculpted golden legs
    const legGeo = trackGeo(new THREE.CylinderGeometry(0.022, 0.016, 0.68, 8));
    for (const [lx, lz, tilt] of [
      [-0.12, 0.26, 0.07],
      [0.12, 0.26, -0.05],
      [-0.12, -0.28, -0.09],
      [0.12, -0.28, 0.08],
    ]) {
      const leg = new THREE.Mesh(legGeo, wireGoldMat);
      leg.position.set(lx, 0.34, lz);
      leg.rotation.x = tilt;
      bodyGrp.add(leg);
    }

    // Graceful proud arched neck & sculpted head
    const neck = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.068, 0.115, 0.44, 10)), acrylicGlowMat);
    neck.position.set(0, 1.04, 0.34);
    neck.rotation.x = 0.36;
    const neckWire = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.092, 0.008, 6, 16)), wireGoldMat);
    neckWire.position.set(0, 1.02, 0.34);
    neckWire.rotation.x = Math.PI * 0.4;
    const head = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.11, 14, 10)), acrylicGlowMat);
    head.scale.set(0.82, 0.82, 1.42);
    head.position.set(0, 1.26, 0.47);
    const tail = new THREE.Mesh(trackGeo(new THREE.ConeGeometry(0.045, 0.14, 7)), acrylicGlowMat);
    tail.position.set(0, 0.86, -0.45);
    tail.rotation.x = -0.85;
    bodyGrp.add(neck, neckWire, head, tail);

    // Tall sweeping glowing branched golden antlers!
    for (const side of [-1, 1]) {
      const mainBeam = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.011, 0.017, 0.44, 8)), wireGoldMat);
      mainBeam.position.set(side * 0.11, 1.48, 0.41);
      mainBeam.rotation.set(-0.22, 0, side * -0.46);
      const tineA = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.008, 0.012, 0.22, 6)), wireGoldMat);
      tineA.position.set(side * 0.19, 1.56, 0.45);
      tineA.rotation.set(0.32, 0, side * -0.18);
      const tineB = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.007, 0.011, 0.19, 6)), wireGoldMat);
      tineB.position.set(side * 0.24, 1.66, 0.38);
      tineB.rotation.set(-0.18, 0, side * -0.68);
      bodyGrp.add(mainBeam, tineA, tineB);
    }

    // 32 twinkling warm-white fairy LED micro-lights tracing torso, neck & antlers
    const ledCoords: Array<[number, number, number]> = [
      [0, 0.99, 0.22], [0, 0.99, 0.0], [0, 0.98, -0.22],
      [0.19, 0.82, 0.16], [-0.19, 0.82, 0.16], [0.20, 0.78, -0.05], [-0.20, 0.78, -0.05],
      [0.17, 0.76, -0.25], [-0.17, 0.76, -0.25], [0.14, 0.62, 0.14], [-0.14, 0.62, 0.14],
      [0.14, 0.62, -0.16], [-0.14, 0.62, -0.16],
      [0.07, 1.06, 0.36], [-0.07, 1.06, 0.36], [0.06, 1.18, 0.42], [-0.06, 1.18, 0.42],
      [0, 1.28, 0.60], [0.13, 1.48, 0.42], [-0.13, 1.48, 0.42],
      [0.21, 1.63, 0.46], [-0.21, 1.63, 0.46], [0.28, 1.71, 0.37], [-0.28, 1.71, 0.37],
      [0.12, 0.42, 0.26], [-0.12, 0.42, 0.26], [0.12, 0.42, -0.28], [-0.12, 0.42, -0.28],
    ];
    for (const [bx, by, bz] of ledCoords) {
      const bulb = new THREE.Mesh(ledBulbGeo, bulbMat);
      bulb.position.set(bx, by, bz);
      bodyGrp.add(bulb);
    }

    // Warm champagne-gold PointLight on desktop; lightweight additive glow halo on mobile to keep GPU cool
    if (withBaseDisplay) {
      const isCoarse =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(pointer: coarse)').matches;
      if (!isCoarse) {
        const glowLight = new THREE.PointLight(0xffcf7a, 3.6, 5.5, 1.65);
        glowLight.position.set(0, 1.1 * scale, 0.25 * scale);
        deer.add(glowLight);
      } else {
        const haloTex = createSoftRadialTexture(96, [
          [0, 'rgba(255, 224, 150, 0.55)'],
          [0.45, 'rgba(255, 196, 98, 0.20)'],
          [1, 'rgba(255, 180, 70, 0)'],
        ]);
        disposableTextures.push(haloTex);
        const haloMat = trackMat(
          new THREE.SpriteMaterial({
            map: haloTex,
            transparent: true,
            depthWrite: false,
            fog: false,
            blending: THREE.AdditiveBlending,
          }),
        );
        const halo = new THREE.Sprite(haloMat);
        halo.position.set(0, 0.95 * scale, 0.1 * scale);
        halo.scale.set(2.1 * scale, 2.1 * scale, 1);
        deer.add(halo);
      }
    }
  };

  // Grand mother-and-fawn glowing LED reindeer pair along the open balcony edge:
  // collider extends past the balcony rail (maxZ: -1.8) so Rudolf slides cleanly into the corridor and never wedges!
  buildGlowingLEDReindeer(-2.55, -3.32, 0.62, 1.0, true);
  buildGlowingLEDReindeer(-1.68, -3.22, -0.45, 0.64, false);
  loftBoxColliders.push({ minX: -3.1, maxX: -1.35, minZ: -3.72, maxZ: -1.8 });

  // Second graceful glowing LED reindeer near the top of the stairs:
  // collider extends into the north wall (minZ: -6.6) so Rudolf can never get pinched behind it!
  buildGlowingLEDReindeer(4.2, -5.5, -0.78, 0.88, true);
  loftBoxColliders.push({ minX: 3.78, maxX: 4.66, minZ: -6.6, maxZ: -5.05 });

  // --- 3C. Lush Potted Indoor Plants & Festive Red Poinsettias (Растения и цветы) ---
  const potTerracottaMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xb66242, roughness: 0.72 }));
  const potCreamMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xebe3d5, roughness: 0.56 }));
  const soilMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x35251a, roughness: 0.95 }));
  const leafGlossMat = trackMat(new THREE.MeshStandardMaterial({ color: 0x1f6b36, roughness: 0.36, side: THREE.DoubleSide }));
  const poinsettiaRedMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xd91e36, roughness: 0.42, side: THREE.DoubleSide }),
  );
  const poinsettiaCenterMat = trackMat(new THREE.MeshStandardMaterial({ color: 0xf7c948, roughness: 0.35 }));

  const buildTallIndoorPlant = (px: number, pz: number, scale = 1.0) => {
    const p = new THREE.Group();
    p.position.set(px, 0, pz);
    p.scale.setScalar(scale);
    loft.add(p);

    const pot = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.24, 0.18, 0.44, 16)), potCreamMat);
    pot.position.y = 0.22;
    pot.castShadow = true;
    const potRim = new THREE.Mesh(trackGeo(new THREE.TorusGeometry(0.24, 0.022, 8, 18)), potCreamMat);
    potRim.rotation.x = Math.PI / 2;
    potRim.position.y = 0.44;
    const soil = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.22, 0.22, 0.03, 14)), soilMat);
    soil.position.y = 0.41;
    p.add(pot, potRim, soil);

    // 3 gracefully curving woody stems topped with wide glossy botanical leaves
    const leafGeo = trackGeo(new THREE.SphereGeometry(0.16, 10, 8));
    for (let s = 0; s < 3; s++) {
      const ang = s * 2.15 + 0.4;
      const h = 0.85 + s * 0.22;
      const stem = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.016, 0.026, h, 8)), walnutMat);
      stem.position.set(Math.cos(ang) * 0.07, 0.4 + h * 0.48, Math.sin(ang) * 0.07);
      stem.rotation.set(Math.sin(ang) * 0.14, 0, -Math.cos(ang) * 0.14);
      p.add(stem);

      for (let l = 0; l < 5; l++) {
        const la = ang + l * 1.25;
        const lh = 0.62 + (l / 5) * (h - 0.12);
        const leaf = new THREE.Mesh(leafGeo, leafGlossMat);
        leaf.scale.set(1.15, 0.14, 1.55);
        leaf.position.set(Math.cos(la) * 0.22, lh, Math.sin(la) * 0.22);
        leaf.rotation.set(0.38, -la, 0.15);
        leaf.castShadow = true;
        p.add(leaf);
      }
    }
    loftBoxColliders.push({
      minX: px < -6.0 ? -7.5 : px - 0.34 * scale,
      maxX: px + 0.34 * scale,
      minZ: pz < -5.2 ? -6.6 : pz - 0.34 * scale,
      maxZ: pz + 0.34 * scale,
    });
  };

  const buildPoinsettiaPlanter = (px: number, pz: number, scale = 1.0) => {
    const p = new THREE.Group();
    p.position.set(px, 0, pz);
    p.scale.setScalar(scale);
    loft.add(p);

    const pot = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.22, 0.16, 0.34, 16)), potTerracottaMat);
    pot.position.y = 0.17;
    pot.castShadow = true;
    const soil = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.20, 0.20, 0.025, 12)), soilMat);
    soil.position.y = 0.325;
    p.add(pot, soil);

    const petalGeo = trackGeo(new THREE.ConeGeometry(0.082, 0.22, 6));
    petalGeo.rotateX(Math.PI * 0.5);
    // Lush dark green lower leaves
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const gl = new THREE.Mesh(petalGeo, leafGlossMat);
      gl.scale.set(1.0, 0.18, 1.15);
      gl.position.set(Math.cos(a) * 0.17, 0.42, Math.sin(a) * 0.17);
      gl.rotation.set(0.22, -a + Math.PI * 0.5, 0);
      p.add(gl);
    }
    // 3 blooming bright crimson Christmas Poinsettia star flowers with golden center buds!
    for (const [bx, by, bz, bs] of [
      [0, 0.56, 0, 1.05],
      [-0.13, 0.49, 0.11, 0.82],
      [0.14, 0.50, -0.09, 0.84],
    ]) {
      const bloom = new THREE.Group();
      bloom.position.set(bx, by, bz);
      bloom.scale.setScalar(bs);
      for (let k = 0; k < 6; k++) {
        const ka = (k / 6) * Math.PI * 2 + bx * 3;
        const bract = new THREE.Mesh(petalGeo, poinsettiaRedMat);
        bract.scale.set(0.85, 0.14, 1.05);
        bract.position.set(Math.cos(ka) * 0.09, 0, Math.sin(ka) * 0.09);
        bract.rotation.set(0.18, -ka + Math.PI * 0.5, 0);
        bloom.add(bract);
      }
      const centerBud = new THREE.Mesh(trackGeo(new THREE.SphereGeometry(0.028, 8, 8)), poinsettiaCenterMat);
      bloom.add(centerBud);
      p.add(bloom);
    }
    loftBoxColliders.push({
      minX: px < -6.0 ? -7.5 : px - 0.32 * scale,
      maxX: px > -5.1 && px < -4.3 && pz > -2.5 ? -3.8 : px + 0.32 * scale,
      minZ: pz < -5.2 ? -6.6 : pz - 0.32 * scale,
      maxZ: px > -4.4 && pz > -3.5 ? -1.8 : pz + 0.32 * scale,
    });
  };

  buildTallIndoorPlant(-6.55, -5.55, 1.15);
  buildTallIndoorPlant(-0.15, -5.65, 1.0);
  buildPoinsettiaPlanter(3.85, -3.15, 1.08);
  buildPoinsettiaPlanter(-6.5, -2.55, 1.02);
  buildPoinsettiaPlanter(-4.7, 2.75, 0.95);

  // --- 3D. Rudolf World-Travel Art Gallery (4 Gilded-Frame Oil Paintings + Brass Gallery Lamps!) ---
  const frameGoldMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xd4a44a, roughness: 0.34, metalness: 0.72 }),
  );
  const frameInnerMat = trackMat(
    new THREE.MeshStandardMaterial({ color: 0xf7efe0, roughness: 0.84 }),
  );
  const lampGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: 0xfff3cc,
      emissive: new THREE.Color(0xffc966),
      emissiveIntensity: 3.0,
      roughness: 0.2,
    }),
  );

  const paintings: Array<{
    url: string;
    x: number;
    y: number;
    z: number;
    rotY: number;
    width: number;
    height: number;
  }> = [
    // North wooden gallery wall (Z = -6.34, facing +Z so Rudolf walks straight up to admire them!)
    { url: './assets/textures/painting_paris.jpg', x: -4.45, y: 1.54, z: -6.32, rotY: 0, width: 1.48, height: 1.11 },
    { url: './assets/textures/painting_japan.jpg', x: -1.45, y: 1.54, z: -6.32, rotY: 0, width: 1.48, height: 1.11 },
    { url: './assets/textures/painting_beach.jpg', x: 1.85, y: 1.54, z: -6.32, rotY: 0, width: 1.48, height: 1.11 },
    // West wooden gallery wall (X = -7.30, facing +X along the reading wing!)
    { url: './assets/textures/painting_venice.jpg', x: -7.28, y: 1.54, z: -0.75, rotY: Math.PI * 0.5, width: 1.52, height: 1.14 },
  ];

  for (const pt of paintings) {
    const frameGrp = new THREE.Group();
    frameGrp.position.set(pt.x, pt.y, pt.z);
    frameGrp.rotation.y = pt.rotY;
    loft.add(frameGrp);

    const tex = texLoader.load(pt.url);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    disposableTextures.push(tex);

    const artMat = trackMat(
      new THREE.MeshStandardMaterial({
        map: tex,
        emissiveMap: tex,
        emissive: new THREE.Color(0xffffff),
        emissiveIntensity: 0.28, // Gentle gallery picture-lamp illumination so every brushstroke pops!
        roughness: 0.42,
        metalness: 0.02,
      }),
    );

    const frameT = 0.075;
    const frameD = 0.055;
    const outerW = pt.width + frameT * 2 + 0.08;
    const outerH = pt.height + frameT * 2 + 0.08;

    // Backing + cream gallery mat
    const backing = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(outerW - 0.04, outerH - 0.04, 0.025)),
      frameInnerMat,
    );
    backing.position.z = 0.014;
    frameGrp.add(backing);

    // Ornate gilded 4-bar museum frame
    const topBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(outerW, frameT, frameD)), frameGoldMat);
    topBar.position.set(0, outerH * 0.5 - frameT * 0.5, 0.028);
    const botBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(outerW, frameT, frameD)), frameGoldMat);
    botBar.position.set(0, -outerH * 0.5 + frameT * 0.5, 0.028);
    const leftBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(frameT, outerH, frameD)), frameGoldMat);
    leftBar.position.set(-outerW * 0.5 + frameT * 0.5, 0, 0.028);
    const rightBar = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(frameT, outerH, frameD)), frameGoldMat);
    rightBar.position.set(outerW * 0.5 - frameT * 0.5, 0, 0.028);
    frameGrp.add(topBar, botBar, leftBar, rightBar);

    // Canvas oil painting plane
    const canvasMesh = new THREE.Mesh(trackGeo(new THREE.PlaneGeometry(pt.width, pt.height)), artMat);
    canvasMesh.position.z = 0.032;
    frameGrp.add(canvasMesh);

    // Warm brass overhead museum picture-lamp mounted right above the gilded frame
    const arm = new THREE.Mesh(trackGeo(new THREE.BoxGeometry(0.035, 0.035, 0.22)), frameGoldMat);
    arm.position.set(0, outerH * 0.5 + 0.09, 0.10);
    const shade = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.026, 0.026, 0.52, 10)), frameGoldMat);
    shade.rotation.z = Math.PI * 0.5;
    shade.position.set(0, outerH * 0.5 + 0.09, 0.20);
    const bulbBar = new THREE.Mesh(trackGeo(new THREE.CylinderGeometry(0.015, 0.015, 0.44, 8)), lampGlowMat);
    bulbBar.rotation.z = Math.PI * 0.5;
    bulbBar.position.set(0, outerH * 0.5 + 0.072, 0.20);
    frameGrp.add(arm, shade, bulbBar);
  }

  // =========================================================================
  // 4. BATCH STATIC DECOR MESHES (~670 meshes -> ~20 draw calls)
  // =========================================================================
  {
    root.updateMatrixWorld(true);

    const skipMeshes = new Set<THREE.Mesh>();
    for (const cf of candleFlameMeshes) skipMeshes.add(cf.mesh);
    redStarGroup.traverse((o) => {
      if (o instanceof THREE.Mesh) skipMeshes.add(o);
    });

    type BucketKey = 'matte' | 'glossy' | 'metallic' | 'foliage_ds';
    interface BatchEntry {
      geos: THREE.BufferGeometry[];
      castShadow: boolean;
      receiveShadow: boolean;
    }
    const exactBatches = new Map<THREE.MeshStandardMaterial, BatchEntry>();
    const bucketBatches = new Map<BucketKey, BatchEntry>();
    const toRemove: THREE.Mesh[] = [];
    const ledBulbSet = new Set<THREE.MeshStandardMaterial>(ledDeerBulbMats);

    const bakeGeometry = (mesh: THREE.Mesh, withVertexColor: boolean): THREE.BufferGeometry => {
      const mat = mesh.material as THREE.MeshStandardMaterial;
      const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
      g.applyMatrix4(mesh.matrixWorld);
      if (!g.attributes.normal) g.computeVertexNormals();
      for (const key of Object.keys(g.attributes)) {
        if (key !== 'position' && key !== 'normal') {
          g.deleteAttribute(key);
        }
      }
      if (withVertexColor) {
        const count = g.attributes.position.count;
        const colors = new Float32Array(count * 3);
        const r = mat.color.r;
        const gr = mat.color.g;
        const b = mat.color.b;
        for (let i = 0; i < count; i++) {
          const i3 = i * 3;
          colors[i3] = r;
          colors[i3 + 1] = gr;
          colors[i3 + 2] = b;
        }
        g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      }
      return g;
    };

    root.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (skipMeshes.has(obj)) return;
      if (Array.isArray(obj.material)) return;
      if (!(obj.material instanceof THREE.MeshStandardMaterial)) return;
      const mat = obj.material;
      if (mat.map !== null) return;

      const isEmissive =
        mat.emissiveIntensity > 0 && mat.emissive.r + mat.emissive.g + mat.emissive.b > 0.01;
      const useExact = mat.transparent || isEmissive || ledBulbSet.has(mat);

      if (useExact) {
        let entry = exactBatches.get(mat);
        if (!entry) {
          entry = { geos: [], castShadow: false, receiveShadow: false };
          exactBatches.set(mat, entry);
        }
        entry.geos.push(bakeGeometry(obj, false));
        if (obj.castShadow) entry.castShadow = true;
        if (obj.receiveShadow) entry.receiveShadow = true;
      } else {
        const key: BucketKey =
          mat.side === THREE.DoubleSide
            ? 'foliage_ds'
            : mat.metalness >= 0.35
              ? 'metallic'
              : mat.roughness < 0.42
                ? 'glossy'
                : 'matte';
        let entry = bucketBatches.get(key);
        if (!entry) {
          entry = { geos: [], castShadow: false, receiveShadow: false };
          bucketBatches.set(key, entry);
        }
        entry.geos.push(bakeGeometry(obj, true));
        if (obj.castShadow) entry.castShadow = true;
        if (obj.receiveShadow) entry.receiveShadow = true;
      }
      toRemove.push(obj);
    });

    for (const m of toRemove) {
      m.parent?.remove(m);
    }

    const bucketMatFor = (key: BucketKey): THREE.MeshStandardMaterial => {
      switch (key) {
        case 'foliage_ds':
          return trackMat(
            new THREE.MeshStandardMaterial({
              roughness: 0.4,
              metalness: 0.0,
              side: THREE.DoubleSide,
              vertexColors: true,
            }),
          );
        case 'metallic':
          return trackMat(
            new THREE.MeshStandardMaterial({
              roughness: 0.26,
              metalness: 0.68,
              vertexColors: true,
            }),
          );
        case 'glossy':
          return trackMat(
            new THREE.MeshStandardMaterial({
              roughness: 0.24,
              metalness: 0.08,
              vertexColors: true,
            }),
          );
        case 'matte':
          return trackMat(
            new THREE.MeshStandardMaterial({
              roughness: 0.72,
              metalness: 0.04,
              vertexColors: true,
            }),
          );
      }
    };

    let exactIdx = 0;
    for (const [mat, entry] of exactBatches) {
      const merged = mergeGeometries(entry.geos, false);
      for (const g of entry.geos) g.dispose();
      if (!merged) continue;
      trackGeo(merged);
      const batchMesh = new THREE.Mesh(merged, mat);
      batchMesh.name = `DecorBatch_exact_${exactIdx++}`;
      batchMesh.castShadow = entry.castShadow;
      batchMesh.receiveShadow = entry.receiveShadow;
      root.add(batchMesh);
    }

    for (const [key, entry] of bucketBatches) {
      const merged = mergeGeometries(entry.geos, false);
      for (const g of entry.geos) g.dispose();
      if (!merged) continue;
      trackGeo(merged);
      const batchMesh = new THREE.Mesh(merged, bucketMatFor(key));
      batchMesh.name = `DecorBatch_${key}`;
      batchMesh.castShadow = entry.castShadow;
      batchMesh.receiveShadow = entry.receiveShadow;
      root.add(batchMesh);
    }

    const usedGeos = new Set<THREE.BufferGeometry>();
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
        usedGeos.add(obj.geometry);
      }
    });
    const liveGeos: THREE.BufferGeometry[] = [];
    for (const g of disposableGeos) {
      if (usedGeos.has(g)) {
        liveGeos.push(g);
      } else {
        g.dispose();
      }
    }
    disposableGeos.length = 0;
    disposableGeos.push(...liveGeos);
  }

  return {
    group: root,
    update(dt: number, elapsedTime: number): void {
      const safeDt = Math.min(dt, 0.05);

      // Gentle ruby glow pulse on the glowing red Christmas tree star
      if (redStarMat && redStarLight) {
        const pulse = 0.88 + 0.16 * Math.sin(elapsedTime * 2.8);
        redStarMat.emissiveIntensity = 2.6 * pulse;
        redStarLight.intensity = 1.6 * pulse;
      }

      // Rise aromatic steam wisps continuously from the hot stuffed holiday duck
      if (roastSteamPoints && roastSteamPos && roastSteamPhases) {
        const count = roastSteamPhases.length;
        for (let i = 0; i < count; i++) {
          roastSteamPhases[i] = (roastSteamPhases[i]! + safeDt * (0.24 + (i % 4) * 0.045)) % 1.0;
          const p = roastSteamPhases[i]!;
          const i3 = i * 3;
          const sway = 0.03 + p * 0.11;
          roastSteamPos[i3] = Math.sin(elapsedTime * 1.6 + i * 1.4 + p * 3.8) * sway;
          roastSteamPos[i3 + 1] = p * 0.78;
          roastSteamPos[i3 + 2] = Math.cos(elapsedTime * 1.3 + i * 1.9 + p * 3.2) * sway;
        }
        (roastSteamPoints.geometry.getAttribute('position') as THREE.BufferAttribute).needsUpdate = true;
      }

      // Soft warm twinkle on the 2nd-floor LED Christmas reindeer sculptures
      for (let i = 0; i < ledDeerBulbMats.length; i++) {
        ledDeerBulbMats[i]!.emissiveIntensity = 2.9 + Math.sin(elapsedTime * 2.4 + i * 1.7) * 0.55;
      }

      // Flicker holiday dinner table taper candle flames
      for (let i = 0; i < candleFlameMeshes.length; i++) {
        const cf = candleFlameMeshes[i]!;
        const f = 0.9 + Math.sin(elapsedTime * 14.0 + cf.phase) * 0.14;
        cf.mesh.scale.set(0.95, f, 0.95);
        cf.mesh.position.y = cf.baseY + (f - 1.0) * 0.015;
      }
    },
    dispose(): void {
      for (const g of disposableGeos) g.dispose();
      for (const m of disposableMats) m.dispose();
      for (const t of disposableTextures) t.dispose();
      disposableGeos.length = 0;
      disposableMats.length = 0;
      disposableTextures.length = 0;
      root.clear();
    },
  };
}
