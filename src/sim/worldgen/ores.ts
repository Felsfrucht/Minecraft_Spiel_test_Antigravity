import {
  CHUNK_DEPTH,
  CHUNK_WIDTH,
  MAX_Y,
  MIN_Y,
  columnCoordsToIndex,
} from '../math/coords';
import { SeededRng, hashCoords3D } from '../math/prng';
import { BLOCK_IDS, type BlockStateId } from '../registry/blocks';
import { getChunkBlock, setChunkBlockRaw, type ChunkColumnData } from '../world/chunk';
import type { ColumnNoiseSample } from './noisePipeline';

export interface OreRule {
  readonly blockId: BlockStateId;
  readonly minY: number;
  readonly maxY: number;
  readonly peakY?: number;
  readonly distribution: 'uniform' | 'triangular';
  readonly veinsPerChunk: number;
  readonly veinSize: number;
  readonly mountainsOnly?: boolean;
}

export const OVERWORLD_ORE_RULES: readonly OreRule[] = [
  {
    blockId: BLOCK_IDS.coal_ore,
    minY: 0,
    maxY: 256,
    peakY: 96,
    distribution: 'triangular',
    veinsPerChunk: 22,
    veinSize: 10,
  },
  {
    blockId: BLOCK_IDS.iron_ore,
    minY: -60,
    maxY: 240,
    peakY: 16,
    distribution: 'triangular',
    veinsPerChunk: 18,
    veinSize: 8,
  },
  {
    blockId: BLOCK_IDS.copper_ore,
    minY: -16,
    maxY: 112,
    peakY: 48,
    distribution: 'triangular',
    veinsPerChunk: 14,
    veinSize: 8,
  },
  {
    blockId: BLOCK_IDS.gold_ore,
    minY: -60,
    maxY: 32,
    peakY: -16,
    distribution: 'triangular',
    veinsPerChunk: 8,
    veinSize: 7,
  },
  {
    blockId: BLOCK_IDS.redstone_ore,
    minY: -60,
    maxY: 15,
    distribution: 'uniform',
    veinsPerChunk: 10,
    veinSize: 7,
  },
  {
    blockId: BLOCK_IDS.lapis_ore,
    minY: -60,
    maxY: 64,
    peakY: 0,
    distribution: 'triangular',
    veinsPerChunk: 6,
    veinSize: 6,
  },
  {
    blockId: BLOCK_IDS.diamond_ore,
    minY: -60,
    maxY: 16,
    peakY: -56,
    distribution: 'triangular',
    veinsPerChunk: 8,
    veinSize: 6,
  },
  {
    blockId: BLOCK_IDS.emerald_ore,
    minY: -16,
    maxY: 256,
    peakY: 120,
    distribution: 'triangular',
    veinsPerChunk: 10,
    veinSize: 3,
    mountainsOnly: true,
  },
];

function sampleOreY(rng: SeededRng, rule: OreRule): number {
  if (rule.distribution === 'uniform' || rule.peakY === undefined) {
    return rng.nextInt(rule.minY, rule.maxY + 1);
  }
  const u = rng.nextFloat();
  const v = rng.nextFloat();
  // Weighted average of two uniforms produces a triangular distribution centered around peakY
  const tri = (u + v) * 0.5;
  const min = rule.minY;
  const max = rule.maxY;
  const peak = Math.max(min, Math.min(max, rule.peakY));
  if (tri < 0.5) {
    return Math.round(min + (tri * 2) * (peak - min));
  }
  return Math.round(peak + ((tri - 0.5) * 2) * (max - peak));
}

function isReplaceableRock(stateId: BlockStateId): boolean {
  return stateId === BLOCK_IDS.stone || stateId === BLOCK_IDS.deepslate;
}

/**
 * Generates deterministic ore veins for all 8 Overworld ores in `chunk`.
 */
export function generateChunkOres(
  chunk: ChunkColumnData,
  seed: number,
  columns: readonly ColumnNoiseSample[],
): void {
  const rng = new SeededRng(hashCoords3D(seed ^ 0x05e5a1d, chunk.cx, 0, chunk.cz));

  for (const rule of OVERWORLD_ORE_RULES) {
    for (let v = 0; v < rule.veinsPerChunk; v += 1) {
      let lx = rng.nextInt(0, CHUNK_WIDTH);
      let y = sampleOreY(rng, rule);
      let lz = rng.nextInt(0, CHUNK_DEPTH);

      if (y < MIN_Y + 4 || y > MAX_Y - 8) {
        continue;
      }

      if (rule.mountainsOnly) {
        const col = columns[columnCoordsToIndex(lx, lz)]!;
        if (col.biome !== 'mountains') {
          continue;
        }
      }

      for (let step = 0; step < rule.veinSize; step += 1) {
        if (lx >= 0 && lx < CHUNK_WIDTH && lz >= 0 && lz < CHUNK_DEPTH && y >= MIN_Y + 1 && y <= MAX_Y) {
          const col = columns[columnCoordsToIndex(lx, lz)]!;
          if (!rule.mountainsOnly || col.biome === 'mountains') {
            const current = getChunkBlock(chunk, lx, y, lz);
            if (isReplaceableRock(current)) {
              setChunkBlockRaw(chunk, lx, y, lz, rule.blockId);
            }
          }
        }

        // Random walk step to form natural irregular vein cluster
        const dir = rng.nextInt(0, 6);
        if (dir === 0 && lx + 1 < CHUNK_WIDTH) lx += 1;
        else if (dir === 1 && lx - 1 >= 0) lx -= 1;
        else if (dir === 2 && lz + 1 < CHUNK_DEPTH) lz += 1;
        else if (dir === 3 && lz - 1 >= 0) lz -= 1;
        else if (dir === 4 && y + 1 <= MAX_Y) y += 1;
        else if (dir === 5 && y - 1 >= MIN_Y + 4) y -= 1;
      }
    }
  }
}
