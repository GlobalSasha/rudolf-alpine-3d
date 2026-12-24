import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { TRACKS, TRACK_LIST } from '../../src/data/tracks';
import { countTrophies } from '../../src/gameplay/Medals';
import { renderRunReplaySvg } from '../../src/ui/TrackMiniMap';
import { MagicTownWorld } from '../../src/world/MagicTownWorld';
import { TrackSurface } from '../../src/world/Surface';

describe('MagicTownWorld (Звёздный Альпбург)', () => {
  it('registers 14 tracks (42 max trophies) with starspire as a Green zigzag castle-to-square track', () => {
    expect(TRACK_LIST).toHaveLength(14);
    expect(countTrophies(() => 1_000_000)).toBe(42);

    const track = TRACKS.starspire;
    expect(track.name).toBe('Звёздный Альпбург');
    expect(track.difficulty).toBe('Green');
    expect(track.theme).toBe('magic_town');
    expect(track.twilight).toBe(true);
    expect(track.length).toBe(1800);
    expect(track.iceZones.length).toBeGreaterThan(0);
    expect(track.loops?.length).toBe(1);
    expect(track.cliffOverlooks?.length).toBe(2);
    expect(track.clockTowers?.length).toBe(2);
    expect('trampolines' in track).toBe(false);

    // Verify true twisty winding streets (both right and left swings across the mountain!)
    const surface = new TrackSurface(track);
    const rightSwing = surface.sampleSurface(0, 220).centerX;
    const leftSwing = surface.sampleSurface(0, 355).centerX;
    expect(rightSwing).toBeGreaterThan(20);
    expect(leftSwing).toBeLessThan(-25);
    // Verify intimate narrower streets in Old Town & wide Christmas Celebration Square at the finish
    expect(surface.sampleSurface(0, 220).trackHalfWidth).toBeLessThanOrEqual(16);
    expect(surface.sampleSurface(0, 1790).trackHalfWidth).toBeGreaterThanOrEqual(30);

    const combinedText = `${track.name} ${track.subtitle} ${track.inspiration}`;
    expect(combinedText).not.toMatch(/гринч|grinch|гарри|поттер|гриффиндор|хогсмид|hogwarts|hogsmeade|elan|burton/i);
  });

  it('builds instanced castle/town/square with zero PointLights, supports compile warmup & skater bumps, and disposes cleanly', () => {
    const track = TRACKS.starspire;
    const surface = new TrackSurface(track);
    const town = new MagicTownWorld(track, surface);
    const parent = new THREE.Group();
    parent.add(town.root);

    let lightCount = 0;
    let instancedCount = 0;
    town.root.traverse((obj) => {
      if (obj instanceof THREE.Light) lightCount++;
      if (obj instanceof THREE.InstancedMesh) instancedCount++;
    });

    expect(lightCount).toBe(0);
    expect(instancedCount).toBeGreaterThan(0);

    // Pre-compile helper temporarily unhides all batches and restores visibility cleanly
    const restore = town.prepareForCompile();
    let allVisible = true;
    town.root.traverse((obj) => {
      if (obj instanceof THREE.InstancedMesh && !obj.visible) allVisible = false;
    });
    expect(allVisible).toBe(true);
    restore();

    // Update across ice piazza: first skater at i=0 has z0 = 835 - 2.5*20 = 785, rx = 11.5, rz = 11
    const iz = track.iceZones[0]!;
    const cz = (iz.zStart + iz.zEnd) * 0.5;
    const z0 = cz - 2.5 * 20;
    const c0 = surface.sampleSurface(0, z0).centerX;
    const t = 0.5;
    const a = t * 0.42;
    const sx = c0 + 11.5 * Math.cos(a);
    const sz = z0 + 11 * Math.sin(a);
    const sy = surface.sampleSurface(sx, sz).height + 0.06;

    expect(town.update(t, { x: sx, y: sy, z: sz })).toBe(true);
    expect(town.update(0.05, { x: sx, y: sy, z: sz })).toBe(false);

    town.dispose();
    expect(town.root.children).toHaveLength(0);
    expect(parent.children).toHaveLength(0);
  });

  it('renders a valid animated replay SVG for starspire finish summary', () => {
    const svg = renderRunReplaySvg(
      TRACKS.starspire,
      [
        { progress: 0, lateral: 0, speedKmh: 20 },
        { progress: 0.35, lateral: 0.25, speedKmh: 62 },
        { progress: 0.65, lateral: -0.2, speedKmh: 76 },
        { progress: 1, lateral: 0, speedKmh: 58 },
      ],
      [
        { progress: 0.68, lateral: 0, kind: 'trick' },
        { progress: 0.72, lateral: 0, kind: 'peak' },
      ],
    );
    expect(svg).toContain('<svg');
    expect(svg).toContain('</svg>');
    expect(svg).toContain('<path');
  });
});
