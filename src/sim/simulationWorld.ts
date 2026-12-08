import { getLocale, setLocale, type Locale } from '../i18n';
import {
  executeSlashCommand,
  type CommandResult,
  type WeatherKind,
} from './commands/commandEngine';
import {
  CHUNK_COLUMN_AREA,
  DAY_LENGTH_TICKS,
  MAX_Y,
  MIN_Y,
  SUB_CHUNK_COUNT,
  SUB_CHUNK_VOLUME,
  WORLD_BORDER,
  chunkKey,
  worldToChunkCoord,
  type DimensionId,
  type Vec3,
} from './math/coords';
import { createMulberry32, hashSeed } from './math/prng';
import type { VoxelRaycastHit } from './math/raycast';
import {
  raycastPlayerTarget,
  stepPlayerInteraction,
  type InteractionEvent,
} from './player/interaction';
import { stepPlayerPhysics, type PhysicsTickEvent } from './player/physics';
import {
  createDefaultPlayerState,
  createNeutralInput,
  type GameMode,
  type PlayerInputTick,
  type PlayerState,
  type Posture,
} from './player/playerState';
import type { BiomeId } from './registry/biomes';
import type { ItemStack } from './registry/items';
import type { ChunkColumnData } from './world/chunk';
import { FluidSimulator } from './world/fluids';
import {
  GravitySystem,
  type FallingBlockEntity,
  type GravityDropEvent,
} from './world/gravity';
import { stepRandomTicks } from './world/randomTicks';
import { WorldStore } from './world/worldStore';
import { generateOverworldChunk } from './worldgen/chunkGenerator';
import { findSafeSpawnPoint } from './worldgen/noisePipeline';

export type SimEvent =
  | PhysicsTickEvent
  | InteractionEvent
  | GravityDropEvent
  | { type: 'chatMessage'; text: string; isError: boolean }
  | { type: 'weatherChange'; weather: WeatherKind }
  | { type: 'lightningStrike'; x: number; y: number; z: number }
  | { type: 'dimensionChanged'; dimension: DimensionId };

export type InventoryAction =
  | { type: 'selectSlot'; slot: number }
  | {
      type: 'swapSlots';
      fromArea: 'hotbar' | 'inventory';
      fromIndex: number;
      toArea: 'hotbar' | 'inventory';
      toIndex: number;
    }
  | { type: 'dropItem'; entireStack?: boolean }
  | { type: 'clearSlot'; area: 'hotbar' | 'inventory'; index: number };

export interface SerializedSubChunkDelta {
  sy: number;
  blocks: number[];
  light: number[];
  nonAirCount: number;
}

export interface SerializedChunkDelta {
  dimension: DimensionId;
  cx: number;
  cz: number;
  biomes: number[];
  heightmap: number[];
  subChunks: SerializedSubChunkDelta[];
}

export interface PlayerSnapshot {
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  pitch: number;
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
  gameMode: GameMode;
  health: number;
  maxHealth: number;
  hunger: number;
  saturation: number;
  armor: number;
  oxygen: number;
  maxOxygen: number;
  xpLevel: number;
  xpProgress: number;
  hotbar: readonly (ItemStack | null)[];
  inventory: readonly (ItemStack | null)[];
  selectedSlot: number;
  breakTarget: { x: number; y: number; z: number } | null;
  breakProgress: number;
}

export interface SimulationSnapshot {
  tick: number;
  dayTime: number;
  totalTime: number;
  weather: WeatherKind;
  dimension: DimensionId;
  player: PlayerSnapshot;
  targetBlock: VoxelRaycastHit | null;
  targetEntity: null;
  biome: BiomeId;
  light: { sky: number; block: number };
  loadedChunksCount: number;
  entities: readonly FallingBlockEntity[];
  bossBar: null;
  events: readonly SimEvent[];
}

export interface WorldDeltaSnapshot {
  version: number;
  seed: number;
  dayTime: number;
  totalTime: number;
  weather: WeatherKind;
  dimension: DimensionId;
  gameMode: GameMode;
  player: PlayerSnapshot;
  modifiedChunks: SerializedChunkDelta[];
}

export interface SimulationWorldOptions {
  seed?: number | string;
  gameMode?: GameMode;
  renderDistance?: number;
  locale?: Locale;
  initialDayTime?: number;
  initialWeather?: WeatherKind;
  autoGenerateSpawnChunks?: boolean;
  deferChunkGeneration?: boolean;
}

export interface ISimulationWorld {
  stepTick(input: PlayerInputTick): SimulationSnapshot;
  applyGeneratedChunk(chunk: ChunkColumnData): void;
  openContainerAction(action: InventoryAction): void;
  executeCommand(rawCommand: string): CommandResult;
  exportSaveDelta(): WorldDeltaSnapshot;
  getChunk(cx: number, cz: number, dimension?: DimensionId): ChunkColumnData | undefined;
  getLoadedChunkKeys(dimension?: DimensionId): string[];
  getRenderDistance(): number;
  getSimulationDistance(): number;
  setRenderDistance(rd: number): void;
  getWorldSeed(): number;
  getGameMode(): GameMode;
  setGameMode(mode: GameMode): void;
  getDayTime(): number;
  getWeather(): WeatherKind;
  getPlayerBiome(): BiomeId;
  getSnapshot(): SimulationSnapshot;
  setLanguage(locale: Locale): void;
}

export const MIN_RENDER_DISTANCE = 4;
export const MAX_RENDER_DISTANCE = 16;
export const DEFAULT_RENDER_DISTANCE = 6;

function clampRenderDistance(rd: number): number {
  if (!Number.isFinite(rd)) {
    return DEFAULT_RENDER_DISTANCE;
  }
  return Math.max(MIN_RENDER_DISTANCE, Math.min(MAX_RENDER_DISTANCE, Math.round(rd)));
}

function cloneStack(stack: ItemStack | null | undefined): ItemStack | null {
  return stack ? { ...stack } : null;
}

export class SimulationWorld implements ISimulationWorld {
  private readonly worldSeed: number;
  private readonly worldStore: WorldStore;
  private readonly fluidSimulator = new FluidSimulator();
  private readonly gravitySystem = new GravitySystem();
  private readonly randomTickRng: () => number;
  private readonly player: PlayerState;
  private tickCount = 0;
  private dayTime: number;
  private totalTime = 0;
  private weather: WeatherKind;
  private weatherDurationTicks = 6000;
  private renderDistance: number;
  private deferChunkGeneration: boolean;
  private locale: Locale;
  private lastPlayerChunkX: number;
  private lastPlayerChunkZ: number;
  private lastTargetBlock: VoxelRaycastHit | null = null;
  private pendingEvents: SimEvent[] = [];

  public constructor(options: SimulationWorldOptions = {}) {
    this.worldSeed = hashSeed(options.seed ?? 1337);
    this.worldStore = new WorldStore();
    this.randomTickRng = createMulberry32(this.worldSeed ^ 0x9e3779b9);
    this.player = createDefaultPlayerState(options.gameMode ?? 'survival');
    const safeSpawn = findSafeSpawnPoint(this.worldSeed);
    this.player.pos.x = safeSpawn.x;
    this.player.pos.y = safeSpawn.y;
    this.player.pos.z = safeSpawn.z;

    this.renderDistance = clampRenderDistance(options.renderDistance ?? DEFAULT_RENDER_DISTANCE);
    this.deferChunkGeneration = options.deferChunkGeneration ?? false;
    this.locale = options.locale ?? getLocale();
    if (options.locale) {
      setLocale(options.locale);
    }
    const startDayTime = options.initialDayTime ?? 1000;
    this.dayTime = ((startDayTime % DAY_LENGTH_TICKS) + DAY_LENGTH_TICKS) % DAY_LENGTH_TICKS;
    this.weather = options.initialWeather ?? 'clear';

    this.worldStore.setOnBlockChanged((x, y, z, _prev, _next, dim) => {
      this.fluidSimulator.scheduleNeighborhood(this.worldStore, x, y, z, dim, this.tickCount);
      this.gravitySystem.scheduleColumnCheck(x, y, z, dim);
    });

    this.lastPlayerChunkX = worldToChunkCoord(this.player.pos.x);
    this.lastPlayerChunkZ = worldToChunkCoord(this.player.pos.z);

    if (options.autoGenerateSpawnChunks !== false) {
      this.ensureChunksAroundPlayer(this.deferChunkGeneration ? 1 : undefined);
      this.lastTargetBlock = raycastPlayerTarget(this.player, this.worldStore);
    }
  }

  public getWorldStore(): WorldStore {
    return this.worldStore;
  }

  public getPlayerState(): PlayerState {
    return this.player;
  }

  public getChunk(
    cx: number,
    cz: number,
    dimension: DimensionId = this.player.dimension,
  ): ChunkColumnData | undefined {
    return this.worldStore.getChunk(cx, cz, dimension);
  }

  public getLoadedChunkKeys(dimension?: DimensionId): string[] {
    return this.worldStore.getLoadedChunkKeys(dimension);
  }

  public getRenderDistance(): number {
    return this.renderDistance;
  }

  public getSimulationDistance(): number {
    return Math.min(this.renderDistance, 6);
  }

  public setRenderDistance(rd: number): void {
    this.renderDistance = clampRenderDistance(rd);
    this.ensureChunksAroundPlayer(this.deferChunkGeneration ? 1 : undefined);
  }

  public getWorldSeed(): number {
    return this.worldSeed;
  }

  public getGameMode(): GameMode {
    return this.player.gameMode;
  }

  public setGameMode(mode: GameMode): void {
    this.player.gameMode = mode;
    if (mode === 'spectator') {
      this.player.flying = true;
    } else if (mode !== 'creative') {
      this.player.flying = false;
    }
    this.player.breakTarget = null;
    this.player.breakProgress = 0;
  }

  public getDayTime(): number {
    return this.dayTime;
  }

  public getWeather(): WeatherKind {
    return this.weather;
  }

  public getPlayerBiome(): BiomeId {
    return this.worldStore.getBiome(this.player.pos.x, this.player.pos.z, this.player.dimension);
  }

  public setLanguage(locale: Locale): void {
    this.locale = locale;
    setLocale(locale);
  }

  public getLanguage(): Locale {
    return this.locale;
  }

  public applyGeneratedChunk(chunk: ChunkColumnData): void {
    this.worldStore.setChunk(chunk);
  }

  public getPendingChunkCoords(limit = 16): { cx: number; cz: number; dimension: DimensionId }[] {
    const centerCx = worldToChunkCoord(this.player.pos.x);
    const centerCz = worldToChunkCoord(this.player.pos.z);
    const rd = this.renderDistance;
    const maxChunkCoord = Math.floor(WORLD_BORDER / 16);
    const missing: { cx: number; cz: number; distSq: number }[] = [];

    for (let dz = -rd; dz <= rd; dz += 1) {
      for (let dx = -rd; dx <= rd; dx += 1) {
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        if (Math.abs(cx) > maxChunkCoord || Math.abs(cz) > maxChunkCoord) continue;
        if (!this.worldStore.hasChunk(cx, cz, this.player.dimension)) {
          missing.push({ cx, cz, distSq: dx * dx + dz * dz });
        }
      }
    }
    missing.sort((a, b) => a.distSq - b.distSq);
    return missing.slice(0, limit).map((m) => ({
      cx: m.cx,
      cz: m.cz,
      dimension: this.player.dimension,
    }));
  }

  public ensureChunksAroundPlayer(maxSyncRadius?: number): string[] {
    const centerCx = worldToChunkCoord(this.player.pos.x);
    const centerCz = worldToChunkCoord(this.player.pos.z);
    const rd = maxSyncRadius !== undefined ? Math.min(this.renderDistance, maxSyncRadius) : this.renderDistance;
    const maxChunkCoord = Math.floor(WORLD_BORDER / 16);
    const newlyLoaded: string[] = [];

    for (let dz = -rd; dz <= rd; dz += 1) {
      for (let dx = -rd; dx <= rd; dx += 1) {
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        if (Math.abs(cx) > maxChunkCoord || Math.abs(cz) > maxChunkCoord) {
          continue;
        }
        if (!this.worldStore.hasChunk(cx, cz, this.player.dimension)) {
          const chunk = generateOverworldChunk(this.worldSeed, cx, cz, this.player.dimension);
          this.worldStore.setChunk(chunk);
          newlyLoaded.push(chunkKey(cx, cz, this.player.dimension));
        }
      }
    }

    // Unload unmodified chunks beyond renderDistance + 2
    const unloadRadius = this.renderDistance + 2;
    for (const chunk of this.worldStore.getLoadedChunks(this.player.dimension)) {
      if (chunk.dirtyPersist) {
        continue;
      }
      if (Math.abs(chunk.cx - centerCx) > unloadRadius || Math.abs(chunk.cz - centerCz) > unloadRadius) {
        this.worldStore.unloadChunk(chunk.cx, chunk.cz, chunk.dimension);
      }
    }

    this.lastPlayerChunkX = centerCx;
    this.lastPlayerChunkZ = centerCz;
    return newlyLoaded;
  }

  public stepTick(input: PlayerInputTick = createNeutralInput()): SimulationSnapshot {
    const tickEvents: SimEvent[] = [];
    if (this.pendingEvents.length > 0) {
      tickEvents.push(...this.pendingEvents);
      this.pendingEvents = [];
    }

    this.tickCount += 1;
    this.totalTime += 1;
    this.dayTime = (this.dayTime + 1) % DAY_LENGTH_TICKS;

    if (this.weather !== 'clear') {
      this.weatherDurationTicks -= 1;
      if (this.weatherDurationTicks <= 0) {
        this.weather = 'clear';
        this.weatherDurationTicks = 6000;
        tickEvents.push({ type: 'weatherChange', weather: 'clear' });
      } else if (this.weather === 'thunder' && this.randomTickRng() < 0.004) {
        const lx = Math.floor(this.player.pos.x + (this.randomTickRng() - 0.5) * 48);
        const lz = Math.floor(this.player.pos.z + (this.randomTickRng() - 0.5) * 48);
        tickEvents.push({
          type: 'lightningStrike',
          x: lx,
          y: Math.floor(this.player.pos.y),
          z: lz,
        });
      }
    }

    const physEvents = stepPlayerPhysics(this.player, input, this.worldStore);
    tickEvents.push(...physEvents);

    const curCx = worldToChunkCoord(this.player.pos.x);
    const curCz = worldToChunkCoord(this.player.pos.z);
    if (curCx !== this.lastPlayerChunkX || curCz !== this.lastPlayerChunkZ) {
      this.ensureChunksAroundPlayer(this.deferChunkGeneration ? 1 : undefined);
    }

    const interaction = stepPlayerInteraction(this.player, input, this.worldStore);
    this.lastTargetBlock = interaction.targetBlock;
    tickEvents.push(...interaction.events);

    const simDist = this.getSimulationDistance();
    this.fluidSimulator.stepTick(
      this.worldStore,
      this.tickCount,
      curCx,
      curCz,
      simDist,
      this.player.dimension,
    );
    const dropEvents = this.gravitySystem.stepTick(this.worldStore, this.player.dimension);
    tickEvents.push(...dropEvents);

    stepRandomTicks(
      this.worldStore,
      curCx,
      curCz,
      simDist,
      this.weather,
      this.player.dimension,
      this.randomTickRng,
    );

    return this.buildSnapshot(tickEvents);
  }

  public openContainerAction(action: InventoryAction): void {
    switch (action.type) {
      case 'selectSlot': {
        if (Number.isInteger(action.slot) && action.slot >= 0 && action.slot <= 8) {
          this.player.selectedSlot = action.slot;
          this.player.breakTarget = null;
          this.player.breakProgress = 0;
        }
        break;
      }
      case 'swapSlots': {
        const fromArr = action.fromArea === 'hotbar' ? this.player.hotbar : this.player.inventory;
        const toArr = action.toArea === 'hotbar' ? this.player.hotbar : this.player.inventory;
        if (
          action.fromIndex >= 0 &&
          action.fromIndex < fromArr.length &&
          action.toIndex >= 0 &&
          action.toIndex < toArr.length
        ) {
          const tmp = fromArr[action.fromIndex] ?? null;
          fromArr[action.fromIndex] = toArr[action.toIndex] ?? null;
          toArr[action.toIndex] = tmp;
          if (
            (action.fromArea === 'hotbar' && action.fromIndex === this.player.selectedSlot) ||
            (action.toArea === 'hotbar' && action.toIndex === this.player.selectedSlot)
          ) {
            this.player.breakTarget = null;
            this.player.breakProgress = 0;
          }
        }
        break;
      }
      case 'dropItem': {
        const stack = this.player.hotbar[this.player.selectedSlot];
        if (!stack) {
          break;
        }
        if (action.entireStack || stack.count <= 1) {
          this.player.hotbar[this.player.selectedSlot] = null;
        } else {
          stack.count -= 1;
        }
        break;
      }
      case 'clearSlot': {
        const arr = action.area === 'hotbar' ? this.player.hotbar : this.player.inventory;
        if (action.index >= 0 && action.index < arr.length) {
          arr[action.index] = null;
        }
        break;
      }
    }
  }

  public executeCommand(rawCommand: string): CommandResult {
    const prevX = this.player.pos.x;
    const prevZ = this.player.pos.z;
    const prevWeather = this.weather;

    const result = executeSlashCommand(rawCommand, {
      player: this.player,
      locale: this.locale,
      worldSeed: this.worldSeed,
      dayTime: this.dayTime,
      totalTime: this.totalTime,
      weather: this.weather,
      setGameMode: (mode) => this.setGameMode(mode),
      setDayTime: (ticks) => {
        this.dayTime = ((ticks % DAY_LENGTH_TICKS) + DAY_LENGTH_TICKS) % DAY_LENGTH_TICKS;
      },
      addDayTime: (delta) => {
        this.totalTime += delta;
        this.dayTime = (((this.dayTime + delta) % DAY_LENGTH_TICKS) + DAY_LENGTH_TICKS) % DAY_LENGTH_TICKS;
        return this.dayTime;
      },
      setWeather: (weather, durationTicks = 6000) => {
        this.weather = weather;
        this.weatherDurationTicks = durationTicks;
      },
    });

    if (this.player.pos.x !== prevX || this.player.pos.z !== prevZ) {
      this.ensureChunksAroundPlayer();
    }
    this.lastTargetBlock = raycastPlayerTarget(this.player, this.worldStore);

    if (this.weather !== prevWeather) {
      this.pendingEvents.push({ type: 'weatherChange', weather: this.weather });
    }
    for (const msg of result.messages) {
      this.pendingEvents.push({
        type: 'chatMessage',
        text: msg,
        isError: result.isError,
      });
    }

    return result;
  }

  public exportSaveDelta(): WorldDeltaSnapshot {
    const modifiedChunks: SerializedChunkDelta[] = [];
    for (const chunk of this.worldStore.getLoadedChunks()) {
      if (!chunk.dirtyPersist) {
        continue;
      }
      const subChunks: SerializedSubChunkDelta[] = [];
      for (let sy = 0; sy < SUB_CHUNK_COUNT; sy += 1) {
        const sub = chunk.subChunks[sy];
        if (!sub) continue;
        subChunks.push({
          sy,
          blocks: Array.from(sub.blocks),
          light: Array.from(sub.light),
          nonAirCount: sub.nonAirCount,
        });
      }
      modifiedChunks.push({
        dimension: chunk.dimension,
        cx: chunk.cx,
        cz: chunk.cz,
        biomes: Array.from(chunk.biomes),
        heightmap: Array.from(chunk.heightmap),
        subChunks,
      });
    }

    return {
      version: 1,
      seed: this.worldSeed,
      dayTime: this.dayTime,
      totalTime: this.totalTime,
      weather: this.weather,
      dimension: this.player.dimension,
      gameMode: this.player.gameMode,
      player: this.buildPlayerSnapshot(),
      modifiedChunks,
    };
  }

  public getSnapshot(): SimulationSnapshot {
    return this.buildSnapshot([]);
  }

  private buildPlayerSnapshot(): PlayerSnapshot {
    return {
      pos: { ...this.player.pos },
      vel: { ...this.player.vel },
      yaw: this.player.yaw,
      pitch: this.player.pitch,
      posture: this.player.posture,
      hitboxWidth: this.player.hitboxWidth,
      hitboxHeight: this.player.hitboxHeight,
      eyeHeight: this.player.eyeHeight,
      onGround: this.player.onGround,
      flying: this.player.flying,
      sprinting: this.player.sprinting,
      sneaking: this.player.sneaking,
      swimming: this.player.swimming,
      inWater: this.player.inWater,
      gameMode: this.player.gameMode,
      health: this.player.health,
      maxHealth: this.player.maxHealth,
      hunger: this.player.hunger,
      saturation: this.player.saturation,
      armor: this.player.armor,
      oxygen: this.player.oxygen,
      maxOxygen: this.player.maxOxygen,
      xpLevel: this.player.xpLevel,
      xpProgress: this.player.xpProgress,
      hotbar: this.player.hotbar.map(cloneStack),
      inventory: this.player.inventory.map(cloneStack),
      selectedSlot: this.player.selectedSlot,
      breakTarget: this.player.breakTarget ? { ...this.player.breakTarget } : null,
      breakProgress: this.player.breakProgress,
    };
  }

  private buildSnapshot(events: readonly SimEvent[]): SimulationSnapshot {
    const bx = Math.floor(this.player.pos.x);
    const by = Math.floor(this.player.pos.y + 0.05);
    const bz = Math.floor(this.player.pos.z);

    return {
      tick: this.tickCount,
      dayTime: this.dayTime,
      totalTime: this.totalTime,
      weather: this.weather,
      dimension: this.player.dimension,
      player: this.buildPlayerSnapshot(),
      targetBlock: this.lastTargetBlock,
      targetEntity: null,
      biome: this.getPlayerBiome(),
      light: {
        sky: this.worldStore.getSkyLight(bx, by, bz, this.player.dimension),
        block: this.worldStore.getBlockLight(bx, by, bz, this.player.dimension),
      },
      loadedChunksCount: this.worldStore.getLoadedChunkKeys(this.player.dimension).length,
      entities: this.gravitySystem
        .getEntities(this.player.dimension)
        .map((e) => ({ ...e, pos: { ...e.pos }, vel: { ...e.vel } })),
      bossBar: null,
      events,
    };
  }
}

const VALID_GAME_MODES: ReadonlySet<string> = new Set([
  'survival',
  'hardcore',
  'creative',
  'adventure',
  'spectator',
]);

const VALID_DIMENSIONS: ReadonlySet<string> = new Set(['overworld', 'nether', 'the_end']);
const VALID_WEATHERS: ReadonlySet<string> = new Set(['clear', 'rain', 'thunder']);

function isFiniteIntInRange(val: unknown, min: number, max: number): val is number {
  return typeof val === 'number' && Number.isInteger(val) && val >= min && val <= max;
}

export function isValidWorldDeltaSnapshot(raw: unknown): raw is WorldDeltaSnapshot {
  if (!raw || typeof raw !== 'object') {
    return false;
  }
  const obj = raw as Record<string, unknown>;
  if (
    obj.version !== 1 ||
    typeof obj.seed !== 'number' ||
    !Number.isFinite(obj.seed) ||
    typeof obj.dayTime !== 'number' ||
    !Number.isFinite(obj.dayTime) ||
    typeof obj.dimension !== 'string' ||
    !VALID_DIMENSIONS.has(obj.dimension) ||
    typeof obj.gameMode !== 'string' ||
    !VALID_GAME_MODES.has(obj.gameMode) ||
    typeof obj.weather !== 'string' ||
    !VALID_WEATHERS.has(obj.weather) ||
    !Array.isArray(obj.modifiedChunks)
  ) {
    return false;
  }

  const player = obj.player as Record<string, unknown> | undefined;
  if (!player || typeof player !== 'object') {
    return false;
  }
  const pos = player.pos as Record<string, unknown> | undefined;
  if (
    !pos ||
    typeof pos !== 'object' ||
    typeof pos.x !== 'number' ||
    typeof pos.y !== 'number' ||
    typeof pos.z !== 'number' ||
    !Number.isFinite(pos.x) ||
    !Number.isFinite(pos.y) ||
    !Number.isFinite(pos.z) ||
    Math.abs(pos.x) > WORLD_BORDER ||
    Math.abs(pos.z) > WORLD_BORDER ||
    pos.y < MIN_Y ||
    pos.y > MAX_Y + 64 ||
    typeof player.yaw !== 'number' ||
    !Number.isFinite(player.yaw) ||
    typeof player.pitch !== 'number' ||
    !Number.isFinite(player.pitch)
  ) {
    return false;
  }

  const maxChunkCoord = Math.floor(WORLD_BORDER / 16);
  for (const rawChunk of obj.modifiedChunks) {
    if (!rawChunk || typeof rawChunk !== 'object') {
      return false;
    }
    const c = rawChunk as Record<string, unknown>;
    if (
      typeof c.dimension !== 'string' ||
      !VALID_DIMENSIONS.has(c.dimension) ||
      !isFiniteIntInRange(c.cx, -maxChunkCoord - 1, maxChunkCoord) ||
      !isFiniteIntInRange(c.cz, -maxChunkCoord - 1, maxChunkCoord) ||
      !Array.isArray(c.biomes) ||
      c.biomes.length !== CHUNK_COLUMN_AREA ||
      !Array.isArray(c.heightmap) ||
      c.heightmap.length !== CHUNK_COLUMN_AREA ||
      !Array.isArray(c.subChunks)
    ) {
      return false;
    }
    for (let i = 0; i < CHUNK_COLUMN_AREA; i += 1) {
      if (!isFiniteIntInRange(c.biomes[i], 0, 255)) {
        return false;
      }
      if (!isFiniteIntInRange(c.heightmap[i], MIN_Y - 1, MAX_Y)) {
        return false;
      }
    }
    for (const rawSc of c.subChunks) {
      if (!rawSc || typeof rawSc !== 'object') {
        return false;
      }
      const sc = rawSc as Record<string, unknown>;
      if (
        !isFiniteIntInRange(sc.sy, 0, SUB_CHUNK_COUNT - 1) ||
        !isFiniteIntInRange(sc.nonAirCount, 0, SUB_CHUNK_VOLUME) ||
        !Array.isArray(sc.blocks) ||
        sc.blocks.length !== SUB_CHUNK_VOLUME ||
        !Array.isArray(sc.light) ||
        sc.light.length !== SUB_CHUNK_VOLUME
      ) {
        return false;
      }
      for (let i = 0; i < SUB_CHUNK_VOLUME; i += 1) {
        if (!isFiniteIntInRange(sc.blocks[i], 0, 0xffff)) {
          return false;
        }
        if (!isFiniteIntInRange(sc.light[i], 0, 0xff)) {
          return false;
        }
      }
    }
  }

  return true;
}
