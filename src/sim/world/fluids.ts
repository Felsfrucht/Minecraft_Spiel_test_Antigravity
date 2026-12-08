import {
  MIN_Y,
  isValidBlockY,
  isWithinWorldBorder,
  worldToChunkCoord,
  type DimensionId,
  type Vec3,
} from '../math/coords';
import {
  BLOCK_IDS,
  decodeBlockState,
  encodeBlockState,
  getBlockDef,
  type BlockStateId,
} from '../registry/blocks';
import type { WorldStore } from './worldStore';

export const WATER_TICK_INTERVAL = 5;
export const LAVA_OVERWORLD_TICK_INTERVAL = 30;
export const LAVA_NETHER_TICK_INTERVAL = 10;
export const WATER_EDGE_SEARCH_DEPTH = 5;
export const FLUID_FALLING_LEVEL = 8;

const HORIZ_OFFSETS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const ALL_OFFSETS: readonly (readonly [number, number, number])[] = [
  [0, 0, 0],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
  [0, 0, 1],
  [0, 0, -1],
];

interface ScheduledFluidCell {
  dimension: DimensionId;
  x: number;
  y: number;
  z: number;
  dueTick: number;
}

function cellKey(dimension: DimensionId, x: number, y: number, z: number): string {
  return `${dimension}:${x},${y},${z}`;
}

function isWater(stateId: BlockStateId): boolean {
  return (stateId & 0x3ff) === BLOCK_IDS.water;
}

function isLava(stateId: BlockStateId): boolean {
  return (stateId & 0x3ff) === BLOCK_IDS.lava;
}

function getFluidLevel(stateId: BlockStateId): number {
  return decodeBlockState(stateId).properties.level ?? 0;
}

function canFluidReplace(stateId: BlockStateId): boolean {
  if (stateId === 0) return true;
  const def = getBlockDef(stateId);
  return def.replaceable && !def.isFluid;
}

export class FluidSimulator {
  private readonly scheduled = new Map<string, ScheduledFluidCell>();

  public clear(): void {
    this.scheduled.clear();
  }

  public getPendingCount(): number {
    return this.scheduled.size;
  }

  public scheduleNeighborhood(
    world: WorldStore,
    x: number,
    y: number,
    z: number,
    dimension: DimensionId,
    currentTick: number,
  ): void {
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bz = Math.floor(z);

    for (const [ox, oy, oz] of ALL_OFFSETS) {
      const nx = bx + ox;
      const ny = by + oy;
      const nz = bz + oz;
      if (!isValidBlockY(ny) || !isWithinWorldBorder(nx, nz)) continue;

      const block = world.getBlock(nx, ny, nz, dimension);
      if (isWater(block)) {
        this.enqueue(dimension, nx, ny, nz, currentTick + WATER_TICK_INTERVAL);
      } else if (isLava(block)) {
        const delay =
          dimension === 'nether' ? LAVA_NETHER_TICK_INTERVAL : LAVA_OVERWORLD_TICK_INTERVAL;
        this.enqueue(dimension, nx, ny, nz, currentTick + delay);
      } else if (oy === 0 && (block === 0 || canFluidReplace(block))) {
        // Also check if an adjacent water source pair could form an infinite source here
        this.enqueue(dimension, nx, ny, nz, currentTick + WATER_TICK_INTERVAL);
      }
    }
  }

  private enqueue(
    dimension: DimensionId,
    x: number,
    y: number,
    z: number,
    dueTick: number,
  ): void {
    const key = cellKey(dimension, x, y, z);
    const existing = this.scheduled.get(key);
    if (!existing || dueTick < existing.dueTick) {
      this.scheduled.set(key, { dimension, x, y, z, dueTick });
    }
  }

  public stepTick(
    world: WorldStore,
    currentTick: number,
    playerCx: number,
    playerCz: number,
    simDistance: number,
    dimension: DimensionId,
    maxUpdatesPerTick = 512,
  ): void {
    if (this.scheduled.size === 0) return;

    const due: ScheduledFluidCell[] = [];
    for (const [key, cell] of this.scheduled.entries()) {
      if (cell.dimension !== dimension) continue;
      if (cell.dueTick > currentTick) continue;
      const cx = worldToChunkCoord(cell.x);
      const cz = worldToChunkCoord(cell.z);
      if (Math.abs(cx - playerCx) > simDistance || Math.abs(cz - playerCz) > simDistance) {
        continue;
      }
      this.scheduled.delete(key);
      due.push(cell);
      if (due.length >= maxUpdatesPerTick) {
        break;
      }
    }

    for (let i = 0; i < due.length; i += 1) {
      const cell = due[i]!;
      this.processCell(world, cell.x, cell.y, cell.z, cell.dimension, currentTick);
    }
  }

  private processCell(
    world: WorldStore,
    x: number,
    y: number,
    z: number,
    dimension: DimensionId,
    currentTick: number,
  ): void {
    const state = world.getBlock(x, y, z, dimension);

    // Check infinite water source formation on air/flowing water cells
    if (state === 0 || canFluidReplace(state) || (isWater(state) && getFluidLevel(state) > 0)) {
      if (this.tryFormInfiniteWaterSource(world, x, y, z, dimension)) {
        this.scheduleNeighborhood(world, x, y, z, dimension, currentTick);
        return;
      }
    }

    if (isWater(state)) {
      this.stepFluidCell(world, x, y, z, dimension, currentTick, 'water', state);
    } else if (isLava(state)) {
      this.stepFluidCell(world, x, y, z, dimension, currentTick, 'lava', state);
    }
  }

  private tryFormInfiniteWaterSource(
    world: WorldStore,
    x: number,
    y: number,
    z: number,
    dimension: DimensionId,
  ): boolean {
    if (y <= MIN_Y) return false;
    const below = world.getBlock(x, y - 1, z, dimension);
    const supportedBelow =
      below !== 0 && (getBlockDef(below).solid || isWater(below));
    if (!supportedBelow) {
      return false;
    }

    let sourceNeighbors = 0;
    for (const [ox, oz] of HORIZ_OFFSETS) {
      const n = world.getBlock(x + ox, y, z + oz, dimension);
      if (isWater(n) && getFluidLevel(n) === 0) {
        sourceNeighbors += 1;
      }
    }
    if (sourceNeighbors >= 2) {
      return world.setBlock(x, y, z, encodeBlockState('water', { level: 0 }), dimension);
    }
    return false;
  }

  private stepFluidCell(
    world: WorldStore,
    x: number,
    y: number,
    z: number,
    dimension: DimensionId,
    currentTick: number,
    kind: 'water' | 'lava',
    state: BlockStateId,
  ): void {
    const level = getFluidLevel(state);
    const isSource = level === 0;
    const isFalling = level === FLUID_FALLING_LEVEL;
    const stepCost = kind === 'lava' && dimension !== 'nether' ? 2 : 1;
    const maxLevel = 7;

    // 1. Non-source decay check: must have an adjacent feeder with strictly lower level (or same fluid above)
    if (!isSource) {
      const above = isValidBlockY(y + 1) ? world.getBlock(x, y + 1, z, dimension) : 0;
      const fedFromAbove = kind === 'water' ? isWater(above) : isLava(above);
      let minNeighborEff = 99;
      for (const [ox, oz] of HORIZ_OFFSETS) {
        const n = world.getBlock(x + ox, y, z + oz, dimension);
        if ((kind === 'water' && isWater(n)) || (kind === 'lava' && isLava(n))) {
          const nLvl = getFluidLevel(n);
          const eff = nLvl === FLUID_FALLING_LEVEL ? 0 : nLvl;
          if (eff < minNeighborEff) {
            minNeighborEff = eff;
          }
        }
      }

      if (fedFromAbove) {
        if (!isFalling) {
          world.setBlock(x, y, z, encodeBlockState(kind, { level: FLUID_FALLING_LEVEL }), dimension);
          this.scheduleNeighborhood(world, x, y, z, dimension, currentTick);
          return;
        }
      } else {
        const expectedLevel = minNeighborEff + stepCost;
        if (expectedLevel > maxLevel) {
          world.setBlock(x, y, z, 0, dimension);
          this.scheduleNeighborhood(world, x, y, z, dimension, currentTick);
          return;
        }
        if (expectedLevel !== level) {
          world.setBlock(x, y, z, encodeBlockState(kind, { level: expectedLevel }), dimension);
          this.scheduleNeighborhood(world, x, y, z, dimension, currentTick);
          return;
        }
      }
    }

    // 2. Flow downward first
    if (isValidBlockY(y - 1)) {
      const below = world.getBlock(x, y - 1, z, dimension);
      if (kind === 'water' && isLava(below)) {
        const resultBlock =
          getFluidLevel(below) === 0 ? BLOCK_IDS.obsidian : BLOCK_IDS.cobblestone;
        if (world.setBlock(x, y - 1, z, resultBlock, dimension)) {
          this.scheduleNeighborhood(world, x, y - 1, z, dimension, currentTick);
        }
        return;
      }
      if (kind === 'lava' && isWater(below)) {
        // Spec §4: Lava flowing from above into water creates Smooth Stone
        if (world.setBlock(x, y - 1, z, BLOCK_IDS.smooth_stone, dimension)) {
          this.scheduleNeighborhood(world, x, y - 1, z, dimension, currentTick);
        }
        return;
      }
      if (canFluidReplace(below)) {
        if (
          world.setBlock(
            x,
            y - 1,
            z,
            encodeBlockState(kind, { level: FLUID_FALLING_LEVEL }),
            dimension,
          )
        ) {
          this.scheduleNeighborhood(world, x, y - 1, z, dimension, currentTick);
        }
        if (!isSource) {
          return;
        }
      } else if (
        ((kind === 'water' && isWater(below)) || (kind === 'lava' && isLava(below))) &&
        !isSource
      ) {
        // Flowing straight through existing downward fluid without spreading out unless blocked
        if (getFluidLevel(below) !== FLUID_FALLING_LEVEL && getFluidLevel(below) !== 0) {
          world.setBlock(
            x,
            y - 1,
            z,
            encodeBlockState(kind, { level: FLUID_FALLING_LEVEL }),
            dimension,
          );
          this.scheduleNeighborhood(world, x, y - 1, z, dimension, currentTick);
        }
        return;
      }
    }

    // 3. Horizontal spread
    const currentEffective = isFalling ? 0 : level;
    const nextLevel = currentEffective + stepCost;
    if (nextLevel > maxLevel) {
      return;
    }

    const dirs =
      kind === 'water'
        ? this.findShortestDropoffDirections(world, x, y, z, dimension)
        : HORIZ_OFFSETS;

    for (const [ox, oz] of dirs) {
      const nx = x + ox;
      const nz = z + oz;
      if (!isWithinWorldBorder(nx, nz)) continue;
      if (!world.hasChunk(worldToChunkCoord(nx), worldToChunkCoord(nz), dimension)) continue;

      const target = world.getBlock(nx, y, nz, dimension);
      if (kind === 'water' && isLava(target)) {
        const resultBlock =
          getFluidLevel(target) === 0 ? BLOCK_IDS.obsidian : BLOCK_IDS.cobblestone;
        if (world.setBlock(nx, y, nz, resultBlock, dimension)) {
          this.scheduleNeighborhood(world, nx, y, nz, dimension, currentTick);
        }
        continue;
      }
      if (kind === 'lava' && isWater(target)) {
        const resultBlock =
          getFluidLevel(target) === 0 ? BLOCK_IDS.cobblestone : BLOCK_IDS.cobblestone;
        if (world.setBlock(nx, y, nz, resultBlock, dimension)) {
          this.scheduleNeighborhood(world, nx, y, nz, dimension, currentTick);
        }
        continue;
      }

      const targetIsSame =
        (kind === 'water' && isWater(target)) || (kind === 'lava' && isLava(target));
      const targetLvl = targetIsSame ? getFluidLevel(target) : 99;
      if (
        canFluidReplace(target) ||
        (targetIsSame && targetLvl !== 0 && targetLvl !== FLUID_FALLING_LEVEL && nextLevel < targetLvl)
      ) {
        if (world.setBlock(nx, y, nz, encodeBlockState(kind, { level: nextLevel }), dimension)) {
          this.scheduleNeighborhood(world, nx, y, nz, dimension, currentTick);
        }
      }
    }
  }

  /**
   * 5-block BFS edge search for water drop-offs (Master Prompt §4).
   */
  private findShortestDropoffDirections(
    world: WorldStore,
    sx: number,
    sy: number,
    sz: number,
    dimension: DimensionId,
  ): readonly (readonly [number, number])[] {
    let bestDist = WATER_EDGE_SEARCH_DEPTH + 1;
    const bestDirs = new Set<number>();

    const queueX: number[] = [];
    const queueZ: number[] = [];
    const queueDist: number[] = [];
    const queueFirstDir: number[] = [];
    const visited = new Set<string>();
    visited.add(`${sx},${sz}`);

    for (let d = 0; d < 4; d += 1) {
      const [ox, oz] = HORIZ_OFFSETS[d]!;
      const nx = sx + ox;
      const nz = sz + oz;
      if (!isWithinWorldBorder(nx, nz)) continue;
      const blk = world.getBlock(nx, sy, nz, dimension);
      if (!canFluidReplace(blk) && !isWater(blk)) continue;

      if (isValidBlockY(sy - 1)) {
        const below = world.getBlock(nx, sy - 1, nz, dimension);
        if (canFluidReplace(below) || isWater(below)) {
          if (1 < bestDist) {
            bestDist = 1;
            bestDirs.clear();
          }
          bestDirs.add(d);
          continue;
        }
      }

      visited.add(`${nx},${nz}`);
      queueX.push(nx);
      queueZ.push(nz);
      queueDist.push(1);
      queueFirstDir.push(d);
    }

    let head = 0;
    while (head < queueX.length) {
      const cx = queueX[head]!;
      const cz = queueZ[head]!;
      const dist = queueDist[head]!;
      const firstDir = queueFirstDir[head++]!;

      if (dist >= bestDist || dist >= WATER_EDGE_SEARCH_DEPTH) {
        continue;
      }

      for (let d = 0; d < 4; d += 1) {
        const [ox, oz] = HORIZ_OFFSETS[d]!;
        const nx = cx + ox;
        const nz = cz + oz;
        const key = `${nx},${nz}`;
        if (visited.has(key) || !isWithinWorldBorder(nx, nz)) continue;
        visited.add(key);

        const blk = world.getBlock(nx, sy, nz, dimension);
        if (!canFluidReplace(blk) && !isWater(blk)) continue;

        const nextDist = dist + 1;
        if (isValidBlockY(sy - 1)) {
          const below = world.getBlock(nx, sy - 1, nz, dimension);
          if (canFluidReplace(below) || isWater(below)) {
            if (nextDist < bestDist) {
              bestDist = nextDist;
              bestDirs.clear();
            }
            if (nextDist === bestDist) {
              bestDirs.add(firstDir);
            }
            continue;
          }
        }

        if (nextDist < WATER_EDGE_SEARCH_DEPTH) {
          queueX.push(nx);
          queueZ.push(nz);
          queueDist.push(nextDist);
          queueFirstDir.push(firstDir);
        }
      }
    }

    if (bestDirs.size === 0) {
      return HORIZ_OFFSETS;
    }
    const out: (readonly [number, number])[] = [];
    for (const idx of bestDirs) {
      out.push(HORIZ_OFFSETS[idx]!);
    }
    return out;
  }
}

export function getFluidFlowVectorAt(
  world: WorldStore,
  bx: number,
  by: number,
  bz: number,
  dimension: DimensionId,
): Vec3 {
  const center = world.getBlock(bx, by, bz, dimension);
  if (!isWater(center) && !isLava(center)) {
    return { x: 0, y: 0, z: 0 };
  }
  const cLvl = getFluidLevel(center);
  const cEff = cLvl === FLUID_FALLING_LEVEL ? 0 : cLvl;
  const wantWater = isWater(center);

  let fx = 0;
  let fz = 0;
  for (const [ox, oz] of HORIZ_OFFSETS) {
    const n = world.getBlock(bx + ox, by, bz + oz, dimension);
    if ((wantWater && isWater(n)) || (!wantWater && isLava(n))) {
      const nLvl = getFluidLevel(n);
      const nEff = nLvl === FLUID_FALLING_LEVEL ? 0 : nLvl;
      const diff = nEff - cEff;
      if (diff !== 0) {
        fx += ox * diff;
        fz += oz * diff;
      }
    }
  }
  const len = Math.hypot(fx, fz);
  if (len < 1e-6) {
    return { x: 0, y: 0, z: 0 };
  }
  return { x: fx / len, y: 0, z: fz / len };
}

export function getBubbleColumnMode(
  world: WorldStore,
  bx: number,
  by: number,
  bz: number,
  dimension: DimensionId,
): 'up' | 'down' | null {
  const current = world.getBlock(bx, by, bz, dimension);
  if (!isWater(current)) {
    return null;
  }
  for (let dy = 1; dy <= 32; dy += 1) {
    const y = by - dy;
    if (!isValidBlockY(y)) break;
    const b = world.getBlock(bx, y, bz, dimension);
    if (isWater(b)) {
      continue;
    }
    const base = b & 0x3ff;
    if (base === BLOCK_IDS.soul_sand) {
      return 'up';
    }
    if (base === BLOCK_IDS.magma_block) {
      return 'down';
    }
    break;
  }
  return null;
}
