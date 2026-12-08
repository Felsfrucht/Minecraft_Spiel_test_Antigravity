import { boxesOverlap, createBoxFromBottomCenter } from '../math/aabb';
import {
  MAX_Y,
  MIN_Y,
  getCardinalDirection,
  getLookDirection,
  isValidBlockY,
  isWithinWorldBorder,
  type CardinalDirection,
} from '../math/coords';
import { raycastVoxels, type VoxelRaycastHit } from '../math/raycast';
import {
  BLOCK_IDS,
  computeBlockDrops,
  decodeBlockState,
  encodeBlockState,
  getBlockCollisionBoxes,
  getBlockDef,
  isLeavesBlock,
  withBlockProperties,
  type BlockStateId,
  type SoundGroup,
} from '../registry/blocks';
import { getItemDef, type ItemStack } from '../registry/items';
import type { WorldStore } from '../world/worldStore';
import type { PlayerInputTick, PlayerState } from './playerState';

export const SURVIVAL_BLOCK_REACH = 4.5;
export const CREATIVE_BLOCK_REACH = 5.0;
export const ENTITY_REACH = 3.0;
export const CREATIVE_BREAK_COOLDOWN_TICKS = 5;
export const PLACE_COOLDOWN_TICKS = 4;

export type InteractionEvent =
  | {
      type: 'blockMine';
      blockId: BlockStateId;
      soundGroup: SoundGroup;
      x: number;
      y: number;
      z: number;
      progress: number;
    }
  | {
      type: 'blockBreak';
      blockId: BlockStateId;
      soundGroup: SoundGroup;
      x: number;
      y: number;
      z: number;
      drops?: readonly { itemId: string; count: number }[];
    }
  | {
      type: 'blockPlace';
      blockId: BlockStateId;
      soundGroup: SoundGroup;
      x: number;
      y: number;
      z: number;
    }
  | {
      type: 'blockInteract';
      blockId: BlockStateId;
      x: number;
      y: number;
      z: number;
      open?: boolean;
      container?: 'crafting' | 'chest';
    };

export function getBlockReachForMode(gameMode: PlayerState['gameMode']): number {
  return gameMode === 'creative' ? CREATIVE_BLOCK_REACH : SURVIVAL_BLOCK_REACH;
}

export function raycastPlayerTarget(
  player: PlayerState,
  world: WorldStore,
): VoxelRaycastHit | null {
  if (player.gameMode === 'spectator') {
    return null;
  }
  const reach = getBlockReachForMode(player.gameMode);
  const origin = {
    x: player.pos.x,
    y: player.pos.y + player.eyeHeight,
    z: player.pos.z,
  };
  const dir = getLookDirection(player.yaw, player.pitch);
  return raycastVoxels(origin, dir, reach, (bx, by, bz) => {
    const blockId = world.getBlock(bx, by, bz, player.dimension);
    if (blockId === 0) {
      return null;
    }
    const boxes = world.getBlockSelectionBoxes(bx, by, bz, player.dimension);
    if (boxes.length === 0) {
      return null;
    }
    return { blockId, boxes };
  });
}

function oppositeCardinal(dir: CardinalDirection): CardinalDirection {
  switch (dir) {
    case 'north':
      return 'south';
    case 'south':
      return 'north';
    case 'east':
      return 'west';
    case 'west':
      return 'east';
  }
}

function normalToCardinal(normal: [number, number, number], fallback: CardinalDirection): CardinalDirection {
  if (normal[2] === -1) return 'north';
  if (normal[2] === 1) return 'south';
  if (normal[0] === 1) return 'east';
  if (normal[0] === -1) return 'west';
  return fallback;
}

function computeBreakTicks(
  player: PlayerState,
  blockId: BlockStateId,
): number {
  const def = getBlockDef(blockId);
  if (def.hardness < 0) {
    return Number.POSITIVE_INFINITY;
  }
  if (def.hardness === 0) {
    return 1;
  }

  const heldStack = player.hotbar[player.selectedSlot];
  const heldItem = heldStack ? getItemDef(heldStack.itemId) : undefined;
  let speed = 1.0;
  let canHarvest = def.minToolTier <= 0;

  if (heldItem && heldItem.toolCategory && heldItem.toolCategory === def.preferredTool) {
    speed = heldItem.miningSpeed ?? 1.0;
    if ((heldItem.toolTier ?? 0) >= def.minToolTier) {
      canHarvest = true;
    }
  }

  let penalty = 1.0;
  if (!player.onGround && !player.flying) {
    penalty *= 5.0;
  }
  if (player.inWater) {
    penalty *= 5.0;
  }

  const seconds = (def.hardness * (canHarvest ? 1.5 : 5.0) * penalty) / speed;
  return Math.max(1, Math.ceil(seconds * 20));
}

function breakBlockWithPairedParts(
  world: WorldStore,
  bx: number,
  by: number,
  bz: number,
  blockId: BlockStateId,
  dimension: PlayerState['dimension'],
): void {
  const { block, properties } = decodeBlockState(blockId);
  world.setBlock(bx, by, bz, 0, dimension);

  if (block.id === 'oak_door') {
    const partnerY = properties.doorHalf === 'upper' ? by - 1 : by + 1;
    if (isValidBlockY(partnerY)) {
      const partnerId = world.getBlock(bx, partnerY, bz, dimension);
      if ((partnerId & 0x3ff) === BLOCK_IDS.oak_door) {
        world.setBlock(bx, partnerY, bz, 0, dimension);
      }
    }
  }
}

function toggleDoorAt(
  world: WorldStore,
  bx: number,
  by: number,
  bz: number,
  blockId: BlockStateId,
  dimension: PlayerState['dimension'],
): boolean {
  const { properties } = decodeBlockState(blockId);
  const nextOpen = !properties.open;
  world.setBlock(bx, by, bz, withBlockProperties(blockId, { open: nextOpen }), dimension);

  const partnerY = properties.doorHalf === 'upper' ? by - 1 : by + 1;
  if (isValidBlockY(partnerY)) {
    const partnerId = world.getBlock(bx, partnerY, bz, dimension);
    if ((partnerId & 0x3ff) === BLOCK_IDS.oak_door) {
      world.setBlock(
        bx,
        partnerY,
        bz,
        withBlockProperties(partnerId, { open: nextOpen }),
        dimension,
      );
    }
  }
  return nextOpen;
}

function giveDropsToPlayer(
  player: PlayerState,
  drops: readonly { itemId: string; count: number }[],
): void {
  for (const drop of drops) {
    const def = getItemDef(drop.itemId);
    if (!def) continue;
    let remaining = drop.count;
    const fill = (slots: (ItemStack | null)[]): void => {
      for (let i = 0; i < slots.length && remaining > 0; i += 1) {
        const s = slots[i];
        if (s && s.itemId === def.id && s.count < def.maxStack) {
          const add = Math.min(def.maxStack - s.count, remaining);
          s.count += add;
          remaining -= add;
        }
      }
      for (let i = 0; i < slots.length && remaining > 0; i += 1) {
        if (slots[i] === null) {
          const add = Math.min(def.maxStack, remaining);
          slots[i] = {
            itemId: def.id,
            count: add,
            ...(def.maxDurability !== undefined ? { durability: def.maxDurability } : {}),
          };
          remaining -= add;
        }
      }
    };
    fill(player.hotbar);
    if (remaining > 0) {
      fill(player.inventory);
    }
  }
}

export function stepPlayerInteraction(
  player: PlayerState,
  input: PlayerInputTick,
  world: WorldStore,
): { targetBlock: VoxelRaycastHit | null; events: InteractionEvent[] } {
  const events: InteractionEvent[] = [];

  if (
    input.selectedSlot !== undefined &&
    Number.isInteger(input.selectedSlot) &&
    input.selectedSlot >= 0 &&
    input.selectedSlot <= 8
  ) {
    player.selectedSlot = input.selectedSlot;
  }

  if (player.breakCooldownTicks > 0) {
    player.breakCooldownTicks -= 1;
  }
  if (player.placeCooldownTicks > 0) {
    player.placeCooldownTicks -= 1;
  }

  const slotChanged = player.selectedSlot !== player.lastSelectedSlot;
  player.lastSelectedSlot = player.selectedSlot;
  if (slotChanged) {
    player.breakTarget = null;
    player.breakProgress = 0;
  }

  if (player.gameMode === 'spectator') {
    player.breakTarget = null;
    player.breakProgress = 0;
    player.wasPrimaryAction = input.primaryAction;
    player.wasSecondaryAction = input.secondaryAction;
    return { targetBlock: null, events };
  }

  let targetBlock = raycastPlayerTarget(player, world);

  // 1. Primary action (mining / breaking)
  const primaryRising = input.primaryAction && !player.wasPrimaryAction;
  if (!input.primaryAction || targetBlock === null || player.gameMode === 'adventure') {
    player.breakTarget = null;
    player.breakProgress = 0;
    player.mineSoundCounter = 0;
  } else {
    const sameTarget =
      player.breakTarget !== null &&
      player.breakTarget.x === targetBlock.blockX &&
      player.breakTarget.y === targetBlock.blockY &&
      player.breakTarget.z === targetBlock.blockZ;

    if (!sameTarget) {
      player.breakTarget = {
        x: targetBlock.blockX,
        y: targetBlock.blockY,
        z: targetBlock.blockZ,
      };
      player.breakProgress = 0;
      player.mineSoundCounter = 0;
    }

    const bx = targetBlock.blockX;
    const by = targetBlock.blockY;
    const bz = targetBlock.blockZ;
    const blockId = targetBlock.blockId;
    const def = getBlockDef(blockId);

    if (player.gameMode === 'creative') {
      if (primaryRising || player.breakCooldownTicks <= 0) {
        breakBlockWithPairedParts(world, bx, by, bz, blockId, player.dimension);
        events.push({
          type: 'blockBreak',
          blockId,
          soundGroup: def.soundGroup,
          x: bx,
          y: by,
          z: bz,
        });
        player.breakCooldownTicks = CREATIVE_BREAK_COOLDOWN_TICKS;
        player.breakTarget = null;
        player.breakProgress = 0;
        targetBlock = raycastPlayerTarget(player, world);
      }
    } else {
      const breakTicks = computeBreakTicks(player, blockId);
      if (Number.isFinite(breakTicks)) {
        player.breakProgress = Math.min(1, player.breakProgress + 1 / breakTicks);
        if (player.breakProgress >= 1 - 1e-6) {
          const heldStack = player.hotbar[player.selectedSlot];
          const heldDef = heldStack ? getItemDef(heldStack.itemId) : undefined;
          const drops = computeBlockDrops(
            blockId,
            heldDef?.toolTier ?? 0,
            heldDef?.toolCategory,
          );
          breakBlockWithPairedParts(world, bx, by, bz, blockId, player.dimension);
          if (drops.length > 0) {
            giveDropsToPlayer(player, drops);
          }
          events.push({
            type: 'blockBreak',
            blockId,
            soundGroup: def.soundGroup,
            x: bx,
            y: by,
            z: bz,
            drops,
          });
          player.breakTarget = null;
          player.breakProgress = 0;
          player.mineSoundCounter = 0;
          targetBlock = raycastPlayerTarget(player, world);
        } else {
          if (player.mineSoundCounter % 4 === 0) {
            events.push({
              type: 'blockMine',
              blockId,
              soundGroup: def.soundGroup,
              x: bx,
              y: by,
              z: bz,
              progress: player.breakProgress,
            });
          }
          player.mineSoundCounter += 1;
        }
      } else {
        player.breakProgress = 0;
      }
    }
  }

  // 2. Secondary action (interact / place block)
  const secondaryRising = input.secondaryAction && !player.wasSecondaryAction;
  const secondaryTriggered =
    input.secondaryAction && (secondaryRising || player.placeCooldownTicks <= 0);

  if (secondaryTriggered && targetBlock !== null) {
    const bx = targetBlock.blockX;
    const by = targetBlock.blockY;
    const bz = targetBlock.blockZ;
    const hitId = targetBlock.blockId;
    const hitDecoded = decodeBlockState(hitId);
    const hitDef = hitDecoded.block;

    if (!input.sneak && hitDef.interactive) {
      if (hitDef.id === 'oak_door') {
        const nextOpen = toggleDoorAt(world, bx, by, bz, hitId, player.dimension);
        events.push({
          type: 'blockInteract',
          blockId: hitId,
          x: bx,
          y: by,
          z: bz,
          open: nextOpen,
        });
        player.placeCooldownTicks = PLACE_COOLDOWN_TICKS;
      } else if (hitDef.containerKind) {
        events.push({
          type: 'blockInteract',
          blockId: hitId,
          x: bx,
          y: by,
          z: bz,
          container: hitDef.containerKind,
        });
        player.placeCooldownTicks = PLACE_COOLDOWN_TICKS;
      }
    } else if (player.gameMode !== 'adventure') {
      const heldStack = player.hotbar[player.selectedSlot];
      const heldDef = heldStack ? getItemDef(heldStack.itemId) : undefined;

      // Hoe tilling grass/dirt into farmland when above block is air
      if (
        heldStack &&
        heldDef &&
        heldDef.toolCategory === 'hoe' &&
        (hitDef.id === 'grass_block' || hitDef.id === 'dirt') &&
        by + 1 <= MAX_Y &&
        world.getBlock(bx, by + 1, bz, player.dimension) === 0
      ) {
        const farmlandState = encodeBlockState('farmland', { moisture: 0 });
        world.setBlock(bx, by, bz, farmlandState, player.dimension);
        events.push({
          type: 'blockPlace',
          blockId: farmlandState,
          soundGroup: 'grass',
          x: bx,
          y: by,
          z: bz,
        });
        player.placeCooldownTicks = PLACE_COOLDOWN_TICKS;
      } else if (heldStack && heldStack.count > 0 && heldDef && heldDef.id === 'bucket') {
        // Empty bucket picks up adjacent water/lava source in front of target face
        const [nx, ny, nz] = targetBlock.faceNormal;
        const fx = bx + nx;
        const fy = by + ny;
        const fz = bz + nz;
        if (isValidBlockY(fy) && isWithinWorldBorder(fx, fz)) {
          const adj = world.getBlock(fx, fy, fz, player.dimension);
          const adjDecoded = decodeBlockState(adj);
          if (
            (adjDecoded.block.id === 'water' || adjDecoded.block.id === 'lava') &&
            (adjDecoded.properties.level ?? 0) === 0
          ) {
            world.setBlock(fx, fy, fz, 0, player.dimension);
            const filledId = adjDecoded.block.id === 'lava' ? 'lava_bucket' : 'water_bucket';
            if (player.gameMode !== 'creative') {
              if (heldStack.count === 1) {
                player.hotbar[player.selectedSlot] = { itemId: filledId, count: 1 };
              } else {
                heldStack.count -= 1;
                giveDropsToPlayer(player, [{ itemId: filledId, count: 1 }]);
              }
            }
            player.placeCooldownTicks = PLACE_COOLDOWN_TICKS;
          }
        }
      } else if (heldStack && heldStack.count > 0 && heldDef && heldDef.placesBlock !== undefined) {
        const placeBaseId = heldDef.placesBlock;
        const placeDef = getBlockDef(placeBaseId);
        const [nx, ny, nz] = targetBlock.faceNormal;
        const playerBox = createBoxFromBottomCenter(
          player.pos.x,
          player.pos.y,
          player.pos.z,
          player.hitboxWidth,
          player.hitboxHeight,
        );

        // Slab merge onto existing matching half slab
        let mergedOrWaterlogged = false;
        if (
          placeDef.shape === 'slab' &&
          hitDef.id === placeDef.id &&
          ((ny === 1 && hitDecoded.properties.half === 'bottom') ||
            (ny === -1 && hitDecoded.properties.half === 'top'))
        ) {
          const doubleState = encodeBlockState(placeDef.baseId, { half: 'double' });
          const doubleBox = createBoxFromBottomCenter(bx + 0.5, by, bz + 0.5, 1, 1);
          if (!boxesOverlap(playerBox, doubleBox, 1e-6)) {
            world.setBlock(bx, by, bz, doubleState, player.dimension);
            events.push({
              type: 'blockPlace',
              blockId: doubleState,
              soundGroup: placeDef.soundGroup,
              x: bx,
              y: by,
              z: bz,
            });
            if (player.gameMode !== 'creative') {
              heldStack.count -= 1;
              if (heldStack.count <= 0) {
                player.hotbar[player.selectedSlot] = null;
              }
            }
            player.placeCooldownTicks = PLACE_COOLDOWN_TICKS;
            mergedOrWaterlogged = true;
          }
        } else if (
          placeDef.id === 'water' &&
          !hitDecoded.properties.waterlogged &&
          ((hitDef.shape === 'slab' && hitDecoded.properties.half !== 'double') ||
            hitDef.shape === 'stairs')
        ) {
          const waterloggedState = withBlockProperties(hitId, { waterlogged: true });
          world.setBlock(bx, by, bz, waterloggedState, player.dimension);
          events.push({
            type: 'blockPlace',
            blockId: waterloggedState,
            soundGroup: 'water',
            x: bx,
            y: by,
            z: bz,
          });
          if (player.gameMode !== 'creative') {
            heldStack.count -= 1;
            if (heldStack.count <= 0) {
              player.hotbar[player.selectedSlot] = null;
            }
          }
          player.placeCooldownTicks = PLACE_COOLDOWN_TICKS;
          mergedOrWaterlogged = true;
        }

        if (!mergedOrWaterlogged) {
          const px = hitDef.replaceable ? bx : bx + nx;
          const py = hitDef.replaceable ? by : by + ny;
          const pz = hitDef.replaceable ? bz : bz + nz;

          if (isValidBlockY(py) && isWithinWorldBorder(px, pz)) {
            const existingAtTarget = world.getBlock(px, py, pz, player.dimension);
            const existingTargetDef = getBlockDef(existingAtTarget);

            if (existingAtTarget === 0 || existingTargetDef.replaceable) {
              const playerCardinal = getCardinalDirection(player.yaw);
              let placedState: BlockStateId = placeDef.baseId;

              if (placeDef.shape === 'slab') {
                const hitLocalY = targetBlock.hitPoint.y - by;
                const half =
                  ny === -1 || (ny === 0 && hitLocalY >= 0.5) ? 'top' : 'bottom';
                placedState = encodeBlockState(placeDef.baseId, { half });
              } else if (placeDef.shape === 'stairs') {
                const hitLocalY = targetBlock.hitPoint.y - by;
                const half =
                  ny === -1 || (ny === 0 && hitLocalY >= 0.5) ? 'top' : 'bottom';
                placedState = encodeBlockState(placeDef.baseId, {
                  facing: playerCardinal,
                  half,
                });
              } else if (placeDef.id === 'chest') {
                placedState = encodeBlockState(placeDef.baseId, {
                  facing: oppositeCardinal(playerCardinal),
                });
              } else if (placeDef.shape === 'ladder') {
                placedState = encodeBlockState(placeDef.baseId, {
                  facing: normalToCardinal(targetBlock.faceNormal, oppositeCardinal(playerCardinal)),
                });
              } else if (placeDef.id === 'oak_door') {
                placedState = encodeBlockState(placeDef.baseId, {
                  facing: playerCardinal,
                  open: false,
                  doorHalf: 'lower',
                });
              } else if (isLeavesBlock(placeDef.baseId)) {
                placedState = encodeBlockState(placeDef.baseId, { persistent: true });
              }

              if (placeDef.id === 'oak_door') {
                const upperY = py + 1;
                const upperExisting = upperY <= MAX_Y ? world.getBlock(px, upperY, pz, player.dimension) : 1;
                const upperReplaceable =
                  upperY <= MAX_Y && (upperExisting === 0 || getBlockDef(upperExisting).replaceable);
                const lowerBoxes = getBlockCollisionBoxes(placedState);
                const upperState = encodeBlockState(placeDef.baseId, {
                  facing: playerCardinal,
                  open: false,
                  doorHalf: 'upper',
                });

                let overlapsPlayer = false;
                for (const lb of lowerBoxes) {
                  const wbLower = {
                    minX: px + lb.minX,
                    minY: py + lb.minY,
                    minZ: pz + lb.minZ,
                    maxX: px + lb.maxX,
                    maxY: py + lb.maxY,
                    maxZ: pz + lb.maxZ,
                  };
                  const wbUpper = {
                    minX: px + lb.minX,
                    minY: upperY + lb.minY,
                    minZ: pz + lb.minZ,
                    maxX: px + lb.maxX,
                    maxY: upperY + lb.maxY,
                    maxZ: pz + lb.maxZ,
                  };
                  if (
                    boxesOverlap(playerBox, wbLower, 1e-6) ||
                    boxesOverlap(playerBox, wbUpper, 1e-6)
                  ) {
                    overlapsPlayer = true;
                    break;
                  }
                }

                if (upperReplaceable && !overlapsPlayer) {
                  world.setBlock(px, py, pz, placedState, player.dimension);
                  world.setBlock(px, upperY, pz, upperState, player.dimension);
                  events.push({
                    type: 'blockPlace',
                    blockId: placedState,
                    soundGroup: placeDef.soundGroup,
                    x: px,
                    y: py,
                    z: pz,
                  });
                  if (player.gameMode !== 'creative') {
                    heldStack.count -= 1;
                    if (heldStack.count <= 0) {
                      player.hotbar[player.selectedSlot] = null;
                    }
                  }
                  player.placeCooldownTicks = PLACE_COOLDOWN_TICKS;
                }
              } else {
                const candidateBoxes = getBlockCollisionBoxes(placedState);
                let overlapsPlayer = false;
                for (let i = 0; i < candidateBoxes.length; i += 1) {
                  const cb = candidateBoxes[i]!;
                  const wb = {
                    minX: px + cb.minX,
                    minY: py + cb.minY,
                    minZ: pz + cb.minZ,
                    maxX: px + cb.maxX,
                    maxY: py + cb.maxY,
                    maxZ: pz + cb.maxZ,
                  };
                  if (boxesOverlap(playerBox, wb, 1e-6)) {
                    overlapsPlayer = true;
                    break;
                  }
                }

                if (!overlapsPlayer && py >= MIN_Y && py <= MAX_Y) {
                  world.setBlock(px, py, pz, placedState, player.dimension);
                  if (placeDef.id === 'chest') {
                    world.setBlockEntity(
                      {
                        kind: 'chest',
                        x: px,
                        y: py,
                        z: pz,
                        slots: new Array(27).fill(null),
                      },
                      player.dimension,
                    );
                  }
                  events.push({
                    type: 'blockPlace',
                    blockId: placedState,
                    soundGroup: placeDef.soundGroup,
                    x: px,
                    y: py,
                    z: pz,
                  });
                  if (player.gameMode !== 'creative') {
                    heldStack.count -= 1;
                    if (heldStack.count <= 0) {
                      player.hotbar[player.selectedSlot] = null;
                    }
                  }
                  player.placeCooldownTicks = PLACE_COOLDOWN_TICKS;
                }
              }
            }
          }
        }
      }
    }
  }

  player.wasPrimaryAction = input.primaryAction;
  player.wasSecondaryAction = input.secondaryAction;

  return { targetBlock, events };
}
