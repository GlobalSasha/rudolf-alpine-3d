import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { TRACKS, TRACK_LIST } from '../../src/data/tracks';
import { countTrophies } from '../../src/gameplay/Medals';
import { renderRunReplaySvg } from '../../src/ui/TrackMiniMap';
import { MagicTownWorld } from '../../src/world/MagicTownWorld';
import { TrackSurface } from '../../src/world/Surface';

describe('MagicTownWorld (Звёздный Альпбург)', () => {
  it('registers 14 tracks (42 max trophies) and keeps starspire IP-safe without trampolines', () => {
    expect(TRACK_LIST).toHaveLength(14);
    expect(countTrophies(() => 1_000_000)).toBe(42);

    const track = TRACKS.starspire;
    expect(track.name).toBe('Звёздный Альпбург');
    expect(track.difficulty).toBe('Red');
    expect(track.theme).toBe('magic_town');
    expect(track.twilight).toBe(true);
    expect(track.length).toBe(1950);
    expect(track.rooftops?.length).toBeGreaterThan(0);
    expect(track.funnels?.length).toBeGreaterThan(0);
    expect(track.loops?.length).toBeGreaterThan(0);
    expect(track.clockTowers?.length).toBeGreaterThan(0);
    expect('trampolines' in track).toBe(false);

    const combinedText = `${track.name} ${track.subtitle} ${track.inspiration}`;
    expect(combinedText).not.toMatch(/гринч|grinch|гарри|поттер|гриффиндор|хогсмид|hogwarts|hogsmeade|elan|burton/i);
  });

  it('builds instanced town with zero PointLights, detects skater bumps with cooldown, and disposes cleanly', () => {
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

    // Update across rink zone: first skater at i=0 has z=430, rx=13, rz=12; at t=0.5s angle = 0.5*0.43
    const t = 0.5;
    const a = t * 0.43;
    const sx = 13 * Math.cos(a);
    const sz = 430 + 12 * Math.sin(a);
    const sy = surface.sampleSurface(sx, sz).height + 0.06;

    expect(town.update(t, { x: sx, y: sy, z: sz })).toBe(true);
    // Cooldown prevents instant re-trigger on next frame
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
        { progress: 0.3, lateral: 0.35, speedKmh: 72 },
        { progress: 0.58, lateral: 0, speedKmh: 116 },
        { progress: 1, lateral: 0, speedKmh: 75 },
      ],
      [
        { progress: 0.58, lateral: 0, kind: 'trick' },
        { progress: 0.64, lateral: 0, kind: 'peak' },
      ],
    );
    expect(svg).toContain('<svg');
    expect(svg).toContain('</svg>');
    expect(svg).toContain('<path');
  });
});
