import type { WeatherKind } from '../commands/commandEngine';
import {
  MIN_Y,
  SUB_CHUNK_COUNT,
  isValidBlockY,
  isWithinWorldBorder,
  localCoordsToIndex,
  worldToChunkCoord,
  type DimensionId,
} from '../math/coords';
import { getBiomeByNumericId } from '../registry/biomes';
import {
  BLOCK_IDS,
  decodeBlockState,
  encodeBlockState,
  getBlockOpacity,
  isFlammableBlock,
  isLeavesBlock,
  isLogBlock,
  withBlockProperties,
} from '../registry/blocks';
import type { WorldStore } from './worldStore';

export const RANDOM_TICK_SPEED = 3;

const CARDINALS_3D: readonly (readonly [number, number, number])[] = [
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

function isWaterNearby(
  world: WorldStore,
  bx: number,
  by: number,
  bz: number,
  dimension: DimensionId,
): boolean {
  for (let dy = 0; dy <= 1; dy += 1) {
    for (let dz = -4; dz <= 4; dz += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        if ((world.getBlock(bx + dx, by + dy, bz + dz, dimension) & 0x3ff) === BLOCK_IDS.water) {
          return true;
        }
      }
    }
  }
  return false;
}

function hasLogWithinDistance(
  world: WorldStore,
  sx: number,
  sy: number,
  sz: number,
  dimension: DimensionId,
  maxDist = 4,
): boolean {
  const queueX = [sx];
  const queueY = [sy];
  const queueZ = [sz];
  const queueD = [0];
  const visited = new Set<string>([`${sx},${sy},${sz}`]);

  let head = 0;
  while (head < queueX.length) {
    const cx = queueX[head]!;
    const cy = queueY[head]!;
    const cz = queueZ[head]!;
    const dist = queueD[head++]!;
    if (dist >= maxDist) continue;

    for (const [ox, oy, oz] of CARDINALS_3D) {
      const nx = cx + ox;
      const ny = cy + oy;
      const nz = cz + oz;
      if (!isValidBlockY(ny) || !isWithinWorldBorder(nx, nz)) continue;
      const key = `${nx},${ny},${nz}`;
      if (visited.has(key)) continue;
      visited.add(key);

      const blk = world.getBlock(nx, ny, nz, dimension);
      if (isLogBlock(blk)) {
        return true;
      }
      if (isLeavesBlock(blk)) {
        queueX.push(nx);
        queueY.push(ny);
        queueZ.push(nz);
        queueD.push(dist + 1);
      }
    }
  }
  return false;
}

export function stepRandomTicks(
  world: WorldStore,
  centerCx: number,
  centerCz: number,
  simDistance: number,
  weather: WeatherKind,
  dimension: DimensionId,
  nextRand: () => number,
  randomTickSpeed = RANDOM_TICK_SPEED,
): void {
  const chunks = world.getLoadedChunks(dimension);
  const isRaining = weather === 'rain' || weather === 'thunder';

  for (let cIdx = 0; cIdx < chunks.length; cIdx += 1) {
    const chunk = chunks[cIdx]!;
    if (
      Math.abs(chunk.cx - centerCx) > simDistance ||
      Math.abs(chunk.cz - centerCz) > simDistance
    ) {
      continue;
    }

    const baseX = chunk.cx * 16;
    const baseZ = chunk.cz * 16;

    // Weather column pass (rain hydration, fire extinguish, cold-biome snow)
    if (isRaining && nextRand() < 0.25) {
      const lx = Math.floor(nextRand() * 16);
      const lz = Math.floor(nextRand() * 16);
      const wx = baseX + lx;
      const wz = baseZ + lz;
      const topY = chunk.heightmap[(lz << 4) | lx] ?? MIN_Y - 1;
      if (isValidBlockY(topY)) {
        const topBlk = world.getBlock(wx, topY, wz, dimension);
        const topBase = topBlk & 0x3ff;
        if (topBase === BLOCK_IDS.fire) {
          world.setBlock(wx, topY, wz, 0, dimension);
        } else if (topBase === BLOCK_IDS.farmland) {
          world.setBlock(wx, topY, wz, encodeBlockState('farmland', { moisture: 7 }), dimension);
        } else {
          const biome = getBiomeByNumericId(chunk.biomes[(lz << 4) | lx] ?? 0);
          const isCold = biome.temperature <= 0.25 || (biome.id === 'mountains' && topY >= 95);
          if (isCold && topY + 1 <= 319 && world.getBlock(wx, topY + 1, wz, dimension) === 0) {
            if (topBase !== BLOCK_IDS.water && topBase !== BLOCK_IDS.lava && topBase !== BLOCK_IDS.snow) {
              world.setBlock(wx, topY + 1, wz, BLOCK_IDS.snow, dimension);
            }
          }
        }
      }
    }

    for (let sy = 0; sy < SUB_CHUNK_COUNT; sy += 1) {
      const sub = chunk.subChunks[sy];
      if (!sub || sub.nonAirCount === 0) continue;

      const subBaseY = MIN_Y + sy * 16;
      for (let t = 0; t < randomTickSpeed; t += 1) {
        const lx = Math.floor(nextRand() * 16);
        const ly = Math.floor(nextRand() * 16);
        const lz = Math.floor(nextRand() * 16);
        const state = sub.blocks[localCoordsToIndex(lx, ly, lz)] ?? 0;
        if (state === 0) continue;

        const wx = baseX + lx;
        const wy = subBaseY + ly;
        const wz = baseZ + lz;
        processRandomBlockTick(world, wx, wy, wz, state, weather, dimension, nextRand);
      }
    }
  }
}

export function processRandomBlockTick(
  world: WorldStore,
  wx: number,
  wy: number,
  wz: number,
  state: number,
  weather: WeatherKind,
  dimension: DimensionId,
  nextRand: () => number,
): void {
  const base = state & 0x3ff;

  if (base === BLOCK_IDS.wheat) {
    const age = decodeBlockState(state).properties.age ?? 0;
    if (age < 7) {
      const below = isValidBlockY(wy - 1) ? world.getBlock(wx, wy - 1, wz, dimension) : 0;
      const moist = (below & 0x3ff) === BLOCK_IDS.farmland
        ? (decodeBlockState(below).properties.moisture ?? 0)
        : 0;
      const light = Math.max(
        world.getSkyLight(wx, wy, wz, dimension),
        world.getBlockLight(wx, wy, wz, dimension),
      );
      if (light >= 9 && (moist > 0 || nextRand() < 0.35)) {
        world.setBlock(wx, wy, wz, encodeBlockState('wheat', { age: age + 1 }), dimension);
      }
    }
    return;
  }

  if (base === BLOCK_IDS.farmland) {
    const moisture = decodeBlockState(state).properties.moisture ?? 0;
    const isRaining = weather === 'rain' || weather === 'thunder';
    const hydrated = isRaining || isWaterNearby(world, wx, wy, wz, dimension);
    if (hydrated) {
      if (moisture < 7) {
        world.setBlock(wx, wy, wz, encodeBlockState('farmland', { moisture: 7 }), dimension);
      }
    } else if (moisture > 0) {
      world.setBlock(wx, wy, wz, encodeBlockState('farmland', { moisture: moisture - 1 }), dimension);
    }
    return;
  }

  if (base === BLOCK_IDS.grass_block || base === BLOCK_IDS.mycelium) {
    const above = isValidBlockY(wy + 1) ? world.getBlock(wx, wy + 1, wz, dimension) : 0;
    const aboveOpacity = above === 0 ? 0 : getBlockOpacity(above);
    const light = Math.max(
      world.getSkyLight(wx, wy + 1, wz, dimension),
      world.getBlockLight(wx, wy + 1, wz, dimension),
    );
    if (aboveOpacity >= 2 && light < 4) {
      world.setBlock(wx, wy, wz, BLOCK_IDS.dirt, dimension);
      return;
    }
    if (light >= 9) {
      for (let attempt = 0; attempt < 4; attempt += 1) {
        const tx = wx + Math.floor(nextRand() * 3) - 1;
        const ty = wy + Math.floor(nextRand() * 5) - 3;
        const tz = wz + Math.floor(nextRand() * 3) - 1;
        if (!isValidBlockY(ty) || !isWithinWorldBorder(tx, tz)) continue;
        if (!world.hasChunk(worldToChunkCoord(tx), worldToChunkCoord(tz), dimension)) continue;
        if ((world.getBlock(tx, ty, tz, dimension) & 0x3ff) === BLOCK_IDS.dirt) {
          const tAbove = isValidBlockY(ty + 1) ? world.getBlock(tx, ty + 1, tz, dimension) : 0;
          const tOpacity = tAbove === 0 ? 0 : getBlockOpacity(tAbove);
          const tLight = Math.max(
            world.getSkyLight(tx, ty + 1, tz, dimension),
            world.getBlockLight(tx, ty + 1, tz, dimension),
          );
          if (tOpacity <= 2 && tLight >= 4) {
            world.setBlock(tx, ty, tz, base, dimension);
          }
        }
      }
    }
    return;
  }

  if (isLeavesBlock(state)) {
    const persistent = decodeBlockState(state).properties.persistent === true;
    if (!persistent && !hasLogWithinDistance(world, wx, wy, wz, dimension, 4)) {
      world.setBlock(wx, wy, wz, 0, dimension);
    }
    return;
  }

  if (base === BLOCK_IDS.ice) {
    if (world.getBlockLight(wx, wy, wz, dimension) >= 12) {
      world.setBlock(wx, wy, wz, encodeBlockState('water', { level: 0 }), dimension);
    }
    return;
  }

  if (base === BLOCK_IDS.fire) {
    const isRaining = weather === 'rain' || weather === 'thunder';
    if (isRaining && world.getSkyLight(wx, wy, wz, dimension) >= 15) {
      world.setBlock(wx, wy, wz, 0, dimension);
      return;
    }
    // Spread fire to adjacent air cells touching flammable blocks
    for (const [ox, oy, oz] of CARDINALS_3D) {
      const nx = wx + ox;
      const ny = wy + oy;
      const nz = wz + oz;
      if (!isValidBlockY(ny) || !isWithinWorldBorder(nx, nz)) continue;
      if (!world.hasChunk(worldToChunkCoord(nx), worldToChunkCoord(nz), dimension)) continue;
      const target = world.getBlock(nx, ny, nz, dimension);
      if (isFlammableBlock(target) && nextRand() < 0.35) {
        world.setBlock(nx, ny, nz, BLOCK_IDS.fire, dimension);
      }
    }
    if (nextRand() < 0.25) {
      world.setBlock(wx, wy, wz, 0, dimension);
    }
    return;
  }

  // Copper oxidation stages
  if (base === BLOCK_IDS.copper_block && nextRand() < 0.06) {
    world.setBlock(wx, wy, wz, BLOCK_IDS.exposed_copper, dimension);
  } else if (base === BLOCK_IDS.exposed_copper && nextRand() < 0.06) {
    world.setBlock(wx, wy, wz, BLOCK_IDS.weathered_copper, dimension);
  } else if (base === BLOCK_IDS.weathered_copper && nextRand() < 0.06) {
    world.setBlock(wx, wy, wz, BLOCK_IDS.oxidized_copper, dimension);
  }

  // Suppress unused import warning when withBlockProperties isn't needed directly
  void withBlockProperties;
}
