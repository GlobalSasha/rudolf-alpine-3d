import * as THREE from 'three';

const colors = [0xe62434, 0x14b69d, 0x428cff, 0xffae22, 0xae54de];
const gold = 0xffcf54;

export class DeliveryPlaza extends THREE.Group {
  private readonly ribbons: THREE.Group[] = [];
  private readonly parcels: { box: THREE.Object3D; target: THREE.Vector3; landed: boolean }[] = [];
  private readonly wraps: THREE.InstancedMesh;
  private readonly bows: THREE.InstancedMesh;
  private readonly parcelParts: THREE.Matrix4[] = [];
  private readonly partMatrix = new THREE.Matrix4();
  private readonly confetti = new THREE.InstancedMesh(
    new THREE.PlaneGeometry(0.13, 0.23), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), 96);
  private readonly flake = new THREE.Object3D();
  private readonly launch = new THREE.Vector3();
  private parcelCount = 0;
  private ribbonTorn = false;
  private ribbonTearAge = 0;
  private onLanding?: () => void;

  constructor(halfSpan: number, x: number, y: number, dropY: number) {
    super();
    this.name = 'DeliveryPlaza';
    this.launch.set(-1.05, dropY + 1.45, 10.5);
    const cube = new THREE.BoxGeometry();
    const sphere = new THREE.SphereGeometry(1, 10, 8);
    const mats = new Map<number, THREE.MeshStandardMaterial>();
    const part = (parent: THREE.Object3D, color: number, px: number, py: number, pz: number,
      w: number, h: number, d: number, geo: THREE.BufferGeometry = cube) => {
      if (!mats.has(color)) mats.set(color, new THREE.MeshStandardMaterial({
        color, roughness: 0.44, metalness: color === gold ? 0.42 : 0,
        emissive: color === 0xffed90 ? 0xffba39 : 0, emissiveIntensity: 1.7,
      }));
      const mesh = new THREE.Mesh(geo, mats.get(color));
      mesh.position.set(px, py, pz);
      mesh.scale.set(w, h, d);
      parent.add(mesh);
      return mesh;
    };
    for (const sign of [-1, 1]) {
      const hinge = new THREE.Group();
      hinge.position.set(-sign * halfSpan, 1.05, 0);
      this.add(hinge);
      this.ribbons.push(hinge);
      part(hinge, colors[0], sign * halfSpan / 2, 0, 0, halfSpan, 0.34, 0.03);
      for (const edge of [-1, 1]) part(hinge, gold, sign * halfSpan / 2, edge * 0.14, 0, halfSpan, 0.035, 0.04);
    }
    this.confetti.visible = false;
    this.confetti.frustumCulled = false;
    for (let i = 0; i < this.confetti.count; i++) this.confetti.setColorAt(i, new THREE.Color(colors[i % 5]));
    this.add(this.confetti);

    const sled = new THREE.Group();
    sled.name = 'DeliverySleigh';
    sled.position.set(x - 2.65, y, 14.5);
    sled.rotation.y = -0.32;
    this.add(sled);
    part(sled, 0x844120, 0, 0.7, 0, 3.65, 0.26, 1.86);
    const runner = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([
      [-2.2,0.36],[-1.85,0.14],[1.68,0.14],[2.28,0.48],[2.32,0.95],[2.04,1.02],[2,0.84]
    ].map(([a,b]) => new THREE.Vector3(a,b,0))), 32, 0.085, 8, false);
    for (const side of [-1, 1]) {
      part(sled, gold, 0, 0, side * 0.76, 1, 1, 1, runner);
      for (const end of [-1, 1]) part(sled, 0x844120, end * 1.28, 0.43, side * 0.76, 0.16, 0.56, 0.15).rotation.z = end * 0.3;
      part(sled, 0xbd1127, 0, 0.98, side * 0.9, 3.6, 0.48, 0.13);
      part(sled, gold, 0, 1.24, side * 0.9, 3.66, 0.07, 0.15);
      part(sled, 0xbd1127, side * 1.76, 1.22, 0, 0.18, 1.08, 1.88).rotation.z = -side * 0.24;
      part(sled, gold, side * 1.89, 1.76, 0, 0.2, 0.12, 1.96);
    }
    part(sled, 0xffed90, 1.92, 2.03, -0.7, 0.16, 0.25, 0.16, sphere);
    part(sled, gold, 1.92, 2.3, -0.7, 0.24, 0.2, 0.24, new THREE.ConeGeometry(1,1,6));
    const tree = new THREE.Group();
    tree.name = 'DeliveryChristmasTree';
    tree.position.set(x + 2.85, y, 15.4);
    this.add(tree);

    // Fluted wooden trunk + snowy base skirt mound
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4d2e1b, roughness: 0.92 });
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.36, 1.65, 10), trunkMat);
    trunk.position.y = 0.82;
    trunk.castShadow = true;
    tree.add(trunk);

    const snowSkirtMat = new THREE.MeshStandardMaterial({ color: 0xeef6ff, roughness: 0.84 });
    const snowSkirt = new THREE.Mesh(new THREE.SphereGeometry(1.55, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), snowSkirtMat);
    snowSkirt.scale.set(1.2, 0.24, 1.2);
    snowSkirt.receiveShadow = true;
    tree.add(snowSkirt);

    // Wrapped festive gift boxes clustered cleanly around the base
    const giftSpecs = [
      { x: -1.12, z: 0.65, s: [0.68, 0.54, 0.68], ry: 0.32, c: 0xd92638 },
      { x: 1.04, z: 0.72, s: [0.58, 0.68, 0.58], ry: -0.45, c: 0x1b75d0 },
      { x: -0.42, z: 1.25, s: [0.52, 0.42, 0.62], ry: 0.78, c: 0x14997a },
      { x: 0.62, z: -1.05, s: [0.64, 0.48, 0.54], ry: -0.22, c: 0x9b4dca },
    ];
    for (const g of giftSpecs) {
      part(tree, g.c, g.x, g.s[1] * 0.5 + 0.08, g.z, g.s[0], g.s[1], g.s[2]).rotation.y = g.ry;
      part(tree, gold, g.x, g.s[1] * 0.5 + 0.08, g.z, g.s[0] + 0.03, g.s[1] + 0.02, 0.09).rotation.y = g.ry;
    }

    // 7 organic sculpted evergreen bough whorls with scalloped star-lobed drooping branches & snow cushions (zero flat cones!)
    const spruceDarkMat = new THREE.MeshStandardMaterial({ color: 0x0f4935, roughness: 0.88 });
    const spruceRichMat = new THREE.MeshStandardMaterial({ color: 0x175f44, roughness: 0.86 });
    const boughSnowMat = new THREE.MeshStandardMaterial({ color: 0xeef6ff, roughness: 0.76 });
    const makeRuffledTier = (radius: number, height: number, lobes: number, seed: number, isSnow: boolean): THREE.BufferGeometry => {
      const geo = new THREE.ConeGeometry(radius, height, lobes * 4, 5, true);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vy = pos.getY(i);
        const vz = pos.getZ(i);
        const t = (vy + height * 0.5) / height; // 0 = tip of branch skirt, 1 = apex
        const r = Math.hypot(vx, vz);
        if (r > 0.001) {
          const ang = Math.atan2(vz, vx);
          const wave = Math.sin(ang * lobes + seed) * 0.5 + 0.5;
          const secondary = Math.sin(ang * lobes * 2.0 + seed * 1.9) * 0.5 + 0.5;
          const outFactor = 0.72 + wave * 0.36 + secondary * 0.14;
          const skirtDroop = (1 - t) * (1 - t) * (isSnow ? 0.16 : 0.34) * (wave - 0.35);
          const radialScale = isSnow ? outFactor * (0.94 + 0.06 * t) : outFactor;
          pos.setXYZ(i, vx * radialScale, vy - skirtDroop + (isSnow ? 0.075 : 0), vz * radialScale);
        }
      }
      geo.computeVertexNormals();
      return geo;
    };

    const tierCount = 7;
    const baubleColors = [0xe62434, 0xffcf54, 0x3b82f6, 0xe8edf5];
    const baubleMats = baubleColors.map(
      (c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.2, metalness: 0.65 }),
    );
    const bulbMat = new THREE.MeshStandardMaterial({
      color: 0xfff3c4,
      emissive: new THREE.Color(0xffb43b),
      emissiveIntensity: 3.1,
      roughness: 0.15,
    });
    const tinselMat = new THREE.MeshStandardMaterial({ color: 0xffd15c, roughness: 0.25, metalness: 0.78 });
    const baubleGeo = new THREE.SphereGeometry(0.115, 10, 8);
    const bulbGeo = new THREE.SphereGeometry(0.055, 7, 6);
    const baubleLists: THREE.Matrix4[][] = baubleColors.map(() => []);
    const bulbMatrices: THREE.Matrix4[] = [];

    for (let k = 0; k < tierCount; k++) {
      const f = k / (tierCount - 1);
      const radius = THREE.MathUtils.lerp(2.45, 0.58, f);
      const height = THREE.MathUtils.lerp(1.95, 1.38, f);
      const ty = 1.48 + k * 0.76;
      const lobes = Math.max(5, 10 - Math.floor(k * 0.6));
      const rot = k * 0.52;

      const foliageGeo = makeRuffledTier(radius, height, lobes, k * 1.7, false);
      const foliageMesh = new THREE.Mesh(foliageGeo, k % 2 === 0 ? spruceDarkMat : spruceRichMat);
      foliageMesh.position.y = ty;
      foliageMesh.rotation.y = rot;
      foliageMesh.castShadow = true;
      foliageMesh.receiveShadow = true;
      tree.add(foliageMesh);

      const snowGeo = makeRuffledTier(radius * 0.86, height * 0.68, lobes, k * 1.7 + 0.1, true);
      const snowMesh = new THREE.Mesh(snowGeo, boughSnowMat);
      snowMesh.position.y = ty + height * 0.15;
      snowMesh.rotation.y = rot;
      snowMesh.receiveShadow = true;
      tree.add(snowMesh);

      // Glossy baubles suspended cleanly under outer branch lobes
      const ringCount = Math.max(4, Math.round(lobes * 0.9));
      for (let i = 0; i < ringCount; i++) {
        const a = (i / ringCount) * Math.PI * 2 + k * 0.7;
        const br = radius * 0.84;
        const by = ty - height * 0.42;
        baubleLists[(i + k) % baubleColors.length]!.push(
          new THREE.Matrix4().makeTranslation(Math.sin(a) * br, by, Math.cos(a) * br),
        );
      }
    }

    baubleLists.forEach((matsList, idx) => {
      if (matsList.length === 0) return;
      const inst = new THREE.InstancedMesh(baubleGeo, baubleMats[idx]!, matsList.length);
      inst.castShadow = true;
      matsList.forEach((m, i) => inst.setMatrixAt(i, m));
      inst.instanceMatrix.needsUpdate = true;
      tree.add(inst);
    });

    // Spiraling golden tinsel garland + warm twinkling fairy lights climbing from skirt to crown
    const garlandPts: THREE.Vector3[] = [];
    const totalTurns = 4.5;
    const samples = 88;
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      const ang = u * totalTurns * Math.PI * 2;
      const r = THREE.MathUtils.lerp(2.22, 0.34, u) + Math.sin(u * 42) * 0.04;
      const gy = THREE.MathUtils.lerp(0.95, 6.08, u) - Math.abs(Math.sin(ang * 2.5)) * 0.14;
      garlandPts.push(new THREE.Vector3(Math.sin(ang) * r, gy, Math.cos(ang) * r));
      if (i % 2 === 0) {
        bulbMatrices.push(new THREE.Matrix4().makeTranslation(Math.sin(ang) * (r + 0.05), gy, Math.cos(ang) * (r + 0.05)));
      }
    }
    const garlandCurve = new THREE.CatmullRomCurve3(garlandPts);
    const garlandMesh = new THREE.Mesh(new THREE.TubeGeometry(garlandCurve, 96, 0.036, 6, false), tinselMat);
    tree.add(garlandMesh);

    const bulbInst = new THREE.InstancedMesh(bulbGeo, bulbMat, bulbMatrices.length);
    bulbMatrices.forEach((m, i) => bulbInst.setMatrixAt(i, m));
    bulbInst.instanceMatrix.needsUpdate = true;
    tree.add(bulbInst);

    // Sculpted 3D faceted glowing golden Bethlehem star crowning the tree
    const tips = Array.from({ length: 10 }, (_, i) => {
      const angle = (i * Math.PI) / 5;
      const radius = i % 2 ? 0.25 : 0.62;
      return [Math.sin(angle) * radius, Math.cos(angle) * radius, 0];
    });
    const faces: number[] = [];
    tips.forEach((tip, i) => {
      const next = tips[(i + 1) % tips.length];
      faces.push(0, 0, -0.18, ...tip, ...next, 0, 0, 0.18, ...next, ...tip);
    });
    const star = new THREE.BufferGeometry();
    star.setAttribute('position', new THREE.Float32BufferAttribute(faces, 3));
    star.computeVertexNormals();
    part(tree, 0xffed90, 0, 6.72, 0, 1, 1, 1, star);
    const starHalo = new THREE.PointLight(0xffcb5c, 4.5, 11, 1.5);
    starHalo.position.set(0, 6.72, 0);
    tree.add(starHalo);
    sled.updateMatrix();
    // Three cubes and two bow loops per parcel, batched by geometry.
    this.wraps = new THREE.InstancedMesh(cube, new THREE.MeshStandardMaterial({ roughness: 0.44 }), 60);
    this.bows = new THREE.InstancedMesh(sphere, mats.get(gold)!, 40);
    for (const batch of [this.wraps, this.bows]) {
      batch.frustumCulled = false;
      batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      batch.count = 0;
      this.add(batch);
    }
    this.parcelParts.push(new THREE.Matrix4().makeScale(0.72, 0.67, 0.72),
      new THREE.Matrix4().makeScale(0.13, 0.69, 0.74), new THREE.Matrix4().makeScale(0.74, 0.69, 0.13));
    for (const side of [-1, 1]) {
      this.parcelParts.push(new THREE.Matrix4().makeRotationZ(side * 0.5)
        .scale(new THREE.Vector3(0.13, 0.075, 0.09)).setPosition(side * 0.1, 0.4, 0));
    }
    const ribbon = new THREE.Color(0xffefb5);
    for (let i = 0; i < 20; i++) {
      const box = new THREE.Object3D();
      this.wraps.setColorAt(i * 3, new THREE.Color(colors[i % colors.length]));
      this.wraps.setColorAt(i * 3 + 1, ribbon);
      this.wraps.setColorAt(i * 3 + 2, ribbon);
      const target = new THREE.Vector3([-.4,.4,-1.2,1.2][i%4], 1.18+Math.floor(i/8)*0.82,
        Math.floor(i/4)%2 ? 0.4 : -0.4).applyMatrix4(sled.matrix);
      this.parcels.push({ box, target, landed:false });
    }
  }

  dispose(): void {
    // SlopeWorld traverses all child meshes to release geometries and materials.
    this.traverse(child => { if (child instanceof THREE.InstancedMesh) child.dispose(); });
    this.onLanding = undefined;
  }

  /** Ribbon whole again, sleigh empty: ready for the next finish. */
  reset(): void {
    this.ribbonTorn = false;
    this.ribbonTearAge = 0;
    for (const hinge of this.ribbons) hinge.rotation.set(0, 0, 0);
    this.confetti.visible = false;
    this.wraps.count = this.bows.count = this.parcelCount = 0;
    for (const p of this.parcels) p.landed = false;
    this.onLanding = undefined;
  }

  trigger(gifts: number, onLanding?: () => void): void {
    this.ribbonTorn = true;
    this.ribbonTearAge = 0;
    this.onLanding = onLanding;
    this.parcelCount = Math.min(gifts, this.parcels.length);
    this.wraps.count = this.bows.count = 0;
    for (const p of this.parcels) p.landed = false;
    this.update(0);
  }

  update(dt: number): void {
    if (!this.ribbonTorn) return;
    const t = this.ribbonTearAge += dt;
    this.ribbons.forEach((hinge, i) => {
      const sweep = 1 - Math.exp(-7*t);
      hinge.rotation.y = (i ? -1 : 1) * sweep * (1.42 + Math.sin(9*t+i)*0.09);
      hinge.rotation.x = sweep * Math.sin(14*t+i)*0.08;
    });
    this.confetti.visible = t < 1.65;
    if (this.confetti.visible) {
      for (let i = 0; i < this.confetti.count; i++) {
        this.flake.position.set(Math.sin(i*37)*t*9, 1+t*(3+i%8)-7*t*t, t*(i%9)-0.2);
        this.flake.rotation.set(i+t*9,t*5,i+t*4);
        this.flake.updateMatrix();
        this.confetti.setMatrixAt(i,this.flake.matrix);
      }
      this.confetti.instanceMatrix.needsUpdate = true;
    }
    let changed = false;
    for (let i = 0; i < this.parcelCount; i++) {
      const p = this.parcels[i];
      const u = Math.min(1,(t-0.45-1.1*i/Math.max(1,this.parcelCount-1))/0.55);
      if (u < 0 || p.landed) continue;
      p.box.position.lerpVectors(this.launch,p.target,u);
      p.box.position.y += (9+i%3)*u*(1-u);
      p.box.rotation.set(0,-0.32+Math.PI*2*u,Math.sin(Math.PI*u)*0.6);
      changed = true;
      p.box.updateMatrix();
      for (let j = 0; j < this.parcelParts.length; j++) {
        this.partMatrix.multiplyMatrices(p.box.matrix, this.parcelParts[j]);
        if (j < 3) this.wraps.setMatrixAt(i * 3 + j, this.partMatrix);
        else this.bows.setMatrixAt(i * 2 + j - 3, this.partMatrix);
      }
      this.wraps.count = (i + 1) * 3;
      this.bows.count = (i + 1) * 2;
      if (u === 1) {
        p.landed = true;
        this.onLanding?.();
      }
    }
    if (changed) {
      this.wraps.instanceMatrix.needsUpdate = true;
      this.bows.instanceMatrix.needsUpdate = true;
    }
  }
}
