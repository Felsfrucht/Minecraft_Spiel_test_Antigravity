import type { BlockStateId } from '../../sim/registry/blocks';

export type MeshPassKind = 'opaque' | 'cutout' | 'translucent';

export interface MeshPassBuffers {
  positions: Float32Array;
  normals: Float32Array;
  localUvs: Float32Array;
  tileBounds: Float32Array;
  colors: Float32Array;
  /** Packed per-vertex lighting & AO: `[skyLightNorm (0..1), blockLightNorm (0..1), aoFactor (0.48..1)]` */
  lights: Float32Array;
  indices: Uint32Array;
}

export interface SubChunkMeshBuffers {
  readonly cx: number;
  readonly sy: number;
  readonly cz: number;
  readonly opaque: MeshPassBuffers;
  readonly cutout: MeshPassBuffers;
  readonly translucent: MeshPassBuffers;
}

/**
 * 18×18×18 padded voxel neighborhood around a 16×16×16 sub-chunk (`-1..16` in each axis).
 * Index: `((py * 18) + pz) * 18 + px` where `px, py, pz in [0..17]` correspond to local `[-1..16]`.
 */
export interface PaddedSubChunkData {
  readonly cx: number;
  readonly sy: number;
  readonly cz: number;
  readonly nonAirCount: number;
  /** 18 * 18 * 18 = 5832 entries */
  readonly blocks: Uint16Array;
  /** 18 * 18 * 18 = 5832 entries: hi nibble skyLight, lo nibble blockLight */
  readonly light: Uint8Array;
  /** 18 * 18 = 324 entries: numeric biome ID for `(px, pz)` */
  readonly biomes: Uint8Array;
}

export interface VoxelNeighborReader {
  getBlock(wx: number, wy: number, wz: number): BlockStateId;
  getSkyLight(wx: number, wy: number, wz: number): number;
  getBlockLight(wx: number, wy: number, wz: number): number;
  getBiomeNumericId(wx: number, wz: number): number;
}
