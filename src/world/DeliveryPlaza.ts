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
    tree.position.set(x + 2.85, y, 15.4);
    this.add(tree);
    part(tree, 0x78462e, 0, 0.6, 0, 0.5, 1.2, 0.5);
    const cone = new THREE.ConeGeometry(1, 1, 14);
    const ornaments = [colors[0], 0xffed90].map(color => {
      const batch = new THREE.InstancedMesh(sphere, mats.get(color)!, 24);
      tree.add(batch);
      return batch;
    });
    for (let k = 0; k < 4; k++) {
      const r = 1.86 - k * 0.32;
      part(tree, k % 2 ? 0x087d62 : 0x095947, 0, 1.9 + k, 0, r, 2.45, r, cone);
      part(tree, 0xe7fbff, 0, 2.12 + k, 0, r * 0.85, 2.12, r * 0.85, cone);
      for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6 + k;
        ornaments[i % 2].setMatrixAt(k * 6 + Math.floor(i / 2),
          this.partMatrix.makeScale(0.104, 0.104, 0.104).setPosition(Math.sin(a)*r*0.94, 0.88+k, Math.cos(a)*r*0.94));
      }
    }
    // Two faceted faces keep the star bright from either side of the tree.
    const tips = Array.from({ length: 10 }, (_, i) => {
      const angle = i * Math.PI / 5, radius = i % 2 ? 0.26 : 0.56;
      return [Math.sin(angle) * radius, Math.cos(angle) * radius, 0];
    });
    const faces: number[] = [];
    tips.forEach((tip, i) => {
      const next = tips[(i + 1) % tips.length];
      faces.push(0, 0, -0.16, ...tip, ...next, 0, 0, 0.16, ...next, ...tip);
    });
    const star = new THREE.BufferGeometry();
    star.setAttribute('position', new THREE.Float32BufferAttribute(faces, 3));
    star.computeVertexNormals();
    part(tree, 0xffed90, 0, 6.24, 0, 1, 1, 1, star);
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
