import {
  MIN_Y,
  isValidBlockY,
  isWithinWorldBorder,
  type DimensionId,
  type Vec3,
} from '../math/coords';
import {
  BLOCK_IDS,
  getBlockDef,
  isGravityBlock,
  type BlockStateId,
} from '../registry/blocks';
import type { WorldStore } from './worldStore';

export interface FallingBlockEntity {
  readonly id: string;
  readonly kind: 'falling_block';
  readonly blockStateId: BlockStateId;
  readonly dimension: DimensionId;
  pos: Vec3;
  vel: Vec3;
  fallTimeTicks: number;
}

export interface GravityDropEvent {
  type: 'itemDrop';
  itemId: string;
  count: number;
  x: number;
  y: number;
  z: number;
}

export class GravitySystem {
  private nextEntityId = 1;
  private readonly entities: FallingBlockEntity[] = [];
  private readonly pendingChecks = new Set<string>();

  public clear(): void {
    this.entities.length = 0;
    this.pendingChecks.clear();
  }

  public getEntities(dimension?: DimensionId): readonly FallingBlockEntity[] {
    if (!dimension) return this.entities;
    return this.entities.filter((e) => e.dimension === dimension);
  }

  public scheduleColumnCheck(
    x: number,
    y: number,
    z: number,
    dimension: DimensionId,
  ): void {
    const bx = Math.floor(x);
    const by = Math.floor(y);
    const bz = Math.floor(z);
    if (!isWithinWorldBorder(bx, bz)) return;

    // Schedule this block and vertical chain above it
    for (let offset = 0; offset <= 16; offset += 1) {
      const cy = by + offset;
      if (!isValidBlockY(cy)) break;
      this.pendingChecks.add(`${dimension}:${bx},${cy},${bz}`);
    }
  }

  public stepTick(
    world: WorldStore,
    dimension: DimensionId,
  ): GravityDropEvent[] {
    const events: GravityDropEvent[] = [];

    // 1. Convert unsupported gravity blocks into falling block entities
    if (this.pendingChecks.size > 0) {
      const keys = [...this.pendingChecks];
      this.pendingChecks.clear();

      for (const key of keys) {
        const colon = key.indexOf(':');
        const dim = key.slice(0, colon) as DimensionId;
        if (dim !== dimension) {
          this.pendingChecks.add(key);
          continue;
        }
        const parts = key.slice(colon + 1).split(',');
        const bx = Number(parts[0]);
        const by = Number(parts[1]);
        const bz = Number(parts[2]);

        const state = world.getBlock(bx, by, bz, dimension);
        if (state === 0 || !isGravityBlock(state)) continue;

        if (this.isUnsupportedAt(world, bx, by, bz, dimension)) {
          world.setBlock(bx, by, bz, 0, dimension);
          this.entities.push({
            id: `fb_${this.nextEntityId++}`,
            kind: 'falling_block',
            blockStateId: state,
            dimension,
            pos: { x: bx + 0.5, y: by, z: bz + 0.5 },
            vel: { x: 0, y: 0, z: 0 },
            fallTimeTicks: 0,
          });
          this.scheduleColumnCheck(bx, by + 1, bz, dimension);
        }
      }
    }

    // 2. Integrate active falling block entities
    for (let i = this.entities.length - 1; i >= 0; i -= 1) {
      const ent = this.entities[i]!;
      if (ent.dimension !== dimension) continue;

      ent.fallTimeTicks += 1;
      ent.vel.y = (ent.vel.y - 0.04) * 0.98;
      ent.pos.y += ent.vel.y;

      const bx = Math.floor(ent.pos.x);
      const bz = Math.floor(ent.pos.z);

      if (ent.pos.y < MIN_Y) {
        this.entities.splice(i, 1);
        continue;
      }

      const cellY = Math.floor(ent.pos.y);
      const currentBlock = world.getBlock(bx, cellY, bz, dimension);
      const currentDef = getBlockDef(currentBlock);

      // Penetrated into a solid floor block -> snap back onto cellY + 1
      if (currentBlock !== 0 && currentDef.solid) {
        const landY = cellY + 1;
        const atLand = isValidBlockY(landY) ? world.getBlock(bx, landY, bz, dimension) : 0;
        const landDef = getBlockDef(atLand);
        if (atLand === 0 || landDef.isFluid || landDef.replaceable) {
          world.setBlock(bx, landY, bz, ent.blockStateId, dimension);
        } else {
          const blockDef = getBlockDef(ent.blockStateId);
          events.push({
            type: 'itemDrop',
            itemId: blockDef.id,
            count: 1,
            x: ent.pos.x,
            y: landY + 0.25,
            z: ent.pos.z,
          });
        }
        this.entities.splice(i, 1);
        continue;
      }

      // Landing on a non-solid obstacle (like a torch or poppy) breaks the falling block into an item drop
      if (currentBlock !== 0 && !currentDef.isFluid && !currentDef.replaceable) {
        const blockDef = getBlockDef(ent.blockStateId);
        events.push({
          type: 'itemDrop',
          itemId: blockDef.id,
          count: 1,
          x: ent.pos.x,
          y: ent.pos.y + 0.25,
          z: ent.pos.z,
        });
        this.entities.splice(i, 1);
        continue;
      }

      const belowY = cellY - 1;
      const belowBlock = isValidBlockY(belowY) ? world.getBlock(bx, belowY, bz, dimension) : BLOCK_IDS.bedrock;
      const belowDef = getBlockDef(belowBlock);

      // If below block is solid, land onto cellY once ent.pos.y <= cellY + 0.05
      if (belowBlock !== 0 && belowDef.solid && ent.pos.y <= cellY + 0.05) {
        if (currentBlock === 0 || currentDef.isFluid || currentDef.replaceable) {
          world.setBlock(bx, cellY, bz, ent.blockStateId, dimension);
        } else {
          const blockDef = getBlockDef(ent.blockStateId);
          events.push({
            type: 'itemDrop',
            itemId: blockDef.id,
            count: 1,
            x: ent.pos.x,
            y: cellY + 0.25,
            z: ent.pos.z,
          });
        }
        this.entities.splice(i, 1);
      } else if (ent.fallTimeTicks > 600) {
        this.entities.splice(i, 1);
      }
    }

    return events;
  }

  private isUnsupportedAt(
    world: WorldStore,
    bx: number,
    by: number,
    bz: number,
    dimension: DimensionId,
  ): boolean {
    if (by <= MIN_Y) return false;
    const below = world.getBlock(bx, by - 1, bz, dimension);
    if (below === 0) return true;
    const def = getBlockDef(below);
    return def.isFluid || def.replaceable || !def.solid;
  }
}
