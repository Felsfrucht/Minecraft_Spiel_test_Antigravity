import { clampPitchRad, wrapYawRad, type DimensionId, type Vec3 } from '../math/coords';
import type { ItemStack } from '../registry/items';

export type GameMode = 'survival' | 'hardcore' | 'creative' | 'adventure' | 'spectator';

export type Posture = 'standing' | 'sneaking' | 'swimming' | 'flying';

export interface PostureSpec {
  readonly width: number;
  readonly height: number;
  readonly eyeHeight: number;
}

export const POSTURE_DIMENSIONS: Readonly<Record<Posture, PostureSpec>> = Object.freeze({
  standing: { width: 0.6, height: 1.8, eyeHeight: 1.62 },
  sneaking: { width: 0.6, height: 1.5, eyeHeight: 1.27 },
  swimming: { width: 0.6, height: 0.6, eyeHeight: 0.40 },
  flying: { width: 0.6, height: 1.8, eyeHeight: 1.62 },
});

export const MOVEMENT_SPEEDS = Object.freeze({
  walk: 4.32,
  sprint: 5.61,
  sneak: 1.30,
  fly: 10.89,
  swim: 3.1,
  swimSprint: 4.8,
});

export const HOTBAR_SIZE = 9;
export const BACKPACK_SIZE = 27;

export interface PlayerInputTick {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  jump: boolean;
  sneak: boolean;
  sprint: boolean;
  primaryAction: boolean;
  secondaryAction: boolean;
  yaw?: number;
  pitch?: number;
  yawDelta?: number;
  pitchDelta?: number;
  selectedSlot?: number;
  toggleFly?: boolean;
}

export function createNeutralInput(): PlayerInputTick {
  return {
    forward: false,
    backward: false,
    left: false,
    right: false,
    jump: false,
    sneak: false,
    sprint: false,
    primaryAction: false,
    secondaryAction: false,
  };
}

export interface PlayerState {
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  pitch: number;
  gameMode: GameMode;
  dimension: DimensionId;
  posture: Posture;
  hitboxWidth: number;
  hitboxHeight: number;
  eyeHeight: number;
  onGround: boolean;
  flying: boolean;
  sprinting: boolean;
  sneaking: boolean;
  swimming: boolean;
  inWater: boolean;
  onLadder: boolean;
  health: number;
  maxHealth: number;
  hunger: number;
  saturation: number;
  exhaustion: number;
  armor: number;
  oxygen: number;
  maxOxygen: number;
  xpLevel: number;
  xpProgress: number;
  fallDistance: number;
  hotbar: (ItemStack | null)[];
  inventory: (ItemStack | null)[];
  selectedSlot: number;
  breakTarget: { x: number; y: number; z: number } | null;
  breakProgress: number;
  breakCooldownTicks: number;
  placeCooldownTicks: number;
  wasPrimaryAction: boolean;
  wasSecondaryAction: boolean;
  lastSelectedSlot: number;
  wasJumpPressed: boolean;
  jumpTapTimerTicks: number;
  stepDistanceAccum: number;
  mineSoundCounter: number;
}

export function createDefaultPlayerState(gameMode: GameMode = 'survival'): PlayerState {
  const hotbar: (ItemStack | null)[] = new Array<ItemStack | null>(HOTBAR_SIZE).fill(null);
  hotbar[0] = { itemId: 'grass_block', count: 64 };
  hotbar[1] = { itemId: 'stone', count: 64 };
  hotbar[2] = { itemId: 'oak_planks', count: 64 };
  hotbar[3] = { itemId: 'torch', count: 64 };

  const inventory: (ItemStack | null)[] = new Array<ItemStack | null>(BACKPACK_SIZE).fill(null);

  return {
    pos: { x: 0.5, y: 64, z: 0.5 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: wrapYawRad(0),
    pitch: clampPitchRad(0),
    gameMode,
    dimension: 'overworld',
    posture: gameMode === 'spectator' ? 'flying' : 'standing',
    hitboxWidth: POSTURE_DIMENSIONS.standing.width,
    hitboxHeight: POSTURE_DIMENSIONS.standing.height,
    eyeHeight: POSTURE_DIMENSIONS.standing.eyeHeight,
    onGround: true,
    flying: gameMode === 'spectator',
    sprinting: false,
    sneaking: false,
    swimming: false,
    inWater: false,
    onLadder: false,
    health: 20,
    maxHealth: 20,
    hunger: 20,
    saturation: 5,
    exhaustion: 0,
    armor: 0,
    oxygen: 300,
    maxOxygen: 300,
    xpLevel: 0,
    xpProgress: 0,
    fallDistance: 0,
    hotbar,
    inventory,
    selectedSlot: 0,
    breakTarget: null,
    breakProgress: 0,
    breakCooldownTicks: 0,
    placeCooldownTicks: 0,
    wasPrimaryAction: false,
    wasSecondaryAction: false,
    lastSelectedSlot: 0,
    wasJumpPressed: false,
    jumpTapTimerTicks: 0,
    stepDistanceAccum: 0,
    mineSoundCounter: 0,
  };
}
