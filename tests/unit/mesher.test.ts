import { describe, expect, it } from 'vitest';
import {
  ATLAS_GRID_SIZE,
  ATLAS_TILES,
  getAtlasTileCoord,
  getBreakStageTileId,
  hasAtlasTile,
} from '../../src/render/meshing/atlasLayout';
import {
  extractPaddedSubChunkFromWorld,
  hasAnyGeometry,
  meshPaddedSubChunk,
  meshSubChunkFromReader,
  meshSubChunkFromWorld,
} from '../../src/render/meshing/greedyMesher';
import type { VoxelNeighborReader } from '../../src/render/meshing/types';
import { MIN_Y, worldYToSubChunkIndex } from '../../src/sim/math/coords';
import { BLOCK_IDS, BLOCK_LIST, encodeBlockState } from '../../src/sim/registry/blocks';
import { createChunkColumn, setChunkBlockRaw } from '../../src/sim/world/chunk';
import { WorldStore } from '../../src/sim/world/worldStore';

class MapReader implements VoxelNeighborReader {
  private readonly blocks = new Map<string, number>();
  private readonly sky = new Map<string, number>();
  private readonly blk = new Map<string, number>();
  private readonly biomes = new Map<string, number>();

  public setBlock(x: number, y: number, z: number, id: number): void {
    this.blocks.set(`${x},${y},${z}`, id);
  }
  public setSky(x: number, y: number, z: number, level: number): void {
    this.sky.set(`${x},${y},${z}`, level);
  }
  public setBlk(x: number, y: number, z: number, level: number): void {
    this.blk.set(`${x},${y},${z}`, level);
  }
  public setBiome(x: number, z: number, numericId: number): void {
    this.biomes.set(`${x},${z}`, numericId);
  }

  public getBlock(wx: number, wy: number, wz: number): number {
    return this.blocks.get(`${wx},${wy},${wz}`) ?? 0;
  }
  public getSkyLight(wx: number, wy: number, wz: number): number {
    return this.sky.get(`${wx},${wy},${wz}`) ?? 15;
  }
  public getBlockLight(wx: number, wy: number, wz: number): number {
    return this.blk.get(`${wx},${wy},${wz}`) ?? 0;
  }
  public getBiomeNumericId(wx: number, wz: number): number {
    return this.biomes.get(`${wx},${wz}`) ?? 0;
  }
}

describe('render/meshing/atlasLayout', () => {
  it('registers every block face tile and all 10 break crack decals with unique valid grid coords', () => {
    const seenCoords = new Set<string>();
    for (const tile of ATLAS_TILES) {
      expect(tile.col).toBeGreaterThanOrEqual(0);
      expect(tile.col).toBeLessThan(ATLAS_GRID_SIZE);
      expect(tile.row).toBeGreaterThanOrEqual(0);
      expect(tile.row).toBeLessThan(ATLAS_GRID_SIZE);
      expect(tile.u0).toBeGreaterThanOrEqual(0);
      expect(tile.u1).toBeLessThanOrEqual(1);
      expect(tile.u1 - tile.u0).toBeCloseTo(1 / ATLAS_GRID_SIZE, 6);
      expect(tile.v1 - tile.v0).toBeCloseTo(1 / ATLAS_GRID_SIZE, 6);

      const coordKey = `${tile.col},${tile.row}`;
      expect(seenCoords.has(coordKey)).toBe(false);
      seenCoords.add(coordKey);
    }

    for (const block of BLOCK_LIST) {
      if (block.baseId === 0) continue;
      for (const faceTile of Object.values(block.atlasTiles)) {
        expect(hasAtlasTile(faceTile), `Missing atlas tile "${faceTile}" for ${block.id}`).toBe(
          true,
        );
      }
    }

    expect(hasAtlasTile('oak_door_top')).toBe(true);
    for (let s = 0; s < 10; s += 1) {
      const stageId = getBreakStageTileId(s);
      expect(hasAtlasTile(stageId)).toBe(true);
      expect(getAtlasTileCoord(stageId).id).toBe(stageId);
    }
  });
});

describe('render/meshing/greedyMesher', () => {
  it('returns empty buffers for an air-only sub-chunk', () => {
    const reader = new MapReader();
    const res = meshSubChunkFromReader(reader, 0, 4, 0);
    expect(hasAnyGeometry(res)).toBe(false);
    expect(res.opaque.indices.length).toBe(0);
    expect(res.cutout.indices.length).toBe(0);
    expect(res.translucent.indices.length).toBe(0);
  });

  it('culls hidden faces between adjacent opaque blocks and greedy-merges matching co-planar faces', () => {
    const reader = new MapReader();
    const y = MIN_Y + 4 * 16; // sy=4 base Y
    // 2x1x1 stone strip at (0,y,0) and (1,y,0)
    reader.setBlock(0, y, 0, BLOCK_IDS.stone);
    reader.setBlock(1, y, 0, BLOCK_IDS.stone);

    const mesh = meshSubChunkFromReader(reader, 0, 4, 0);
    // 4 merged 2x1 faces (+Y, -Y, +Z, -Z) + 2 end 1x1 faces (+X, -X) = 6 quads = 24 vertices / 36 indices
    expect(mesh.opaque.indices.length).toBe(36);
    expect(mesh.opaque.positions.length).toBe(24 * 3);

    // Check that merged quad has localUvs reaching u=2
    let maxU = 0;
    for (let i = 0; i < mesh.opaque.localUvs.length; i += 2) {
      if (mesh.opaque.localUvs[i]! > maxU) maxU = mesh.opaque.localUvs[i]!;
    }
    expect(maxU).toBe(2);
  });

  it('prevents greedy merging when tileId, light, or biome tint differs', () => {
    const reader = new MapReader();
    const y = MIN_Y + 4 * 16;
    // Different block types side-by-side
    reader.setBlock(0, y, 0, BLOCK_IDS.stone);
    reader.setBlock(1, y, 0, BLOCK_IDS.oak_planks);

    // Same grass_block across different biome tints (plains=0 vs desert=2)
    reader.setBlock(4, y, 0, BLOCK_IDS.grass_block);
    reader.setBlock(5, y, 0, BLOCK_IDS.grass_block);
    reader.setBiome(4, 0, 0);
    reader.setBiome(5, 0, 2);

    // Same stone with different skylight in neighbor above
    reader.setBlock(8, y, 0, BLOCK_IDS.stone);
    reader.setBlock(9, y, 0, BLOCK_IDS.stone);
    reader.setSky(8, y + 1, 0, 15);
    reader.setSky(9, y + 1, 0, 8);

    const mesh = meshSubChunkFromReader(reader, 0, 4, 0);
    // None of the 3 pairs should merge across their shared top face -> >= 6 separate quads (> 36 indices)
    expect(mesh.opaque.indices.length).toBeGreaterThan(3 * 36);
  });

  it('culls cross-chunk and cross-subchunk border faces using WorldStore padded 18x18x18 extraction', () => {
    const world = new WorldStore();
    const c0 = createChunkColumn(0, 0);
    const c1 = createChunkColumn(1, 0);
    world.setChunk(c0);
    world.setChunk(c1);

    const y = 16; // ly=0 of sy=5 (since (-64 + 5*16) = 16)
    const sy = worldYToSubChunkIndex(y);
    const syBelow = sy - 1;

    setChunkBlockRaw(c0, 15, y, 5, BLOCK_IDS.stone);
    // Neighbor in chunk (1,0) at lx=0 occludes +X face
    setChunkBlockRaw(c1, 0, y, 5, BLOCK_IDS.stone);
    // Neighbor in subchunk below at y-1 occludes -Y face
    setChunkBlockRaw(c0, 15, y - 1, 5, BLOCK_IDS.stone);

    const padded = extractPaddedSubChunkFromWorld(world, 0, sy, 0);
    expect(padded.nonAirCount).toBe(1);

    const mesh = meshPaddedSubChunk(padded);
    // Only 4 visible faces (+Y, +Z, -Z, -X) -> 4 quads = 24 indices (both +X and -Y culled!)
    expect(mesh.opaque.indices.length).toBe(24);

    // Subchunk below has 1 stone with +Y occluded by y=16 -> 5 visible faces = 30 indices
    const meshBelow = meshSubChunkFromWorld(world, 0, syBelow, 0);
    expect(meshBelow.opaque.indices.length).toBe(30);
  });

  it('computes Vertex AO darkening in concave corners and flips quad diagonal when ao[0]+ao[2] > ao[1]+ao[3]', () => {
    const reader = new MapReader();
    const y = MIN_Y + 4 * 16;
    // Base block at (4, y, 4)
    reader.setBlock(4, y, 4, BLOCK_IDS.stone);
    // Add one diagonal/side occluder on top plane at (5, y+1, 4)
    // That occludes only the East edge corners p1=(5,y+1,5) and p2=(5,y+1,4) -> wait:
    // For single corner occlusion at p1=(5,y+1,5), place block at (5, y+1, 5) only!
    reader.setBlock(5, y + 1, 5, BLOCK_IDS.stone);

    const mesh = meshSubChunkFromReader(reader, 0, 4, 0);
    // Find the +Y top face of block at (4,0,4)
    let foundAoValues: number[] = [];
    let flippedFound = false;
    for (let i = 0; i < mesh.opaque.indices.length; i += 6) {
      const i0 = mesh.opaque.indices[i]!;
      const quadBase = Math.floor(i0 / 4) * 4;
      const ny = mesh.opaque.normals[quadBase * 3 + 1]!;
      const p0x = mesh.opaque.positions[quadBase * 3]!;
      const p0y = mesh.opaque.positions[quadBase * 3 + 1]!;
      if (ny > 0.5 && p0x >= 3.9 && p0x <= 4.1 && p0y >= 0.9 && p0y <= 1.1) {
        foundAoValues = [
          mesh.opaque.lights[quadBase * 3 + 2]!,
          mesh.opaque.lights[(quadBase + 1) * 3 + 2]!,
          mesh.opaque.lights[(quadBase + 2) * 3 + 2]!,
          mesh.opaque.lights[(quadBase + 3) * 3 + 2]!,
        ];
        // Normal quad starts at index quadBase; flipped starts at quadBase + 1
        flippedFound = mesh.opaque.indices[i] === quadBase + 1;
        break;
      }
    }

    expect(foundAoValues).toHaveLength(4);
    // Corner p1=(1,1,1) touches (5, y+1, 5) -> ao[1]=2 (0.85), while ao[0]=ao[2]=ao[3]=3 (1.0)
    // Thus ao[0] + ao[2] (6) > ao[1] + ao[3] (5) -> diagonal MUST flip!
    expect(foundAoValues[1]!).toBeLessThan(foundAoValues[0]!);
    expect(flippedFound).toBe(true);
  });

  it('routes partial shapes, cutout foliage/torches/doors, and translucent water/glass to the proper render passes', () => {
    const reader = new MapReader();
    const y = MIN_Y + 4 * 16;

    reader.setBlock(1, y, 1, encodeBlockState('oak_slab', { half: 'bottom' }));
    reader.setBlock(3, y, 1, encodeBlockState('oak_stairs', { facing: 'east' }));
    reader.setBlock(5, y, 1, BLOCK_IDS.oak_fence);
    reader.setBlock(6, y, 1, BLOCK_IDS.oak_fence);
    reader.setBlock(8, y, 1, BLOCK_IDS.torch);
    reader.setBlock(10, y, 1, BLOCK_IDS.poppy);
    reader.setBlock(12, y, 1, BLOCK_IDS.glass);
    reader.setBlock(14, y, 1, BLOCK_IDS.water);
    reader.setBlock(2, y, 4, encodeBlockState('oak_door', { facing: 'north', open: false }));

    const mesh = meshSubChunkFromReader(reader, 0, 4, 0);
    expect(mesh.opaque.indices.length).toBeGreaterThan(0);
    expect(mesh.cutout.indices.length).toBeGreaterThan(0);
    expect(mesh.translucent.indices.length).toBeGreaterThan(0);

    // Opening door must change cutout geometry
    const readerOpen = new MapReader();
    readerOpen.setBlock(2, y, 4, encodeBlockState('oak_door', { facing: 'north', open: true }));
    const closedDoorOnly = new MapReader();
    closedDoorOnly.setBlock(2, y, 4, encodeBlockState('oak_door', { facing: 'north', open: false }));
    const mClosed = meshSubChunkFromReader(closedDoorOnly, 0, 4, 0);
    const mOpen = meshSubChunkFromReader(readerOpen, 0, 4, 0);
    expect(mClosed.cutout.positions).not.toEqual(mOpen.cutout.positions);

    // Waterlogged slab and stairs emit translucent water geometry
    const wlReader = new MapReader();
    wlReader.setBlock(1, y, 1, encodeBlockState('oak_slab', { half: 'bottom', waterlogged: true }));
    wlReader.setBlock(3, y, 1, encodeBlockState('oak_stairs', { facing: 'east', waterlogged: true }));
    const wlMesh = meshSubChunkFromReader(wlReader, 0, 4, 0);
    expect(wlMesh.opaque.indices.length).toBeGreaterThan(0);
    expect(wlMesh.translucent.indices.length).toBeGreaterThan(0);
  });
});
