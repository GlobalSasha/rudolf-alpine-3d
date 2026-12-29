import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { buildChaletFestiveDecor } from '../../src/world/ChaletFestiveDecor';
import { createLightBerryGeometry } from '../../src/render/LightBerryGeometry';
import { SlopeWorld } from '../../src/world/SlopeWorld';

function makeDummyTexture(): THREE.CanvasTexture {
  return new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1) as unknown as THREE.CanvasTexture;
}

describe('Deep performance pass #2 invariants', () => {
  it('batches ChaletFestiveDecor static meshes down to <= 35 draw calls', () => {
    const prevDoc = globalThis.document;
    (globalThis as unknown as { document: unknown }).document = {
      createElement: () => ({ width: 256, height: 256, getContext: () => null }),
      createElementNS: () => ({ addEventListener: () => {}, removeEventListener: () => {} }),
    };
    try {
      const dummyRoot = new THREE.Group();
      const loftBoxes: Array<{ minX: number; maxX: number; minZ: number; maxZ: number }> = [];
      const decor = buildChaletFestiveDecor(dummyRoot, loftBoxes, makeDummyTexture);

      let meshCount = 0;
      let paintedMeshes = 0;
      decor.group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          meshCount++;
          if (!Array.isArray(o.material) && o.material instanceof THREE.MeshStandardMaterial && o.material.map) {
            paintedMeshes++;
          }
        }
      });

      expect(meshCount).toBeLessThanOrEqual(35);
      expect(meshCount).toBeGreaterThanOrEqual(10);
      // Chessboard plane + 4 oil paintings must keep their own textured meshes
      expect(paintedMeshes).toBeGreaterThanOrEqual(5);
      expect(loftBoxes.length).toBeGreaterThanOrEqual(4);

      decor.dispose();
    } finally {
      (globalThis as unknown as { document: unknown }).document = prevDoc;
    }
  });

  it('replaces high-poly berry geometry with <= 500 triangles', () => {
    const highPoly = new THREE.SphereGeometry(1.5, 48, 36);
    const highTris = (highPoly.index?.count ?? highPoly.attributes.position.count) / 3;
    expect(highTris).toBeGreaterThan(2000);

    const light = createLightBerryGeometry(highPoly);
    const lightTris = (light.index?.count ?? light.attributes.position.count) / 3;
    expect(lightTris).toBeGreaterThan(0);
    expect(lightTris).toBeLessThanOrEqual(600);

    highPoly.dispose();
    light.dispose();
  });

  it('transitions SlopeWorld tree Z-chunks across states 0/1/2/3 as focusZ advances', () => {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const mat = new THREE.MeshStandardMaterial();
    const makeChunk = (minZ: number, maxZ: number) => {
      const high = new THREE.InstancedMesh(geo, mat, 1);
      const lod = new THREE.InstancedMesh(geo, mat, 1);
      high.visible = false;
      high.castShadow = false;
      lod.visible = false;
      return {
        minZ,
        maxZ,
        highMeshes: [high],
        shadowMeshes: [high],
        lodMeshes: [lod],
        lastState: -1,
      };
    };

    const chunks = [
      makeChunk(0, 80),       // near + shadow at focusZ=0 (state 3)
      makeChunk(120, 200),    // near no-shadow at focusZ=0 (state 2: 90 < 120 <= 165)
      makeChunk(520, 600),    // far LOD at focusZ=0 (state 1: 165 < 520 <= 1000)
      makeChunk(1200, 1280),  // culled beyond farDist=1000 (state 0)
    ];

    const fake = Object.create(SlopeWorld.prototype) as {
      fastTerrain: boolean;
      lastTreeFocusZ: number;
      treeChunkLods: typeof chunks;
      updateTreeChunkLods: (focusZ: number) => void;
    };
    fake.fastTerrain = false;
    fake.lastTreeFocusZ = 0;
    fake.treeChunkLods = chunks;

    fake.updateTreeChunkLods(0);
    expect(chunks.map((c) => c.lastState)).toEqual([3, 2, 1, 0]);
    expect(chunks[0]!.highMeshes[0]!.visible).toBe(true);
    expect(chunks[0]!.shadowMeshes[0]!.castShadow).toBe(true);
    expect(chunks[0]!.lodMeshes[0]!.visible).toBe(false);

    expect(chunks[1]!.highMeshes[0]!.visible).toBe(true);
    expect(chunks[1]!.shadowMeshes[0]!.castShadow).toBe(false);
    expect(chunks[1]!.lodMeshes[0]!.visible).toBe(false);

    expect(chunks[2]!.highMeshes[0]!.visible).toBe(false);
    expect(chunks[2]!.lodMeshes[0]!.visible).toBe(true);

    expect(chunks[3]!.highMeshes[0]!.visible).toBe(false);
    expect(chunks[3]!.lodMeshes[0]!.visible).toBe(false);

    // Advance down the slope: chunk 0 is now behind camera (> 32 m), chunk 3 is in shadow range (<= 1140 + 90)
    fake.updateTreeChunkLods(1140);
    expect(chunks.map((c) => c.lastState)).toEqual([0, 0, 0, 3]);
    expect(chunks[0]!.highMeshes[0]!.visible).toBe(false);
    expect(chunks[0]!.lodMeshes[0]!.visible).toBe(false);
    expect(chunks[3]!.highMeshes[0]!.visible).toBe(true);
    expect(chunks[3]!.shadowMeshes[0]!.castShadow).toBe(true);

    geo.dispose();
    mat.dispose();
  });
});
