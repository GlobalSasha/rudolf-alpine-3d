import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const ASSETS_DIR = path.join(ROOT, 'public', 'assets');
const TEX_DIR = path.join(ASSETS_DIR, 'textures');

function readGlbStats(filePath) {
  const buf = fs.readFileSync(filePath);
  const magic = buf.readUInt32LE(0);
  if (magic !== 0x46546c67) {
    throw new Error(`Not a valid GLB file: ${filePath}`);
  }
  const chunkLen = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  if (chunkType !== 0x4e4f534a) {
    throw new Error(`Missing JSON chunk in GLB: ${filePath}`);
  }
  const json = JSON.parse(buf.subarray(20, 20 + chunkLen).toString('utf8'));
  const accessors = json.accessors || [];
  const meshes = json.meshes || [];
  let totalTris = 0;
  let largestName = '-';
  let largestTris = 0;
  const flagged = [];

  for (const mesh of meshes) {
    let meshTris = 0;
    for (const prim of mesh.primitives || []) {
      const mode = prim.mode ?? 4;
      if (mode !== 4) continue;
      let count = 0;
      if (typeof prim.indices === 'number' && accessors[prim.indices]) {
        count = accessors[prim.indices].count || 0;
      } else if (typeof prim.attributes?.POSITION === 'number' && accessors[prim.attributes.POSITION]) {
        count = accessors[prim.attributes.POSITION].count || 0;
      }
      meshTris += count / 3;
    }
    meshTris = Math.round(meshTris);
    totalTris += meshTris;
    if (meshTris > largestTris) {
      largestTris = meshTris;
      largestName = mesh.name || '(unnamed)';
    }
    if (meshTris > 10000) {
      flagged.push({ name: mesh.name || '(unnamed)', tris: meshTris });
    }
  }

  return {
    file: path.basename(filePath),
    sizeKb: +(buf.length / 1024).toFixed(1),
    meshes: meshes.length,
    totalTris,
    largestName,
    largestTris,
    materials: (json.materials || []).length,
    textures: (json.textures || []).length,
    flagged,
  };
}

function getPngDims(buf) {
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  }
  return null;
}

function getJpegDims(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 9 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset++;
      continue;
    }
    const marker = buf[offset + 1];
    if (marker === 0xd9 || marker === 0xda) break;
    const len = buf.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) {
      return { h: buf.readUInt16BE(offset + 5), w: buf.readUInt16BE(offset + 7) };
    }
    offset += 2 + len;
  }
  return null;
}

function getWebpDims(buf) {
  if (buf.length < 30 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    return null;
  }
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X' && buf.length >= 30) {
    const w = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
    const h = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
    return { w, h };
  }
  if (chunk === 'VP8 ' && buf.length >= 30) {
    return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === 'VP8L' && buf.length >= 25) {
    const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24];
    const w = 1 + (((b1 & 0x3f) << 8) | b0);
    const h = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6));
    return { w, h };
  }
  return null;
}

function getHdrDims(buf) {
  const head = buf.subarray(0, 1024).toString('ascii');
  const m = head.match(/-Y\s+(\d+)\s+\+X\s+(\d+)/);
  if (m) return { w: Number(m[2]), h: Number(m[1]) };
  return null;
}

function readTextureStats(filePath) {
  const buf = fs.readFileSync(filePath);
  const ext = path.extname(filePath).toLowerCase();
  let dims = null;
  if (ext === '.png') dims = getPngDims(buf);
  else if (ext === '.jpg' || ext === '.jpeg') dims = getJpegDims(buf);
  else if (ext === '.webp') dims = getWebpDims(buf);
  else if (ext === '.hdr') dims = getHdrDims(buf);
  const vramMb = dims ? +((dims.w * dims.h * 4 * 1.33) / (1024 * 1024)).toFixed(2) : 0;
  return {
    file: path.basename(filePath),
    sizeKb: +(buf.length / 1024).toFixed(1),
    dims: dims ? `${dims.w}x${dims.h}` : 'unknown',
    w: dims?.w ?? 0,
    h: dims?.h ?? 0,
    vramMb,
    over2k: Boolean(dims && (dims.w > 2048 || dims.h > 2048)),
  };
}

const glbs = fs
  .readdirSync(ASSETS_DIR)
  .filter((f) => f.endsWith('.glb'))
  .sort()
  .map((f) => readGlbStats(path.join(ASSETS_DIR, f)));

const textures = fs
  .readdirSync(TEX_DIR)
  .filter((f) => /\.(png|jpe?g|webp|hdr)$/i.test(f))
  .sort()
  .map((f) => readTextureStats(path.join(TEX_DIR, f)));

console.log('## GLB Audit\n');
console.log('| File | Size (KB) | Meshes | Total tris | Largest sub-mesh | Mats | Tex | Flags (>10k tris) |');
console.log('|---|---:|---:|---:|---|---:|---:|---|');
for (const g of glbs) {
  const flags = g.flagged.map((f) => `${f.name}:${f.tris}`).join(', ') || 'OK';
  console.log(`| ${g.file} | ${g.sizeKb} | ${g.meshes} | ${g.totalTris} | ${g.largestName} (${g.largestTris}) | ${g.materials} | ${g.textures} | ${flags} |`);
}

console.log('\n## Texture Audit\n');
console.log('| File | Dims | Size (KB) | Est. RGBA VRAM (MB) | Flag (>2048px) |');
console.log('|---|---|---:|---:|---|');
for (const t of textures) {
  console.log(`| ${t.file} | ${t.dims} | ${t.sizeKb} | ${t.vramMb} | ${t.over2k ? 'OVER_2K' : 'OK'} |`);
}

const totalVram = +textures.reduce((s, t) => s + t.vramMb, 0).toFixed(1);
console.log(`\nSummary: ${glbs.length} GLBs, ${textures.length} textures, ~${totalVram} MB total decoded RGBA VRAM (mipmapped), ${textures.filter((t) => t.over2k).length} textures >2048px.`);
