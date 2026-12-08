import {
  COLLISION_EPSILON,
  boxesOverlap,
  createBoxFromBottomCenter,
  moveBoxWithStepUp,
  type AABB,
} from '../math/aabb';
import {
  MAX_Y,
  MIN_Y,
  TICK_DURATION_SEC,
  clampHorizontalToWorldBorder,
  clampPitchRad,
  getHorizontalForward,
  getHorizontalRight,
  wrapYawRad,
  type DimensionId,
} from '../math/coords';
import {
  BLOCK_IDS,
  decodeBlockState,
  getBlockCollisionBoxes,
  getBlockDef,
  type SoundGroup,
} from '../registry/blocks';
import { getBubbleColumnMode, getFluidFlowVectorAt } from '../world/fluids';
import type { WorldStore } from '../world/worldStore';
import {
  MOVEMENT_SPEEDS,
  POSTURE_DIMENSIONS,
  type PlayerInputTick,
  type PlayerState,
  type Posture,
} from './playerState';

const GRAVITY_PER_TICK = 0.08;
const VERTICAL_DRAG = 0.98;
const JUMP_VELOCITY_PER_TICK = 0.42;
const STEP_HEIGHT = 0.5;
const FLY_VERTICAL_SPEED = 8.0; // blocks/s
const STEP_SOUND_INTERVAL = 1.85;

export interface PhysicsTickEvent {
  type: 'footstep';
  soundGroup: SoundGroup;
  x: number;
  y: number;
  z: number;
}

function canFitDimensions(
  world: WorldStore,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  dimension: DimensionId,
): boolean {
  const box = createBoxFromBottomCenter(x, y, z, width, height);
  const obstacles = world.collectCollisionBoxesInRegion(box, dimension);
  for (let i = 0; i < obstacles.length; i += 1) {
    if (boxesOverlap(box, obstacles[i]!, COLLISION_EPSILON)) {
      return false;
    }
  }
  return true;
}

function hasGroundSupport(
  world: WorldStore,
  x: number,
  y: number,
  z: number,
  width: number,
  dimension: DimensionId,
): boolean {
  const probe: AABB = createBoxFromBottomCenter(x, y - 0.55, z, width, 0.52);
  const obstacles = world.collectCollisionBoxesInRegion(probe, dimension);
  for (let i = 0; i < obstacles.length; i += 1) {
    if (boxesOverlap(probe, obstacles[i]!, COLLISION_EPSILON)) {
      return true;
    }
  }
  return false;
}

function getSupportingBlockId(
  world: WorldStore,
  x: number,
  y: number,
  z: number,
  width: number,
  dimension: DimensionId,
): number {
  const checkY = Math.floor(y - 0.05);
  const centerId = world.getBlock(Math.floor(x), checkY, Math.floor(z), dimension);
  if (centerId !== 0 && getBlockDef(centerId).solid) {
    return centerId;
  }
  const half = width * 0.45;
  const corners: readonly [number, number][] = [
    [x - half, z - half],
    [x + half, z - half],
    [x - half, z + half],
    [x + half, z + half],
  ];
  for (const [cx, cz] of corners) {
    const id = world.getBlock(Math.floor(cx), checkY, Math.floor(cz), dimension);
    if (id !== 0 && getBlockDef(id).solid) {
      return id;
    }
  }
  return 0;
}

const WATER_SURFACE_HEIGHT = 0.9;

/**
 * Returns the height (0..1) of the water volume inside block `(bx,by,bz)`, or 0 when dry.
 * Plain water fills `0.9` of the block; a waterlogged partial block only holds water up to the
 * lowest top face of its collision shape (e.g. `0.5` for bottom slabs / lower stair steps), so a
 * player standing on top of such a block is not considered submerged.
 */
function waterHeightAt(
  world: WorldStore,
  bx: number,
  by: number,
  bz: number,
  dimension: DimensionId,
): number {
  const stateId = world.getBlock(bx, by, bz, dimension);
  if (stateId === 0) {
    return 0;
  }
  if ((stateId & 0x3ff) === BLOCK_IDS.water) {
    // Water directly below another water block is a full column.
    const above = world.getBlock(bx, by + 1, bz, dimension);
    return above !== 0 && (above & 0x3ff) === BLOCK_IDS.water ? 1 : WATER_SURFACE_HEIGHT;
  }
  if (!decodeBlockState(stateId).properties.waterlogged) {
    return 0;
  }
  const boxes = getBlockCollisionBoxes(stateId);
  if (boxes.length === 0) {
    return WATER_SURFACE_HEIGHT;
  }
  let minTop = 1;
  for (const b of boxes) {
    minTop = Math.min(minTop, b.maxY);
  }
  return Math.min(WATER_SURFACE_HEIGHT, minTop);
}

function isWaterAt(
  world: WorldStore,
  bx: number,
  by: number,
  bz: number,
  dimension: DimensionId,
  pointY?: number,
): boolean {
  const h = waterHeightAt(world, bx, by, bz, dimension);
  if (h <= 0) {
    return false;
  }
  return pointY === undefined ? true : pointY < by + h;
}

function isPlayerInFluid(
  world: WorldStore,
  x: number,
  y: number,
  z: number,
  width: number,
  height: number,
  dimension: DimensionId,
): { inWater: boolean; inLava: boolean; headSubmerged: boolean; bubbleMode: 'up' | 'down' | null } {
  const half = width * 0.4;
  const minBx = Math.floor(x - half);
  const maxBx = Math.floor(x + half);
  const minBz = Math.floor(z - half);
  const maxBz = Math.floor(z + half);
  const feetY = y + 0.05;
  const minBy = Math.floor(feetY);
  const maxBy = Math.floor(y + Math.max(0.2, height - 0.1));

  let inWater = false;
  let inLava = false;
  for (let by = minBy; by <= maxBy; by += 1) {
    for (let bz = minBz; bz <= maxBz; bz += 1) {
      for (let bx = minBx; bx <= maxBx; bx += 1) {
        const blk = world.getBlock(bx, by, bz, dimension);
        if ((blk & 0x3ff) === BLOCK_IDS.lava && feetY < by + WATER_SURFACE_HEIGHT) {
          inLava = true;
        }
        const h = waterHeightAt(world, bx, by, bz, dimension);
        // Overlap test between the player's vertical span and the block's fluid volume.
        if (h > 0 && feetY < by + h) {
          inWater = true;
        }
      }
    }
  }

  const eyeY = y + (height >= 1.5 ? 1.4 : 0.4);
  const headSubmerged = isWaterAt(world, Math.floor(x), Math.floor(eyeY), Math.floor(z), dimension, eyeY);
  const bubbleMode = inWater
    ? getBubbleColumnMode(world, Math.floor(x), Math.floor(feetY), Math.floor(z), dimension)
    : null;

  return { inWater, inLava, headSubmerged, bubbleMode };
}

function isPlayerOnLadder(
  world: WorldStore,
  x: number,
  y: number,
  z: number,
  dimension: DimensionId,
): boolean {
  const bx = Math.floor(x);
  const bz = Math.floor(z);
  const feet = world.getBlock(bx, Math.floor(y + 0.1), bz, dimension);
  const torso = world.getBlock(bx, Math.floor(y + 1.0), bz, dimension);
  return getBlockDef(feet).climbable || getBlockDef(torso).climbable;
}

function applyPosture(player: PlayerState, posture: Posture): void {
  const spec = POSTURE_DIMENSIONS[posture];
  player.posture = posture;
  player.hitboxWidth = spec.width;
  player.hitboxHeight = spec.height;
  player.eyeHeight = spec.eyeHeight;
  player.sneaking = posture === 'sneaking';
  player.swimming = posture === 'swimming';
}

export function stepPlayerPhysics(
  player: PlayerState,
  input: PlayerInputTick,
  world: WorldStore,
): PhysicsTickEvent[] {
  const events: PhysicsTickEvent[] = [];

  // 1. Apply camera orientation updates
  if (input.yaw !== undefined) {
    player.yaw = wrapYawRad(input.yaw);
  }
  if (input.yawDelta !== undefined) {
    player.yaw = wrapYawRad(player.yaw + input.yawDelta);
  }
  if (input.pitch !== undefined) {
    player.pitch = clampPitchRad(input.pitch);
  }
  if (input.pitchDelta !== undefined) {
    player.pitch = clampPitchRad(player.pitch + input.pitchDelta);
  }

  // 2. Spectator / Creative flight toggle
  if (player.gameMode === 'spectator') {
    player.flying = true;
  } else if (player.gameMode !== 'creative') {
    player.flying = false;
  } else {
    if (input.toggleFly) {
      player.flying = !player.flying;
      player.vel.y = 0;
    }
    const jumpRising = input.jump && !player.wasJumpPressed;
    if (jumpRising) {
      if (player.jumpTapTimerTicks > 0) {
        player.flying = !player.flying;
        player.jumpTapTimerTicks = 0;
        if (player.flying) {
          player.vel.y = 0;
        }
      } else {
        player.jumpTapTimerTicks = 8;
      }
    } else if (player.jumpTapTimerTicks > 0) {
      player.jumpTapTimerTicks -= 1;
    }
  }
  player.wasJumpPressed = input.jump;

  const isSpectator = player.gameMode === 'spectator';

  // 3. Sense fluid & ladder state
  const waterInfo = isSpectator
    ? { inWater: false, inLava: false, headSubmerged: false, bubbleMode: null }
    : isPlayerInFluid(
        world,
        player.pos.x,
        player.pos.y,
        player.pos.z,
        player.hitboxWidth,
        player.hitboxHeight,
        player.dimension,
      );
  player.inWater = waterInfo.inWater;
  player.onLadder =
    !isSpectator &&
    !player.flying &&
    isPlayerOnLadder(world, player.pos.x, player.pos.y, player.pos.z, player.dimension);

  // 4. Determine sprinting eligibility
  const canSprint =
    !input.sneak &&
    input.sprint &&
    input.forward &&
    !input.backward &&
    (player.gameMode === 'creative' || player.gameMode === 'spectator' || player.hunger > 6);

  // 5. Resolve posture (standing / sneaking / swimming / flying)
  if (player.flying) {
    applyPosture(player, 'flying');
    player.sprinting = canSprint;
  } else if (isSpectator) {
    applyPosture(player, 'flying');
    player.sprinting = canSprint;
  } else {
    const fits18 = canFitDimensions(
      world,
      player.pos.x,
      player.pos.y,
      player.pos.z,
      0.6,
      POSTURE_DIMENSIONS.standing.height,
      player.dimension,
    );
    const fits15 = canFitDimensions(
      world,
      player.pos.x,
      player.pos.y,
      player.pos.z,
      0.6,
      POSTURE_DIMENSIONS.sneaking.height,
      player.dimension,
    );

    if (
      (player.inWater && (canSprint || waterInfo.headSubmerged || player.swimming)) ||
      !fits15
    ) {
      applyPosture(player, 'swimming');
      player.sprinting = canSprint;
    } else if (input.sneak || !fits18) {
      applyPosture(player, 'sneaking');
      player.sprinting = false;
    } else {
      applyPosture(player, 'standing');
      player.sprinting = canSprint;
    }
  }

  // 6. Compute horizontal target speed & movement direction
  const fwd = getHorizontalForward(player.yaw);
  const right = getHorizontalRight(player.yaw);

  const moveForward = (input.forward ? 1 : 0) - (input.backward ? 1 : 0);
  const moveStrafe = (input.right ? 1 : 0) - (input.left ? 1 : 0);

  let wishX = fwd.x * moveForward + right.x * moveStrafe;
  let wishZ = fwd.z * moveForward + right.z * moveStrafe;
  const wishLen = Math.hypot(wishX, wishZ);
  if (wishLen > 1e-6) {
    wishX /= wishLen;
    wishZ /= wishLen;
  } else {
    wishX = 0;
    wishZ = 0;
  }

  const supportBlockId =
    player.onGround && !player.flying
      ? getSupportingBlockId(
          world,
          player.pos.x,
          player.pos.y,
          player.pos.z,
          player.hitboxWidth,
          player.dimension,
        )
      : 0;
  const supportDef = getBlockDef(supportBlockId);

  let targetSpeed: number = MOVEMENT_SPEEDS.walk;
  if (player.flying) {
    targetSpeed = player.sprinting ? MOVEMENT_SPEEDS.fly * 1.35 : MOVEMENT_SPEEDS.fly;
  } else if (player.posture === 'swimming') {
    targetSpeed = player.sprinting ? MOVEMENT_SPEEDS.swimSprint : MOVEMENT_SPEEDS.swim;
  } else if (player.posture === 'sneaking') {
    targetSpeed = MOVEMENT_SPEEDS.sneak;
  } else if (player.sprinting) {
    targetSpeed = MOVEMENT_SPEEDS.sprint;
  }

  if (!player.flying && waterInfo.inLava) {
    targetSpeed *= 0.45;
  } else if (!player.flying && player.onGround) {
    targetSpeed *= supportDef.speedMultiplier;
  }

  const slipperiness = player.flying ? 0.6 : player.onGround ? supportDef.slipperiness : 0.91;
  const drag = player.flying ? 0.55 : slipperiness * 0.91;

  // Steady-state velocity satisfies v = v*drag + accel => accel = targetSpeed * (1 - drag)
  const targetPerTick = targetSpeed * TICK_DURATION_SEC;
  let vxTick = player.vel.x * TICK_DURATION_SEC;
  let vyTick = player.vel.y * TICK_DURATION_SEC;
  let vzTick = player.vel.z * TICK_DURATION_SEC;

  const accelFactor = 1 - drag;
  vxTick = vxTick * drag + wishX * targetPerTick * accelFactor;
  vzTick = vzTick * drag + wishZ * targetPerTick * accelFactor;

  if (!player.flying && !isSpectator && (player.inWater || waterInfo.inLava)) {
    const flow = getFluidFlowVectorAt(
      world,
      Math.floor(player.pos.x),
      Math.floor(player.pos.y + 0.1),
      Math.floor(player.pos.z),
      player.dimension,
    );
    const pushStrength = waterInfo.inLava ? 0.004 : 0.014;
    vxTick += flow.x * pushStrength;
    vzTick += flow.z * pushStrength;
  }

  if (Math.abs(vxTick) < 1e-6) vxTick = 0;
  if (Math.abs(vzTick) < 1e-6) vzTick = 0;

  // 7. Compute vertical velocity
  if (player.flying) {
    const vertDir = (input.jump ? 1 : 0) - (input.sneak ? 1 : 0);
    vyTick = vertDir * FLY_VERTICAL_SPEED * TICK_DURATION_SEC;
    player.fallDistance = 0;
  } else if (player.onLadder) {
    if (input.jump || input.forward) {
      vyTick = 3.0 * TICK_DURATION_SEC;
    } else if (input.sneak) {
      vyTick = 0;
    } else {
      vyTick = -2.2 * TICK_DURATION_SEC;
    }
    player.fallDistance = 0;
  } else if (player.inWater) {
    if (waterInfo.bubbleMode === 'up') {
      vyTick = Math.min(0.45, vyTick + 0.14);
    } else if (waterInfo.bubbleMode === 'down') {
      vyTick = Math.max(-0.45, vyTick - 0.12);
    } else if (input.jump) {
      vyTick = Math.min(0.24, vyTick + 0.08);
    } else if (input.sneak) {
      vyTick = Math.max(-0.24, vyTick - 0.06);
    } else {
      vyTick = (vyTick - 0.02) * 0.8;
    }
    player.fallDistance = 0;
  } else if (waterInfo.inLava) {
    if (input.jump) {
      vyTick = Math.min(0.16, vyTick + 0.05);
    } else {
      vyTick = (vyTick - 0.02) * 0.5;
    }
    player.fallDistance = 0;
  } else {
    if (input.jump && player.onGround) {
      vyTick = JUMP_VELOCITY_PER_TICK;
      player.onGround = false;
    } else {
      vyTick = (vyTick - GRAVITY_PER_TICK) * VERTICAL_DRAG;
    }
  }

  // 8. Spectator no-clip flight
  if (isSpectator) {
    const nextX = player.pos.x + vxTick;
    const nextY = Math.max(MIN_Y - 16, Math.min(MAX_Y + 64, player.pos.y + vyTick));
    const nextZ = player.pos.z + vzTick;
    const clamped = clampHorizontalToWorldBorder(nextX, nextZ, player.hitboxWidth * 0.5);
    player.pos.x = clamped.x;
    player.pos.y = nextY;
    player.pos.z = clamped.z;
    player.vel.x = vxTick / TICK_DURATION_SEC;
    player.vel.y = vyTick / TICK_DURATION_SEC;
    player.vel.z = vzTick / TICK_DURATION_SEC;
    player.onGround = false;
    return events;
  }

  // 9. Sneaking ledge edge clamp (prevent falling off >= 1-block drops while sneaking on ground)
  let dx = vxTick;
  let dz = vzTick;
  if (player.posture === 'sneaking' && player.onGround && !player.flying && vyTick <= 0) {
    if (
      Math.abs(dx) > COLLISION_EPSILON &&
      !hasGroundSupport(world, player.pos.x + dx, player.pos.y, player.pos.z, player.hitboxWidth, player.dimension)
    ) {
      // Binary-search safe fraction up to ledge edge
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 8; i += 1) {
        const mid = (lo + hi) * 0.5;
        if (
          hasGroundSupport(
            world,
            player.pos.x + dx * mid,
            player.pos.y,
            player.pos.z,
            player.hitboxWidth,
            player.dimension,
          )
        ) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      dx *= lo;
      vxTick = 0;
    }
    if (
      Math.abs(dz) > COLLISION_EPSILON &&
      !hasGroundSupport(world, player.pos.x + dx, player.pos.y, player.pos.z + dz, player.hitboxWidth, player.dimension)
    ) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 8; i += 1) {
        const mid = (lo + hi) * 0.5;
        if (
          hasGroundSupport(
            world,
            player.pos.x + dx,
            player.pos.y,
            player.pos.z + dz * mid,
            player.hitboxWidth,
            player.dimension,
          )
        ) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      dz *= lo;
      vzTick = 0;
    }
  }

  // 10. Resolve axis-separated AABB collision + 0.5 step-height auto-climb
  const currentBox = createBoxFromBottomCenter(
    player.pos.x,
    player.pos.y,
    player.pos.z,
    player.hitboxWidth,
    player.hitboxHeight,
  );

  const stepHeight = player.flying ? 0 : STEP_HEIGHT;
  const resolved = moveBoxWithStepUp(
    currentBox,
    dx,
    vyTick,
    dz,
    player.onGround,
    stepHeight,
    (region) => world.collectCollisionBoxesInRegion(region, player.dimension),
  );

  const prevY = player.pos.y;
  const nextX = player.pos.x + resolved.dx;
  const nextY = player.pos.y + resolved.dy;
  const nextZ = player.pos.z + resolved.dz;

  const clampedHoriz = clampHorizontalToWorldBorder(nextX, nextZ, player.hitboxWidth * 0.5);
  player.pos.x = clampedHoriz.x;
  player.pos.y = nextY;
  player.pos.z = clampedHoriz.z;

  const landed = resolved.hitY && vyTick < 0;
  player.onGround = landed;

  if (resolved.hitX || clampedHoriz.x !== nextX) {
    vxTick = 0;
  }
  if (resolved.hitZ || clampedHoriz.z !== nextZ) {
    vzTick = 0;
  }
  if (resolved.hitY) {
    vyTick = 0;
  }

  player.vel.x = vxTick / TICK_DURATION_SEC;
  player.vel.y = vyTick / TICK_DURATION_SEC;
  player.vel.z = vzTick / TICK_DURATION_SEC;

  // Track fall distance for future survival fall damage (M3)
  if (player.onGround) {
    player.fallDistance = 0;
  } else if (player.pos.y < prevY) {
    player.fallDistance += prevY - player.pos.y;
  }

  // 11. Emit footstep audio events while moving on ground
  if (player.onGround && !player.flying && !player.sneaking) {
    const stepDist = Math.hypot(resolved.dx, resolved.dz);
    if (stepDist > 1e-4) {
      player.stepDistanceAccum += stepDist;
      if (player.stepDistanceAccum >= STEP_SOUND_INTERVAL) {
        player.stepDistanceAccum %= STEP_SOUND_INTERVAL;
        const groundId = getSupportingBlockId(
          world,
          player.pos.x,
          player.pos.y,
          player.pos.z,
          player.hitboxWidth,
          player.dimension,
        );
        if (groundId !== 0) {
          events.push({
            type: 'footstep',
            soundGroup: getBlockDef(groundId).soundGroup,
            x: player.pos.x,
            y: player.pos.y,
            z: player.pos.z,
          });
        }
      }
    }
  } else {
    player.stepDistanceAccum = 0;
  }

  return events;
}
