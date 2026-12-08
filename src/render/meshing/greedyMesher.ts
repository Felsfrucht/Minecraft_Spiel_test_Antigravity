import {
  MIN_Y,
  SUB_CHUNK_SIZE,
  columnCoordsToIndex,
  localCoordsToIndex,
  worldToChunkCoord,
  worldToLocalCoord,
  type DimensionId,
} from '../../sim/math/coords';
import { getBiomeByNumericId } from '../../sim/registry/biomes';
import {
  BLOCK_IDS,
  decodeBlockState,
  getBaseBlockId,
  getBlockDef,
  isBlockOpaqueForCulling,
  type BlockDef,
  type BlockStateId,
} from '../../sim/registry/blocks';
import {
  unpackBlockLight,
  unpackSkyLight,
  type ChunkColumnData,
} from '../../sim/world/chunk';
import type { WorldStore } from '../../sim/world/worldStore';
import { getAtlasTileCoord } from './atlasLayout';
import type {
  MeshPassBuffers,
  MeshPassKind,
  PaddedSubChunkData,
  SubChunkMeshBuffers,
  VoxelNeighborReader,
} from './types';

const PADDED_SIZE = 18;
const PADDED_STRIDE_Z = 18;
const PADDED_STRIDE_Y = PADDED_SIZE * PADDED_STRIDE_Z; // 324
const PADDED_VOLUME = PADDED_STRIDE_Y * PADDED_SIZE; // 5832
const PADDED_AREA = PADDED_SIZE * PADDED_SIZE; // 324

// AO curve levels indexed by occluder count category (0 = darkest corner, 3 = fully unoccluded)
const AO_BRIGHTNESS: readonly [number, number, number, number] = [0.48, 0.68, 0.85, 1.0];

function paddedIdx(px: number, py: number, pz: number): number {
  return py * PADDED_STRIDE_Y + pz * PADDED_STRIDE_Z + px;
}

class PassBuilder {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly localUvs: number[] = [];
  private readonly tileBounds: number[] = [];
  private readonly colors: number[] = [];
  private readonly lights: number[] = [];
  private readonly indices: number[] = [];
  private vertexCount = 0;

  public addQuad(
    p0: readonly [number, number, number],
    p1: readonly [number, number, number],
    p2: readonly [number, number, number],
    p3: readonly [number, number, number],
    normal: readonly [number, number, number],
    uv0: readonly [number, number],
    uv1: readonly [number, number],
    uv2: readonly [number, number],
    uv3: readonly [number, number],
    tileId: string,
    tintRgb: readonly [number, number, number],
    skyNorm: number,
    blockNorm: number,
    ao: readonly [number, number, number, number],
    diagFlip: boolean,
  ): void {
    const base = this.vertexCount;
    const tile = getAtlasTileCoord(tileId);
    const [r, g, b] = tintRgb;

    const pts = [p0, p1, p2, p3] as const;
    const uvs = [uv0, uv1, uv2, uv3] as const;

    for (let i = 0; i < 4; i += 1) {
      const pt = pts[i]!;
      const uv = uvs[i]!;
      this.positions.push(pt[0], pt[1], pt[2]);
      this.normals.push(normal[0], normal[1], normal[2]);
      this.localUvs.push(uv[0], uv[1]);
      this.tileBounds.push(tile.u0, tile.v0, tile.u1, tile.v1);
      this.colors.push(r, g, b);
      this.lights.push(skyNorm, blockNorm, AO_BRIGHTNESS[ao[i]!]!);
    }

    if (diagFlip) {
      this.indices.push(base + 1, base + 2, base + 3, base + 1, base + 3, base);
    } else {
      this.indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }

    this.vertexCount += 4;
  }

  public addDoubleSidedQuad(
    p0: readonly [number, number, number],
    p1: readonly [number, number, number],
    p2: readonly [number, number, number],
    p3: readonly [number, number, number],
    normal: readonly [number, number, number],
    uv0: readonly [number, number],
    uv1: readonly [number, number],
    uv2: readonly [number, number],
    uv3: readonly [number, number],
    tileId: string,
    tintRgb: readonly [number, number, number],
    skyNorm: number,
    blockNorm: number,
  ): void {
    this.addQuad(
      p0,
      p1,
      p2,
      p3,
      normal,
      uv0,
      uv1,
      uv2,
      uv3,
      tileId,
      tintRgb,
      skyNorm,
      blockNorm,
      [3, 3, 3, 3],
      false,
    );
  }

  public toBuffers(): MeshPassBuffers {
    return {
      positions: new Float32Array(this.positions),
      normals: new Float32Array(this.normals),
      localUvs: new Float32Array(this.localUvs),
      tileBounds: new Float32Array(this.tileBounds),
      colors: new Float32Array(this.colors),
      lights: new Float32Array(this.lights),
      indices: new Uint32Array(this.indices),
    };
  }
}

export function createEmptyMeshBuffers(cx: number, sy: number, cz: number): SubChunkMeshBuffers {
  const emptyPass = (): MeshPassBuffers => ({
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    localUvs: new Float32Array(0),
    tileBounds: new Float32Array(0),
    colors: new Float32Array(0),
    lights: new Float32Array(0),
    indices: new Uint32Array(0),
  });
  return {
    cx,
    sy,
    cz,
    opaque: emptyPass(),
    cutout: emptyPass(),
    translucent: emptyPass(),
  };
}

/**
 * Extracts an 18×18×18 padded voxel neighborhood from a `WorldStore`.
 */
export function extractPaddedSubChunkFromWorld(
  world: WorldStore,
  cx: number,
  sy: number,
  cz: number,
  dimension: DimensionId = 'overworld',
): PaddedSubChunkData {
  const chunk: ChunkColumnData | undefined = world.getChunk(cx, cz, dimension);
  const centerSub = chunk?.subChunks[sy] ?? null;
  if (!chunk || !centerSub || centerSub.nonAirCount === 0) {
    return {
      cx,
      sy,
      cz,
      nonAirCount: 0,
      blocks: new Uint16Array(0),
      light: new Uint8Array(0),
      biomes: new Uint8Array(0),
    };
  }

  const blocks = new Uint16Array(PADDED_VOLUME);
  const light = new Uint8Array(PADDED_VOLUME);
  const biomes = new Uint8Array(PADDED_AREA);

  const worldBaseX = cx * SUB_CHUNK_SIZE;
  const worldBaseY = MIN_Y + sy * SUB_CHUNK_SIZE;
  const worldBaseZ = cz * SUB_CHUNK_SIZE;

  // 1. Copy center 16×16 biomes and fill padded border biomes
  for (let pz = 0; pz < PADDED_SIZE; pz += 1) {
    const lz = pz - 1;
    const wz = worldBaseZ + lz;
    for (let px = 0; px < PADDED_SIZE; px += 1) {
      const lx = px - 1;
      const wx = worldBaseX + lx;
      if (lx >= 0 && lx < 16 && lz >= 0 && lz < 16) {
        biomes[pz * PADDED_SIZE + px] = chunk.biomes[columnCoordsToIndex(lx, lz)] ?? 0;
      } else {
        const nChunk = world.getChunk(worldToChunkCoord(wx), worldToChunkCoord(wz), dimension);
        if (nChunk) {
          biomes[pz * PADDED_SIZE + px] =
            nChunk.biomes[columnCoordsToIndex(worldToLocalCoord(wx), worldToLocalCoord(wz))] ?? 0;
        }
      }
    }
  }

  // 2. Copy interior 16×16×16 directly from subChunk arrays
  for (let ly = 0; ly < 16; ly += 1) {
    const py = ly + 1;
    for (let lz = 0; lz < 16; lz += 1) {
      const pz = lz + 1;
      const dstStart = paddedIdx(1, py, pz);
      const srcStart = localCoordsToIndex(0, ly, lz);
      blocks.set(centerSub.blocks.subarray(srcStart, srcStart + 16), dstStart);
      light.set(centerSub.light.subarray(srcStart, srcStart + 16), dstStart);
    }
  }

  // 3. Populate 6 border shells (px/py/pz == 0 or 17) via neighboring chunks / worldStore
  const copyVoxel = (px: number, py: number, pz: number): void => {
    const wx = worldBaseX + px - 1;
    const wy = worldBaseY + py - 1;
    const wz = worldBaseZ + pz - 1;
    const idx = paddedIdx(px, py, pz);
    blocks[idx] = world.getBlock(wx, wy, wz, dimension);
    const sky = world.getSkyLight(wx, wy, wz, dimension);
    const blk = world.getBlockLight(wx, wy, wz, dimension);
    light[idx] = ((sky & 0xf) << 4) | (blk & 0xf);
  };

  for (let py = 0; py < PADDED_SIZE; py += 1) {
    for (let pz = 0; pz < PADDED_SIZE; pz += 1) {
      if (py === 0 || py === 17 || pz === 0 || pz === 17) {
        for (let px = 0; px < PADDED_SIZE; px += 1) {
          copyVoxel(px, py, pz);
        }
      } else {
        copyVoxel(0, py, pz);
        copyVoxel(17, py, pz);
      }
    }
  }

  return {
    cx,
    sy,
    cz,
    nonAirCount: centerSub.nonAirCount,
    blocks,
    light,
    biomes,
  };
}

/**
 * Extracts an 18×18×18 padded neighborhood from an arbitrary `VoxelNeighborReader` (for unit tests).
 */
export function extractPaddedSubChunkFromReader(
  reader: VoxelNeighborReader,
  cx: number,
  sy: number,
  cz: number,
): PaddedSubChunkData {
  const blocks = new Uint16Array(PADDED_VOLUME);
  const light = new Uint8Array(PADDED_VOLUME);
  const biomes = new Uint8Array(PADDED_AREA);

  const worldBaseX = cx * SUB_CHUNK_SIZE;
  const worldBaseY = MIN_Y + sy * SUB_CHUNK_SIZE;
  const worldBaseZ = cz * SUB_CHUNK_SIZE;

  for (let pz = 0; pz < PADDED_SIZE; pz += 1) {
    const wz = worldBaseZ + pz - 1;
    for (let px = 0; px < PADDED_SIZE; px += 1) {
      const wx = worldBaseX + px - 1;
      biomes[pz * PADDED_SIZE + px] = reader.getBiomeNumericId(wx, wz) & 0xff;
    }
  }

  let nonAirCount = 0;
  for (let py = 0; py < PADDED_SIZE; py += 1) {
    const wy = worldBaseY + py - 1;
    for (let pz = 0; pz < PADDED_SIZE; pz += 1) {
      const wz = worldBaseZ + pz - 1;
      for (let px = 0; px < PADDED_SIZE; px += 1) {
        const wx = worldBaseX + px - 1;
        const b = reader.getBlock(wx, wy, wz);
        const idx = paddedIdx(px, py, pz);
        blocks[idx] = b;
        if (b !== 0 && px >= 1 && px <= 16 && py >= 1 && py <= 16 && pz >= 1 && pz <= 16) {
          nonAirCount += 1;
        }
        const sky = reader.getSkyLight(wx, wy, wz);
        const blk = reader.getBlockLight(wx, wy, wz);
        light[idx] = ((sky & 0xf) << 4) | (blk & 0xf);
      }
    }
  }

  return { cx, sy, cz, nonAirCount, blocks, light, biomes };
}

type FaceIndex = 0 | 1 | 2 | 3 | 4 | 5;
// 0:+Y(top), 1:-Y(bottom), 2:-Z(north), 3:+Z(south), 4:+X(east), 5:-X(west)

const FACE_NORMALS: readonly (readonly [number, number, number])[] = [
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, -1],
  [0, 0, 1],
  [1, 0, 0],
  [-1, 0, 0],
];

const TILE_ID_TO_NUM = new Map<string, number>();
const NUM_TO_TILE_ID: string[] = [];

function internTileId(tileId: string): number {
  let num = TILE_ID_TO_NUM.get(tileId);
  if (num === undefined) {
    num = NUM_TO_TILE_ID.length;
    TILE_ID_TO_NUM.set(tileId, num);
    NUM_TO_TILE_ID.push(tileId);
  }
  return num;
}

function getFaceTileId(def: BlockDef, faceIdx: FaceIndex, stateId = 0): string {
  if (def.id === 'farmland' && faceIdx === 0 && stateId !== 0) {
    if ((decodeBlockState(stateId).properties.moisture ?? 0) > 0) {
      return 'farmland_wet';
    }
  }
  switch (faceIdx) {
    case 0:
      return def.atlasTiles.top;
    case 1:
      return def.atlasTiles.bottom;
    case 2:
      return def.atlasTiles.north;
    case 3:
      return def.atlasTiles.south;
    case 4:
      return def.atlasTiles.east;
    case 5:
      return def.atlasTiles.west;
  }
}

function getFaceTintRgb255(
  def: BlockDef,
  faceIdx: FaceIndex,
  biomeNum: number,
): readonly [number, number, number] {
  if (def.tintType === 'none') {
    return [255, 255, 255];
  }
  if (def.id === 'grass_block' && faceIdx !== 0) {
    // Only top face of grass_block receives grayscale grass biome tint; sides & bottom keep baked dirt brown
    return [255, 255, 255];
  }
  const biome = getBiomeByNumericId(biomeNum);
  switch (def.tintType) {
    case 'grass':
      return biome.grassTint;
    case 'foliage':
      return biome.foliageTint;
    case 'water':
      return biome.waterTint;
    default:
      return [255, 255, 255];
  }
}

function computeCornerAo(
  blocks: Uint16Array,
  npx: number,
  npy: number,
  npz: number,
  oxA: number,
  oyA: number,
  ozA: number,
  oxB: number,
  oyB: number,
  ozB: number,
): number {
  const s1 = isBlockOpaqueForCulling(blocks[paddedIdx(npx + oxA, npy + oyA, npz + ozA)] ?? 0) ? 1 : 0;
  const s2 = isBlockOpaqueForCulling(blocks[paddedIdx(npx + oxB, npy + oyB, npz + ozB)] ?? 0) ? 1 : 0;
  if (s1 && s2) {
    return 0;
  }
  const c = isBlockOpaqueForCulling(
    blocks[paddedIdx(npx + oxA + oxB, npy + oyA + oyB, npz + ozA + ozB)] ?? 0,
  )
    ? 1
    : 0;
  return 3 - (s1 + s2 + c);
}

function vertexStepForCorner(coord: number): number {
  return coord > 0.5 ? 1 : -1;
}

/**
 * Computes corner AO `[ao0, ao1, ao2, ao3]` for a 1x1 face in padded coords `(px, py, pz)`
 * with neighbor in `(npx, npy, npz)` and 4 local corner coordinates relative to `(lx, ly, lz)`.
 */
function computeFaceCornerAOs(
  blocks: Uint16Array,
  faceIdx: FaceIndex,
  npx: number,
  npy: number,
  npz: number,
  c0: readonly [number, number, number],
  c1: readonly [number, number, number],
  c2: readonly [number, number, number],
  c3: readonly [number, number, number],
): [number, number, number, number] {
  const corners = [c0, c1, c2, c3] as const;
  const out: [number, number, number, number] = [3, 3, 3, 3];
  for (let i = 0; i < 4; i += 1) {
    const c = corners[i]!;
    if (faceIdx === 0 || faceIdx === 1) {
      // Plane perpendicular to Y -> tangent axes are X and Z
      const sx = vertexStepForCorner(c[0]);
      const sz = vertexStepForCorner(c[2]);
      out[i] = computeCornerAo(blocks, npx, npy, npz, sx, 0, 0, 0, 0, sz);
    } else if (faceIdx === 2 || faceIdx === 3) {
      // Plane perpendicular to Z -> tangent axes are X and Y
      const sx = vertexStepForCorner(c[0]);
      const sy = vertexStepForCorner(c[1]);
      out[i] = computeCornerAo(blocks, npx, npy, npz, sx, 0, 0, 0, sy, 0);
    } else {
      // Plane perpendicular to X -> tangent axes are Z and Y
      const sz = vertexStepForCorner(c[2]);
      const sy = vertexStepForCorner(c[1]);
      out[i] = computeCornerAo(blocks, npx, npy, npz, 0, 0, sz, 0, sy, 0);
    }
  }
  return out;
}

function getQuadLocalVertices(
  faceIdx: FaceIndex,
  d: number,
  u: number,
  v: number,
  w: number,
  h: number,
): [
  [number, number, number],
  [number, number, number],
  [number, number, number],
  [number, number, number],
] {
  switch (faceIdx) {
    case 0: // +Y (u=X, v=Z)
      return [
        [u, d + 1, v + h],
        [u + w, d + 1, v + h],
        [u + w, d + 1, v],
        [u, d + 1, v],
      ];
    case 1: // -Y (u=X, v=Z)
      return [
        [u, d, v],
        [u + w, d, v],
        [u + w, d, v + h],
        [u, d, v + h],
      ];
    case 2: // -Z (u=X, v=Y)
      return [
        [u + w, v, d],
        [u, v, d],
        [u, v + h, d],
        [u + w, v + h, d],
      ];
    case 3: // +Z (u=X, v=Y)
      return [
        [u, v, d + 1],
        [u + w, v, d + 1],
        [u + w, v + h, d + 1],
        [u, v + h, d + 1],
      ];
    case 4: // +X (u=Z, v=Y)
      return [
        [d + 1, v, u + w],
        [d + 1, v, u],
        [d + 1, v + h, u],
        [d + 1, v + h, u + w],
      ];
    case 5: // -X (u=Z, v=Y)
      return [
        [d, v, u],
        [d, v, u + w],
        [d, v + h, u + w],
        [d, v + h, u],
      ];
  }
}

function sliceCoordsToLocal(
  faceIdx: FaceIndex,
  d: number,
  u: number,
  v: number,
): [number, number, number] {
  if (faceIdx === 0 || faceIdx === 1) {
    return [u, d, v];
  }
  if (faceIdx === 2 || faceIdx === 3) {
    return [u, v, d];
  }
  return [d, v, u];
}

function emitAxisBox(
  builder: PassBuilder,
  blocks: Uint16Array,
  lx: number,
  ly: number,
  lz: number,
  minX: number,
  minY: number,
  minZ: number,
  maxX: number,
  maxY: number,
  maxZ: number,
  tiles: {
    top: string;
    bottom: string;
    north: string;
    south: string;
    east: string;
    west: string;
  },
  tintNorm: readonly [number, number, number],
  skyNorm: number,
  blockNorm: number,
  cullAdjacentOpaque: boolean,
  forceFacesMask = 0x3f,
): void {
  const x0 = lx + minX;
  const x1 = lx + maxX;
  const y0 = ly + minY;
  const y1 = ly + maxY;
  const z0 = lz + minZ;
  const z1 = lz + maxZ;

  const px = lx + 1;
  const py = ly + 1;
  const pz = lz + 1;

  const fullAo: readonly [number, number, number, number] = [3, 3, 3, 3];

  // +Y (top)
  if ((forceFacesMask & 1) !== 0) {
    const flush = maxY >= 0.9999;
    const blocked =
      flush &&
      cullAdjacentOpaque &&
      isBlockOpaqueForCulling(blocks[paddedIdx(px, py + 1, pz)] ?? 0);
    if (!blocked) {
      builder.addQuad(
        [x0, y1, z1],
        [x1, y1, z1],
        [x1, y1, z0],
        [x0, y1, z0],
        [0, 1, 0],
        [minX, 1 - maxZ],
        [maxX, 1 - maxZ],
        [maxX, 1 - minZ],
        [minX, 1 - minZ],
        tiles.top,
        tintNorm,
        skyNorm,
        blockNorm,
        fullAo,
        false,
      );
    }
  }

  // -Y (bottom)
  if ((forceFacesMask & 2) !== 0) {
    const flush = minY <= 0.0001;
    const blocked =
      flush &&
      cullAdjacentOpaque &&
      isBlockOpaqueForCulling(blocks[paddedIdx(px, py - 1, pz)] ?? 0);
    if (!blocked) {
      builder.addQuad(
        [x0, y0, z0],
        [x1, y0, z0],
        [x1, y0, z1],
        [x0, y0, z1],
        [0, -1, 0],
        [minX, minZ],
        [maxX, minZ],
        [maxX, maxZ],
        [minX, maxZ],
        tiles.bottom,
        tintNorm,
        skyNorm,
        blockNorm,
        fullAo,
        false,
      );
    }
  }

  // -Z (north)
  if ((forceFacesMask & 4) !== 0) {
    const flush = minZ <= 0.0001;
    const blocked =
      flush &&
      cullAdjacentOpaque &&
      isBlockOpaqueForCulling(blocks[paddedIdx(px, py, pz - 1)] ?? 0);
    if (!blocked) {
      builder.addQuad(
        [x1, y0, z0],
        [x0, y0, z0],
        [x0, y1, z0],
        [x1, y1, z0],
        [0, 0, -1],
        [1 - maxX, minY],
        [1 - minX, minY],
        [1 - minX, maxY],
        [1 - maxX, maxY],
        tiles.north,
        tintNorm,
        skyNorm,
        blockNorm,
        fullAo,
        false,
      );
    }
  }

  // +Z (south)
  if ((forceFacesMask & 8) !== 0) {
    const flush = maxZ >= 0.9999;
    const blocked =
      flush &&
      cullAdjacentOpaque &&
      isBlockOpaqueForCulling(blocks[paddedIdx(px, py, pz + 1)] ?? 0);
    if (!blocked) {
      builder.addQuad(
        [x0, y0, z1],
        [x1, y0, z1],
        [x1, y1, z1],
        [x0, y1, z1],
        [0, 0, 1],
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY],
        tiles.south,
        tintNorm,
        skyNorm,
        blockNorm,
        fullAo,
        false,
      );
    }
  }

  // +X (east)
  if ((forceFacesMask & 16) !== 0) {
    const flush = maxX >= 0.9999;
    const blocked =
      flush &&
      cullAdjacentOpaque &&
      isBlockOpaqueForCulling(blocks[paddedIdx(px + 1, py, pz)] ?? 0);
    if (!blocked) {
      builder.addQuad(
        [x1, y0, z1],
        [x1, y0, z0],
        [x1, y1, z0],
        [x1, y1, z1],
        [1, 0, 0],
        [1 - maxZ, minY],
        [1 - minZ, minY],
        [1 - minZ, maxY],
        [1 - maxZ, maxY],
        tiles.east,
        tintNorm,
        skyNorm,
        blockNorm,
        fullAo,
        false,
      );
    }
  }

  // -X (west)
  if ((forceFacesMask & 32) !== 0) {
    const flush = minX <= 0.0001;
    const blocked =
      flush &&
      cullAdjacentOpaque &&
      isBlockOpaqueForCulling(blocks[paddedIdx(px - 1, py, pz)] ?? 0);
    if (!blocked) {
      builder.addQuad(
        [x0, y0, z0],
        [x0, y0, z1],
        [x0, y1, z1],
        [x0, y1, z0],
        [-1, 0, 0],
        [minZ, minY],
        [maxZ, minY],
        [maxZ, maxY],
        [minZ, maxY],
        tiles.west,
        tintNorm,
        skyNorm,
        blockNorm,
        fullAo,
        false,
      );
    }
  }
}

function getNeighborMaxLight(
  light: Uint8Array,
  px: number,
  py: number,
  pz: number,
): { skyNorm: number; blockNorm: number } {
  const selfPacked = light[paddedIdx(px, py, pz)] ?? 0;
  let maxSky = unpackSkyLight(selfPacked);
  let maxBlk = unpackBlockLight(selfPacked);

  const offsets: readonly [number, number, number][] = [
    [0, 1, 0],
    [1, 0, 0],
    [-1, 0, 0],
    [0, 0, 1],
    [0, 0, -1],
  ];
  for (const [ox, oy, oz] of offsets) {
    const p = light[paddedIdx(px + ox, py + oy, pz + oz)] ?? 0;
    const s = unpackSkyLight(p);
    const b = unpackBlockLight(p);
    if (s > maxSky) maxSky = s;
    if (b > maxBlk) maxBlk = b;
  }

  return { skyNorm: maxSky / 15, blockNorm: maxBlk / 15 };
}

function shouldFenceConnect(neighborState: BlockStateId, selfBaseId: number): boolean {
  if (neighborState === 0) return false;
  if (getBaseBlockId(neighborState) === selfBaseId) return true;
  if (isBlockOpaqueForCulling(neighborState)) return true;
  const nDef = getBlockDef(neighborState);
  return nDef.shape === 'fence' || nDef.shape === 'wall';
}

function emitNonFullAndSpecialBlocks(
  opaque: PassBuilder,
  cutout: PassBuilder,
  translucent: PassBuilder,
  padded: PaddedSubChunkData,
): void {
  const { blocks, light, biomes } = padded;

  for (let ly = 0; ly < 16; ly += 1) {
    const py = ly + 1;
    for (let lz = 0; lz < 16; lz += 1) {
      const pz = lz + 1;
      for (let lx = 0; lx < 16; lx += 1) {
        const px = lx + 1;
        const stateId = blocks[paddedIdx(px, py, pz)] ?? 0;
        if (stateId === 0 || isBlockOpaqueForCulling(stateId)) {
          continue;
        }

        const decoded = decodeBlockState(stateId);
        const def = decoded.block;
        const props = decoded.properties;
        const biomeNum = biomes[pz * PADDED_SIZE + px] ?? 0;
        const { skyNorm, blockNorm } = getNeighborMaxLight(light, px, py, pz);

        // Compute normalized biome tint
        const tint255 = getFaceTintRgb255(def, 0, biomeNum);
        const tintNorm: readonly [number, number, number] = [
          tint255[0] / 255,
          tint255[1] / 255,
          tint255[2] / 255,
        ];

        const targetBuilder: PassBuilder =
          def.renderLayer === 'translucent'
            ? translucent
            : def.renderLayer === 'cutout'
              ? cutout
              : opaque;

        // 1. Cutout full cubes (e.g., oak_leaves) and translucent full cubes (glass, ice)
        if (def.shape === 'full' && def.id !== 'chest') {
          for (let faceIdx = 0 as FaceIndex; faceIdx < 6; faceIdx = (faceIdx + 1) as FaceIndex) {
            const [nx, ny, nz] = FACE_NORMALS[faceIdx]!;
            const neighbor = blocks[paddedIdx(px + nx, py + ny, pz + nz)] ?? 0;
            if (isBlockOpaqueForCulling(neighbor)) {
              continue;
            }
            if (def.renderLayer === 'translucent' && getBaseBlockId(neighbor) === def.baseId) {
              continue;
            }
            const nLight = light[paddedIdx(px + nx, py + ny, pz + nz)] ?? 0;
            const nSky = unpackSkyLight(nLight) / 15;
            const nBlk = unpackBlockLight(nLight) / 15;

            const d = faceIdx === 0 || faceIdx === 1 ? ly : faceIdx === 2 || faceIdx === 3 ? lz : lx;
            const u = faceIdx === 4 || faceIdx === 5 ? lz : lx;
            const v = faceIdx === 0 || faceIdx === 1 ? lz : ly;
            const [p0, p1, p2, p3] = getQuadLocalVertices(faceIdx, d, u, v, 1, 1);

            const tileId = getFaceTileId(def, faceIdx);
            targetBuilder.addQuad(
              p0,
              p1,
              p2,
              p3,
              [nx, ny, nz],
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
              tileId,
              tintNorm,
              nSky,
              nBlk,
              [3, 3, 3, 3],
              false,
            );
          }
          continue;
        }

        // 2. Fluid (`water`, `lava`)
        if (def.shape === 'fluid') {
          const level = props.level ?? 0;
          const above = blocks[paddedIdx(px, py + 1, pz)] ?? 0;
          const aboveIsSame = getBaseBlockId(above) === def.baseId;
          const topH =
            aboveIsSame || level === 8
              ? 1.0
              : Math.max(0.125, ((8 - Math.min(7, level)) / 8) * 0.875);
          const fluidBlockNorm = def.emission >= 15 ? 1.0 : blockNorm;

          for (let faceIdx = 0 as FaceIndex; faceIdx < 6; faceIdx = (faceIdx + 1) as FaceIndex) {
            const [nx, ny, nz] = FACE_NORMALS[faceIdx]!;
            const neighbor = blocks[paddedIdx(px + nx, py + ny, pz + nz)] ?? 0;
            if (isBlockOpaqueForCulling(neighbor) || getBaseBlockId(neighbor) === def.baseId) {
              continue;
            }
            const mask = 1 << faceIdx;
            emitAxisBox(
              translucent,
              blocks,
              lx,
              ly,
              lz,
              0,
              0,
              0,
              1,
              topH,
              1,
              def.atlasTiles,
              tintNorm,
              skyNorm,
              fluidBlockNorm,
              false,
              mask,
            );
          }
          continue;
        }

        // 3. Chest (slightly inset `[0.0625..0.9375] x [0..0.875]`)
        if (def.id === 'chest') {
          const facing = props.facing ?? 'north';
          const tiles = {
            top: 'chest_top',
            bottom: 'chest_top',
            north: facing === 'north' ? 'chest_front' : 'chest_side',
            south: facing === 'south' ? 'chest_front' : 'chest_side',
            east: facing === 'east' ? 'chest_front' : 'chest_side',
            west: facing === 'west' ? 'chest_front' : 'chest_side',
          };
          emitAxisBox(
            opaque,
            blocks,
            lx,
            ly,
            lz,
            0.0625,
            0,
            0.0625,
            0.9375,
            0.875,
            0.9375,
            tiles,
            tintNorm,
            skyNorm,
            blockNorm,
            false,
          );
          continue;
        }

        // 4. Slabs (`oak_slab`, `stone_slab`)
        if (def.shape === 'slab') {
          const minY = props.half === 'top' ? 0.5 : 0;
          const maxY = props.half === 'top' ? 1.0 : 0.5;
          emitAxisBox(
            opaque,
            blocks,
            lx,
            ly,
            lz,
            0,
            minY,
            0,
            1,
            maxY,
            1,
            def.atlasTiles,
            tintNorm,
            skyNorm,
            blockNorm,
            true,
          );
          if (props.waterlogged) {
            const waterTint = getBiomeByNumericId(biomeNum).waterTint;
            emitAxisBox(
              translucent,
              blocks,
              lx,
              ly,
              lz,
              0.01,
              0.01,
              0.01,
              0.99,
              0.875,
              0.99,
              getBlockDef(BLOCK_IDS.water).atlasTiles,
              [waterTint[0] / 255, waterTint[1] / 255, waterTint[2] / 255],
              skyNorm,
              blockNorm,
              false,
            );
          }
          continue;
        }

        // 5. Stairs (`oak_stairs`, `stone_stairs`)
        if (def.shape === 'stairs') {
          const isTop = props.half === 'top';
          const facing = props.facing ?? 'north';
          const baseMinY = isTop ? 0.5 : 0;
          const baseMaxY = isTop ? 1.0 : 0.5;
          emitAxisBox(
            opaque,
            blocks,
            lx,
            ly,
            lz,
            0,
            baseMinY,
            0,
            1,
            baseMaxY,
            1,
            def.atlasTiles,
            tintNorm,
            skyNorm,
            blockNorm,
            true,
          );
          const stepMinY = isTop ? 0 : 0.5;
          const stepMaxY = isTop ? 0.5 : 1.0;
          let sMinX = 0;
          let sMaxX = 1;
          let sMinZ = 0;
          let sMaxZ = 1;
          if (facing === 'north') sMaxZ = 0.5;
          else if (facing === 'south') sMinZ = 0.5;
          else if (facing === 'east') sMinX = 0.5;
          else sMaxX = 0.5;

          emitAxisBox(
            opaque,
            blocks,
            lx,
            ly,
            lz,
            sMinX,
            stepMinY,
            sMinZ,
            sMaxX,
            stepMaxY,
            sMaxZ,
            def.atlasTiles,
            tintNorm,
            skyNorm,
            blockNorm,
            true,
          );
          if (props.waterlogged) {
            const waterTint = getBiomeByNumericId(biomeNum).waterTint;
            emitAxisBox(
              translucent,
              blocks,
              lx,
              ly,
              lz,
              0.01,
              0.01,
              0.01,
              0.99,
              0.875,
              0.99,
              getBlockDef(BLOCK_IDS.water).atlasTiles,
              [waterTint[0] / 255, waterTint[1] / 255, waterTint[2] / 255],
              skyNorm,
              blockNorm,
              false,
            );
          }
          continue;
        }

        // 6. Fence (`oak_fence`) & Wall (`cobblestone_wall`)
        if (def.shape === 'fence' || def.shape === 'wall') {
          const postHalf = def.shape === 'fence' ? 0.125 : 0.25;
          const postMin = 0.5 - postHalf;
          const postMax = 0.5 + postHalf;
          emitAxisBox(
            opaque,
            blocks,
            lx,
            ly,
            lz,
            postMin,
            0,
            postMin,
            postMax,
            1,
            postMax,
            def.atlasTiles,
            tintNorm,
            skyNorm,
            blockNorm,
            true,
          );

          const railHalf = def.shape === 'fence' ? 0.0625 : 0.1875;
          const rMin = 0.5 - railHalf;
          const rMax = 0.5 + railHalf;
          const railLow = def.shape === 'fence' ? 0.375 : 0;
          const railHigh = def.shape === 'fence' ? 0.5625 : 0.8125;

          const connN = shouldFenceConnect(blocks[paddedIdx(px, py, pz - 1)] ?? 0, def.baseId);
          const connS = shouldFenceConnect(blocks[paddedIdx(px, py, pz + 1)] ?? 0, def.baseId);
          const connW = shouldFenceConnect(blocks[paddedIdx(px - 1, py, pz)] ?? 0, def.baseId);
          const connE = shouldFenceConnect(blocks[paddedIdx(px + 1, py, pz)] ?? 0, def.baseId);

          const emitRail = (x0: number, z0: number, x1: number, z1: number): void => {
            emitAxisBox(
              opaque,
              blocks,
              lx,
              ly,
              lz,
              x0,
              railLow,
              z0,
              x1,
              railHigh,
              z1,
              def.atlasTiles,
              tintNorm,
              skyNorm,
              blockNorm,
              false,
            );
            if (def.shape === 'fence') {
              emitAxisBox(
                opaque,
                blocks,
                lx,
                ly,
                lz,
                x0,
                0.75,
                z0,
                x1,
                0.9375,
                z1,
                def.atlasTiles,
                tintNorm,
                skyNorm,
                blockNorm,
                false,
              );
            }
          };

          if (connN) emitRail(rMin, 0, rMax, postMin);
          if (connS) emitRail(rMin, postMax, rMax, 1);
          if (connW) emitRail(0, rMin, postMin, rMax);
          if (connE) emitRail(postMax, rMin, 1, rMax);
          continue;
        }

        // 7. Door (`oak_door`) matching exact collision box alignment
        if (def.shape === 'door') {
          const facing = props.facing ?? 'north';
          const open = Boolean(props.open);
          const closedAcrossX = facing === 'east' || facing === 'west';
          const tile = props.doorHalf === 'upper' ? 'oak_door_top' : 'oak_door_bottom';
          const doorTiles = {
            top: tile,
            bottom: tile,
            north: tile,
            south: tile,
            east: tile,
            west: tile,
          };
          if (!open) {
            if (closedAcrossX) {
              emitAxisBox(
                cutout,
                blocks,
                lx,
                ly,
                lz,
                0.375,
                0,
                0,
                0.625,
                1,
                1,
                doorTiles,
                tintNorm,
                skyNorm,
                blockNorm,
                false,
              );
            } else {
              emitAxisBox(
                cutout,
                blocks,
                lx,
                ly,
                lz,
                0,
                0,
                0.375,
                1,
                1,
                0.625,
                doorTiles,
                tintNorm,
                skyNorm,
                blockNorm,
                false,
              );
            }
          } else if (closedAcrossX) {
            emitAxisBox(
              cutout,
              blocks,
              lx,
              ly,
              lz,
              0,
              0,
              0,
              1,
              1,
              0.1875,
              doorTiles,
              tintNorm,
              skyNorm,
              blockNorm,
              false,
            );
          } else {
            emitAxisBox(
              cutout,
              blocks,
              lx,
              ly,
              lz,
              0,
              0,
              0,
              0.1875,
              1,
              1,
              doorTiles,
              tintNorm,
              skyNorm,
              blockNorm,
              false,
            );
          }
          continue;
        }

        // 8. Crossed foliage (`tall_grass`, `poppy`, `wheat`, `fire`, `vines`, mushrooms)
        if (def.shape === 'cross') {
          const tile =
            def.id === 'wheat'
              ? (props.age ?? 0) < 4
                ? 'wheat_0'
                : 'wheat_7'
              : def.atlasTiles.north;
          const x0 = lx + 0.15;
          const x1 = lx + 0.85;
          const z0 = lz + 0.15;
          const z1 = lz + 0.85;
          const y0 = ly;
          const y1 = ly + 0.88;

          cutout.addDoubleSidedQuad(
            [x0, y0, z0],
            [x1, y0, z1],
            [x1, y1, z1],
            [x0, y1, z0],
            [0.707, 0, -0.707],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            tile,
            tintNorm,
            skyNorm,
            blockNorm,
          );
          cutout.addDoubleSidedQuad(
            [x0, y0, z1],
            [x1, y0, z0],
            [x1, y1, z0],
            [x0, y1, z1],
            [-0.707, 0, -0.707],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            tile,
            tintNorm,
            skyNorm,
            blockNorm,
          );
          continue;
        }

        // 9. Torch (crossed cutout planes centered in block with full blocklight emission)
        if (def.shape === 'torch') {
          const tile = def.atlasTiles.north;
          const x0 = lx + 0.22;
          const x1 = lx + 0.78;
          const z0 = lz + 0.22;
          const z1 = lz + 0.78;
          const y0 = ly;
          const y1 = ly + 0.72;

          cutout.addDoubleSidedQuad(
            [x0, y0, z0],
            [x1, y0, z1],
            [x1, y1, z1],
            [x0, y1, z0],
            [0.707, 0, -0.707],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            tile,
            [1, 1, 1],
            skyNorm,
            1.0,
          );
          cutout.addDoubleSidedQuad(
            [x0, y0, z1],
            [x1, y0, z0],
            [x1, y1, z0],
            [x0, y1, z1],
            [-0.707, 0, -0.707],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            tile,
            [1, 1, 1],
            skyNorm,
            1.0,
          );
          continue;
        }

        // 10. Ladder (flat cutout quad hugging attached wall)
        if (def.shape === 'ladder') {
          const tile = def.atlasTiles.north;
          const facing = props.facing ?? 'north';
          const inset = 0.05;
          if (facing === 'east') {
            cutout.addDoubleSidedQuad(
              [lx + inset, ly, lz + 1],
              [lx + inset, ly, lz],
              [lx + inset, ly + 1, lz],
              [lx + inset, ly + 1, lz + 1],
              [1, 0, 0],
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
              tile,
              [1, 1, 1],
              skyNorm,
              blockNorm,
            );
          } else if (facing === 'west') {
            cutout.addDoubleSidedQuad(
              [lx + 1 - inset, ly, lz],
              [lx + 1 - inset, ly, lz + 1],
              [lx + 1 - inset, ly + 1, lz + 1],
              [lx + 1 - inset, ly + 1, lz],
              [-1, 0, 0],
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
              tile,
              [1, 1, 1],
              skyNorm,
              blockNorm,
            );
          } else if (facing === 'south') {
            cutout.addDoubleSidedQuad(
              [lx, ly, lz + inset],
              [lx + 1, ly, lz + inset],
              [lx + 1, ly + 1, lz + inset],
              [lx, ly + 1, lz + inset],
              [0, 0, 1],
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
              tile,
              [1, 1, 1],
              skyNorm,
              blockNorm,
            );
          } else {
            cutout.addDoubleSidedQuad(
              [lx + 1, ly, lz + 1 - inset],
              [lx, ly, lz + 1 - inset],
              [lx, ly + 1, lz + 1 - inset],
              [lx + 1, ly + 1, lz + 1 - inset],
              [0, 0, -1],
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
              tile,
              [1, 1, 1],
              skyNorm,
              blockNorm,
            );
          }
          continue;
        }

        // 11. Snow layer (1/8 block height)
        if (def.shape === 'snow') {
          emitAxisBox(
            cutout,
            blocks,
            lx,
            ly,
            lz,
            0,
            0,
            0,
            1,
            0.125,
            1,
            def.atlasTiles,
            tintNorm,
            skyNorm,
            blockNorm,
            false,
          );
          continue;
        }
      }
    }
  }
}

/**
 * AO-aware greedy mesher operating purely on an 18×18×18 padded sub-chunk.
 * Zero Three.js or DOM imports — safe inside Node/Vitest and Web Workers.
 */
export function meshPaddedSubChunk(padded: PaddedSubChunkData): SubChunkMeshBuffers {
  if (padded.nonAirCount === 0 || padded.blocks.length === 0) {
    return createEmptyMeshBuffers(padded.cx, padded.sy, padded.cz);
  }

  const opaque = new PassBuilder();
  const cutout = new PassBuilder();
  const translucent = new PassBuilder();

  const { blocks, light, biomes } = padded;

  // Reusable 16×16 slice arrays for greedy merging
  const maskVis = new Uint8Array(256);
  const maskLo = new Int32Array(256);
  const maskHi = new Int32Array(256);

  for (let faceIdx = 0 as FaceIndex; faceIdx < 6; faceIdx = (faceIdx + 1) as FaceIndex) {
    const normal = FACE_NORMALS[faceIdx]!;
    const [nx, ny, nz] = normal;

    for (let d = 0; d < 16; d += 1) {
      maskVis.fill(0);
      let anyVisible = false;

      for (let v = 0; v < 16; v += 1) {
        for (let u = 0; u < 16; u += 1) {
          const [lx, ly, lz] = sliceCoordsToLocal(faceIdx, d, u, v);
          const px = lx + 1;
          const py = ly + 1;
          const pz = lz + 1;

          const stateId = blocks[paddedIdx(px, py, pz)] ?? 0;
          if (!isBlockOpaqueForCulling(stateId)) {
            continue;
          }

          const npx = px + nx;
          const npy = py + ny;
          const npz = pz + nz;
          const neighborId = blocks[paddedIdx(npx, npy, npz)] ?? 0;
          if (isBlockOpaqueForCulling(neighborId)) {
            continue;
          }

          const def = getBlockDef(stateId);
          const tileId = getFaceTileId(def, faceIdx, stateId);
          const tileNum = internTileId(tileId);
          const biomeNum = biomes[pz * PADDED_SIZE + px] ?? 0;
          const [r, g, b] = getFaceTintRgb255(def, faceIdx, biomeNum);

          const nLightPacked = light[paddedIdx(npx, npy, npz)] ?? 0;
          const sky = unpackSkyLight(nLightPacked);
          const blk = unpackBlockLight(nLightPacked);

          // Unit 1x1 face local corner coordinates for AO sampling
          const [c0, c1, c2, c3] = getQuadLocalVertices(faceIdx, 0, 0, 0, 1, 1);
          const ao = computeFaceCornerAOs(blocks, faceIdx, npx, npy, npz, c0, c1, c2, c3);
          const diagFlip = ao[0] + ao[2] > ao[1] + ao[3];

          const slot = (v << 4) | u;
          maskVis[slot] = 1;
          maskLo[slot] =
            (tileNum & 0xff) |
            ((sky & 0xf) << 8) |
            ((blk & 0xf) << 12) |
            ((ao[0] & 0x3) << 16) |
            ((ao[1] & 0x3) << 18) |
            ((ao[2] & 0x3) << 20) |
            ((ao[3] & 0x3) << 22) |
            ((diagFlip ? 1 : 0) << 24);
          maskHi[slot] = (r & 0xff) | ((g & 0xff) << 8) | ((b & 0xff) << 16);
          anyVisible = true;
        }
      }

      if (!anyVisible) {
        continue;
      }

      // Greedy 2D rectangle expansion on the 16×16 slice
      for (let v = 0; v < 16; v += 1) {
        for (let u = 0; u < 16; u += 1) {
          const startSlot = (v << 4) | u;
          if (maskVis[startSlot] === 0) {
            continue;
          }

          const kLo = maskLo[startSlot]!;
          const kHi = maskHi[startSlot]!;

          let w = 1;
          while (u + w < 16) {
            const s = (v << 4) | (u + w);
            if (maskVis[s] === 0 || maskLo[s] !== kLo || maskHi[s] !== kHi) {
              break;
            }
            w += 1;
          }

          let h = 1;
          outerH: while (v + h < 16) {
            const rowBase = (v + h) << 4;
            for (let du = 0; du < w; du += 1) {
              const s = rowBase | (u + du);
              if (maskVis[s] === 0 || maskLo[s] !== kLo || maskHi[s] !== kHi) {
                break outerH;
              }
            }
            h += 1;
          }

          for (let dv = 0; dv < h; dv += 1) {
            const rowBase = (v + dv) << 4;
            for (let du = 0; du < w; du += 1) {
              maskVis[rowBase | (u + du)] = 0;
            }
          }

          const tileId = NUM_TO_TILE_ID[kLo & 0xff] ?? 'stone';
          const skyNorm = ((kLo >>> 8) & 0xf) / 15;
          const blockNorm = ((kLo >>> 12) & 0xf) / 15;
          const ao: readonly [number, number, number, number] = [
            (kLo >>> 16) & 0x3,
            (kLo >>> 18) & 0x3,
            (kLo >>> 20) & 0x3,
            (kLo >>> 22) & 0x3,
          ];
          const diagFlip = ((kLo >>> 24) & 0x1) === 1;
          const tintNorm: readonly [number, number, number] = [
            (kHi & 0xff) / 255,
            ((kHi >>> 8) & 0xff) / 255,
            ((kHi >>> 16) & 0xff) / 255,
          ];

          const [p0, p1, p2, p3] = getQuadLocalVertices(faceIdx, d, u, v, w, h);
          opaque.addQuad(
            p0,
            p1,
            p2,
            p3,
            normal,
            [0, 0],
            [w, 0],
            [w, h],
            [0, h],
            tileId,
            tintNorm,
            skyNorm,
            blockNorm,
            ao,
            diagFlip,
          );
        }
      }
    }
  }

  emitNonFullAndSpecialBlocks(opaque, cutout, translucent, padded);

  return {
    cx: padded.cx,
    sy: padded.sy,
    cz: padded.cz,
    opaque: opaque.toBuffers(),
    cutout: cutout.toBuffers(),
    translucent: translucent.toBuffers(),
  };
}

export function meshSubChunkFromWorld(
  world: WorldStore,
  cx: number,
  sy: number,
  cz: number,
  dimension: DimensionId = 'overworld',
): SubChunkMeshBuffers {
  const padded = extractPaddedSubChunkFromWorld(world, cx, sy, cz, dimension);
  return meshPaddedSubChunk(padded);
}

export function meshSubChunkFromReader(
  reader: VoxelNeighborReader,
  cx: number,
  sy: number,
  cz: number,
): SubChunkMeshBuffers {
  const padded = extractPaddedSubChunkFromReader(reader, cx, sy, cz);
  return meshPaddedSubChunk(padded);
}

export function hasAnyGeometry(buffers: SubChunkMeshBuffers): boolean {
  return (
    buffers.opaque.indices.length > 0 ||
    buffers.cutout.indices.length > 0 ||
    buffers.translucent.indices.length > 0
  );
}

export function hasPassGeometry(pass: MeshPassBuffers): boolean {
  return pass.indices.length > 0;
}

export type { MeshPassKind };
