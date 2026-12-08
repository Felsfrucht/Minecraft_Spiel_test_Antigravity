import * as THREE from 'three';
import { hashCoords3D } from '../../sim/math/prng';
import {
  ATLAS_SIZE_PX,
  TILE_SIZE_PX,
  getAtlasTileCoord,
} from '../meshing/atlasLayout';

export interface ProceduralAtlas {
  readonly canvas: HTMLCanvasElement;
  readonly texture: THREE.CanvasTexture;
  readonly size: number;
  drawTileToCanvas(tileId: string, target: HTMLCanvasElement): void;
  dispose(): void;
}

type Rgba = readonly [number, number, number, number];
type PixelShaderFn = (px: number, py: number, rand: (salt: number) => number) => Rgba;

function clampByte(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function rgb(r: number, g: number, b: number, a = 255): Rgba {
  return [clampByte(r), clampByte(g), clampByte(b), clampByte(a)];
}

function shade(base: readonly [number, number, number], delta: number, a = 255): Rgba {
  return rgb(base[0] + delta, base[1] + delta, base[2] + delta, a);
}

const STONE_BASE: readonly [number, number, number] = [126, 126, 126];
const DIRT_BASE: readonly [number, number, number] = [128, 92, 62];
const WOOD_BASE: readonly [number, number, number] = [174, 138, 84];
const SAND_BASE: readonly [number, number, number] = [222, 210, 152];

function stonePixel(px: number, py: number, rand: (salt: number) => number): Rgba {
  const n = rand(1) * 28 - 14;
  const streak = ((py % 4 === 1 && px % 5 < 3) || (py % 6 === 4 && px % 7 > 3)) ? -10 : 0;
  return shade(STONE_BASE, n + streak);
}

function dirtPixel(_px: number, _py: number, rand: (salt: number) => number): Rgba {
  const n = rand(2) * 34 - 17;
  const pebble = rand(3) > 0.88 ? -22 : rand(4) > 0.91 ? 16 : 0;
  return shade(DIRT_BASE, n + pebble);
}

function orePixel(
  px: number,
  py: number,
  rand: (salt: number) => number,
  flecks: readonly (readonly [number, number])[],
  oreColor: readonly [number, number, number],
  oreHighlight: readonly [number, number, number],
): Rgba {
  for (let i = 0; i < flecks.length; i += 1) {
    const [fx, fy] = flecks[i]!;
    if (
      (px === fx && py === fy) ||
      (px === fx + 1 && py === fy) ||
      (px === fx && py === fy + 1)
    ) {
      const bright = px === fx && py === fy;
      const c = bright ? oreHighlight : oreColor;
      const jitter = (rand(70 + i) - 0.5) * 18;
      return rgb(c[0] + jitter, c[1] + jitter, c[2] + jitter);
    }
  }
  return stonePixel(px, py, rand);
}

const ORE_FLECKS_A: readonly (readonly [number, number])[] = [
  [3, 3],
  [10, 4],
  [5, 9],
  [11, 11],
  [2, 12],
];

const ORE_FLECKS_B: readonly (readonly [number, number])[] = [
  [4, 2],
  [11, 5],
  [2, 8],
  [8, 10],
  [12, 12],
];

function createDestroyStageShader(stage: number): PixelShaderFn {
  const threshold = 0.08 + stage * 0.072;
  return (px, py, rand) => {
    const cx = px - 7.5;
    const cy = py - 7.5;
    const dist = Math.hypot(cx, cy) / 10.6;
    const angleBucket = Math.floor(((Math.atan2(cy, cx) + Math.PI) / (Math.PI * 2)) * 10);
    const branchMask = (angleBucket === 1 || angleBucket === 4 || angleBucket === 6 || angleBucket === 9) ? 0.25 : 0;
    const score = rand(500 + stage * 13) * 0.55 + (1 - dist) * 0.35 + branchMask;
    if (score > 1 - threshold) {
      const dark = rand(501) > 0.35 ? 10 : 38;
      const alpha = 155 + stage * 9;
      return rgb(dark, dark, dark, Math.min(242, alpha));
    }
    return [0, 0, 0, 0];
  };
}

function buildTileShaders(): Record<string, PixelShaderFn> {
  const shaders: Record<string, PixelShaderFn> = {
    missing: (px, py) => ((px + py) % 2 === 0 ? rgb(240, 40, 220) : rgb(24, 20, 28)),

    stone: stonePixel,

    smooth_stone: (px, py, rand) => {
      const border = px === 0 || py === 0 || px === 15 || py === 15;
      const base = border ? 128 : 168;
      return shade([base, base, base], rand(5) * 14 - 7);
    },

    cobblestone: (px, py, rand) => {
      const seam =
        py % 5 === 0 ||
        ((px + Math.floor(py / 5) * 3) % 6 === 0 && py % 5 !== 2);
      if (seam) {
        return shade([78, 78, 78], rand(6) * 16 - 8);
      }
      return shade([136, 136, 136], rand(7) * 30 - 15);
    },

    dirt: dirtPixel,

    grass_top: (_px, _py, rand) => {
      // Bright neutral grayscale base so biome.grassTint produces rich natural greens
      const v = 205 + (rand(8) * 44 - 22);
      return rgb(v, v, v);
    },

    grass_side: (px, py, rand) => {
      const overhang = 3 + Math.floor(hashCoords3D(91, px, 0, 0) % 3);
      if (py < overhang) {
        const gBoost = py === overhang - 1 ? -14 : 8;
        return rgb(98 + rand(9) * 20, 174 + gBoost + rand(10) * 22, 62 + rand(11) * 14);
      }
      return dirtPixel(px, py, rand);
    },

    bedrock: (px, py, rand) => {
      const cluster = hashCoords3D(42, px >> 1, py >> 1, 0) % 4;
      const base = cluster === 0 ? 34 : cluster === 1 ? 64 : cluster === 2 ? 96 : 48;
      return shade([base, base, base], rand(12) * 24 - 12);
    },

    sand: (px, py, rand) => {
      const ripple = Math.sin((px + py * 0.5) * 0.8) * 6;
      return shade(SAND_BASE, ripple + rand(13) * 22 - 11);
    },

    gravel: (_px, _py, rand) => {
      const tone = rand(14) > 0.65 ? 156 : rand(15) < 0.25 ? 88 : 122;
      return rgb(tone + rand(16) * 14 - 7, tone + rand(17) * 12 - 6, tone + rand(18) * 14 - 7);
    },

    oak_log_top: (px, py, rand) => {
      const dist = Math.max(Math.abs(px - 7.5), Math.abs(py - 7.5));
      if (dist >= 6.5) {
        return shade([90, 64, 36], rand(19) * 18 - 9);
      }
      const ring = Math.floor(dist) % 2 === 0 ? 14 : -10;
      return shade([172, 134, 84], ring + rand(20) * 14 - 7);
    },

    oak_log_side: (px, _py, rand) => {
      const ridge = px % 3 === 0 ? -18 : px % 3 === 1 ? 10 : 0;
      return shade([96, 70, 40], ridge + rand(21) * 18 - 9);
    },

    oak_planks: (px, py, rand) => {
      const row = Math.floor(py / 4);
      const horizSeam = py % 4 === 0;
      const jointX = (row * 5 + 3) % 16;
      const vertSeam = px === jointX;
      if (horizSeam || vertSeam) {
        return shade([114, 84, 46], rand(22) * 12 - 6);
      }
      const grain = ((px + row * 3) % 7 === 0 ? 10 : 0) + rand(23) * 18 - 9;
      return shade(WOOD_BASE, grain);
    },

    oak_leaves: (px, py, rand) => {
      if (rand(24) < 0.22 && (px + py) % 2 === 0) {
        return [0, 0, 0, 0];
      }
      // Bright neutral grayscale leaf texture for vibrant foliage tinting
      const v = 195 + (rand(25) * 56 - 28);
      return rgb(v, v, v, 255);
    },

    oak_door_bottom: (px, py, rand) => {
      const border = px === 0 || px === 15 || py === 15;
      if (px === 13 && py === 2) return rgb(64, 64, 70);
      if (px === 1 && (py === 3 || py === 12)) return rgb(72, 72, 78);
      const panel = px >= 3 && px <= 12 && py >= 2 && py <= 13;
      const groove = px === 3 || px === 12 || py === 2 || py === 13 || px === 7;
      const d = border ? -26 : groove ? -18 : panel ? 8 : 0;
      return shade([162, 124, 74], d + rand(26) * 14 - 7);
    },

    oak_door_top: (px, py, rand) => {
      // Top half windows (2x2 glass/air panes)
      const inWindow =
        ((px >= 4 && px <= 6) || (px >= 9 && px <= 11)) &&
        ((py >= 3 && py <= 6) || (py >= 9 && py <= 11));
      if (inWindow) {
        return [0, 0, 0, 0];
      }
      if (px === 13 && py === 13) return rgb(64, 64, 70);
      const border = px === 0 || px === 15 || py === 0;
      return shade([162, 124, 74], (border ? -24 : 0) + rand(27) * 14 - 7);
    },

    glass: (px, py) => {
      const border = px === 0 || py === 0 || px === 15 || py === 15;
      if (border) {
        return rgb(196, 232, 248, 235);
      }
      const glint = (px + py === 6 || px + py === 7) && px >= 2 && px <= 5;
      const glint2 = (px + py === 22) && px >= 10 && px <= 13;
      if (glint || glint2) {
        return rgb(235, 250, 255, 200);
      }
      return rgb(210, 240, 255, 18);
    },

    torch: (px, py, rand) => {
      if (px >= 6 && px <= 9 && py >= 1 && py <= 5) {
        if (px >= 7 && px <= 8 && py >= 3 && py <= 5) {
          return rgb(255, 252, 205, 255);
        }
        return rgb(255, 168 + rand(28) * 50, 32, 255);
      }
      if (px >= 7 && px <= 8 && py >= 6 && py <= 15) {
        return shade([136, 98, 52], rand(29) * 20 - 10, 255);
      }
      return [0, 0, 0, 0];
    },

    water: (px, py, rand) => {
      const wave = Math.sin(px * 0.8 + py * 0.4) * 16 + rand(30) * 16;
      const v = 206 + wave;
      return rgb(v * 0.9, v * 0.96, v, 185);
    },

    ice: (px, py, rand) => {
      const streak = (px - py === 4 || px - py === -5) ? 28 : 0;
      const base = [156, 204, 248] as const;
      return rgb(base[0] + streak + rand(31) * 14 - 7, base[1] + streak + rand(32) * 14 - 7, base[2] + streak, 190);
    },

    soul_sand: (px, py, rand) => {
      const eye = ((px === 4 || px === 10) && py === 5) || (px === 7 && py === 11);
      const base: readonly [number, number, number] = eye ? [44, 30, 24] : [86, 66, 54];
      return shade(base, rand(33) * 22 - 11);
    },

    coal_ore: (px, py, rand) => orePixel(px, py, rand, ORE_FLECKS_A, [26, 26, 28], [46, 46, 50]),
    iron_ore: (px, py, rand) => orePixel(px, py, rand, ORE_FLECKS_B, [198, 152, 118], [232, 198, 168]),
    gold_ore: (px, py, rand) => orePixel(px, py, rand, ORE_FLECKS_A, [232, 186, 36], [255, 244, 112]),
    diamond_ore: (px, py, rand) => orePixel(px, py, rand, ORE_FLECKS_B, [48, 210, 214], [148, 250, 248]),

    coal_block: (px, py, rand) => {
      const border = px === 0 || py === 0 || px === 15 || py === 15;
      return shade([32, 32, 38], (border ? -12 : 0) + rand(34) * 18 - 9);
    },

    iron_block: (px, py, rand) => {
      const border = px === 0 || py === 0 || px === 15 || py === 15;
      const highlight = px === 1 || py === 1;
      const d = border ? -32 : highlight ? 22 : 0;
      return shade([216, 220, 224], d + rand(35) * 10 - 5);
    },

    gold_block: (px, py, rand) => {
      const border = px === 0 || py === 0 || px === 15 || py === 15;
      const highlight = px === 1 || py === 1;
      const d = border ? -42 : highlight ? 24 : 0;
      return shade([242, 200, 44], d + rand(36) * 14 - 7);
    },

    obsidian: (px, py, rand) => {
      const crystal = (px * 3 + py * 5) % 11 === 0;
      const base: readonly [number, number, number] = crystal ? [64, 34, 98] : [26, 16, 42];
      return shade(base, rand(37) * 18 - 9);
    },

    white_wool: (px, py, rand) => {
      const weave = (px + py) % 2 === 0 ? 6 : -4;
      return shade([236, 236, 234], weave + rand(38) * 14 - 7);
    },

    tall_grass: (px, py, rand) => {
      const blade =
        (px === 3 && py >= 4) ||
        (px === 5 && py >= 2) ||
        (px === 7 && py >= 5) ||
        (px === 9 && py >= 1) ||
        (px === 11 && py >= 4) ||
        (px === 13 && py >= 6) ||
        (px === 6 && py >= 8) ||
        (px === 10 && py >= 7);
      if (!blade) return [0, 0, 0, 0];
      const v = 205 + (15 - py) * 2.5 + rand(39) * 18 - 9;
      return rgb(v, v, v, 255);
    },

    poppy: (px, py, rand) => {
      // Bloom
      const dx = Math.abs(px - 7.5);
      const dy = Math.abs(py - 4.5);
      if (dx <= 2.5 && dy <= 2.5) {
        if (dx <= 0.8 && dy <= 0.8) {
          return rgb(42, 18, 18, 255);
        }
        return rgb(232 + rand(40) * 22, 34 + rand(41) * 24, 36, 255);
      }
      // Stem & leaves
      if ((px === 7 || px === 8) && py >= 7) {
        return rgb(58, 142, 46, 255);
      }
      if ((px === 5 || px === 6) && py === 11) {
        return rgb(68, 158, 52, 255);
      }
      if ((px === 9 || px === 10) && py === 12) {
        return rgb(68, 158, 52, 255);
      }
      return [0, 0, 0, 0];
    },

    crafting_table_top: (px, py, rand) => {
      const border = px <= 1 || py <= 1 || px >= 14 || py >= 14;
      const grid = !border && (px === 5 || px === 10 || py === 5 || py === 10);
      if (border) return shade([156, 114, 64], rand(42) * 14 - 7);
      if (grid) return rgb(76, 48, 24);
      return shade([172, 118, 66], rand(43) * 16 - 8);
    },

    crafting_table_front: (px, py, rand) => {
      if (py <= 1) return shade([156, 114, 64], rand(44) * 12 - 6);
      if (px >= 3 && px <= 5 && py >= 4 && py <= 11) return rgb(156, 162, 172); // saw blade
      if (px >= 9 && px <= 12 && py >= 5 && py <= 7) return rgb(120, 124, 132); // hammer head
      if (px === 10 && py >= 8 && py <= 13) return rgb(104, 72, 38); // handle
      if (py === 2 || py === 14) return rgb(86, 56, 28);
      return shade(WOOD_BASE, rand(45) * 16 - 8);
    },

    crafting_table_side: (px, py, rand) => {
      const border = px === 0 || px === 15 || py === 0 || py === 15;
      const toolBar = py === 4 || py === 11;
      return shade(WOOD_BASE, (border ? -28 : toolBar ? -20 : 0) + rand(46) * 14 - 7);
    },

    chest_top: (px, py, rand) => {
      const border = px === 0 || py === 0 || px === 15 || py === 15;
      return shade([168, 118, 54], (border ? -42 : 0) + rand(47) * 14 - 7);
    },

    chest_front: (px, py, rand) => {
      if (px >= 6 && px <= 9 && py >= 4 && py <= 7) {
        return rgb(210, 214, 218); // silver latch
      }
      if (py === 5 || px === 0 || px === 15 || py === 0 || py === 15) {
        return rgb(76, 50, 22);
      }
      return shade([168, 118, 54], rand(48) * 14 - 7);
    },

    chest_side: (px, py, rand) => {
      if (py === 5 || px === 0 || px === 15 || py === 0 || py === 15) {
        return rgb(76, 50, 22);
      }
      return shade([168, 118, 54], rand(49) * 14 - 7);
    },

    ladder: (px, py, rand) => {
      const rail = px === 2 || px === 3 || px === 12 || px === 13;
      const rung = (py === 2 || py === 6 || py === 10 || py === 14) && px >= 1 && px <= 14;
      if (rail || rung) {
        return shade([166, 126, 72], rand(50) * 18 - 9, 255);
      }
      return [0, 0, 0, 0];
    },

    hay_block_top: (px, py, rand) => {
      const diag = (px + py) % 3 === 0 ? -14 : 8;
      return shade([214, 174, 54], diag + rand(51) * 18 - 9);
    },

    hay_block_side: (px, py, rand) => {
      if (py === 4 || py === 11) {
        return shade([174, 48, 36], rand(52) * 14 - 7);
      }
      const straw = px % 2 === 0 ? 10 : -12;
      return shade([214, 174, 54], straw + rand(53) * 18 - 9);
    },

    water_bucket: (px, py) => {
      // Bucket body + water surface at top
      if (py >= 5 && py <= 7 && px >= 4 && px <= 11) {
        return rgb(56, 126, 238, 255);
      }
      if ((px >= 4 && px <= 11 && py >= 8 && py <= 13) && (px === 4 || px === 11 || py === 13 || py >= 8)) {
        const edge = px === 4 || px === 11 || py === 13;
        return edge ? rgb(120, 128, 136, 255) : rgb(186, 194, 204, 255);
      }
      if ((py === 3 || py === 4) && px >= 5 && px <= 10) {
        return rgb(140, 146, 154, 255);
      }
      return [0, 0, 0, 0];
    },

    wooden_pickaxe: (px, py) => drawPickaxeIcon(px, py, [156, 114, 62]),
    stone_pickaxe: (px, py) => drawPickaxeIcon(px, py, [136, 136, 140]),
    iron_pickaxe: (px, py) => drawPickaxeIcon(px, py, [212, 218, 224]),
    golden_pickaxe: (px, py) => drawPickaxeIcon(px, py, [242, 204, 52]),
    diamond_pickaxe: (px, py) => drawPickaxeIcon(px, py, [64, 224, 226]),
    netherite_pickaxe: (px, py) => drawPickaxeIcon(px, py, [68, 62, 70]),
    wooden_axe: (px, py) => drawAxeIcon(px, py, [156, 114, 62]),
    stone_axe: (px, py) => drawAxeIcon(px, py, [136, 136, 140]),
    iron_axe: (px, py) => drawAxeIcon(px, py, [212, 218, 224]),
    golden_axe: (px, py) => drawAxeIcon(px, py, [242, 204, 52]),
    diamond_axe: (px, py) => drawAxeIcon(px, py, [64, 224, 226]),
    netherite_axe: (px, py) => drawAxeIcon(px, py, [68, 62, 70]),
    wooden_shovel: (px, py) => drawShovelIcon(px, py, [156, 114, 62]),
    stone_shovel: (px, py) => drawShovelIcon(px, py, [136, 136, 140]),
    iron_shovel: (px, py) => drawShovelIcon(px, py, [212, 218, 224]),
    golden_shovel: (px, py) => drawShovelIcon(px, py, [242, 204, 52]),
    diamond_shovel: (px, py) => drawShovelIcon(px, py, [64, 224, 226]),
    netherite_shovel: (px, py) => drawShovelIcon(px, py, [68, 62, 70]),
    wooden_hoe: (px, py) => drawHoeIcon(px, py, [156, 114, 62]),
    stone_hoe: (px, py) => drawHoeIcon(px, py, [136, 136, 140]),
    iron_hoe: (px, py) => drawHoeIcon(px, py, [212, 218, 224]),
    golden_hoe: (px, py) => drawHoeIcon(px, py, [242, 204, 52]),
    diamond_hoe: (px, py) => drawHoeIcon(px, py, [64, 224, 226]),
    netherite_hoe: (px, py) => drawHoeIcon(px, py, [68, 62, 70]),
    wooden_sword: (px, py) => drawSwordIcon(px, py, [156, 114, 62]),
    stone_sword: (px, py) => drawSwordIcon(px, py, [136, 136, 140]),
    iron_sword: (px, py) => drawSwordIcon(px, py, [212, 218, 224]),
    golden_sword: (px, py) => drawSwordIcon(px, py, [242, 204, 52]),
    diamond_sword: (px, py) => drawSwordIcon(px, py, [64, 224, 226]),
    netherite_sword: (px, py) => drawSwordIcon(px, py, [68, 62, 70]),

    shears: (px, py) => {
      if ((px >= 3 && px <= 6 && py >= 9 && py <= 13) && (px === 3 || px === 6 || py === 9 || py === 13)) {
        return rgb(168, 174, 182, 255);
      }
      if ((px >= 7 && px <= 12 && py >= 3 && py <= 8 && (px - py === 4 || px - py === 3 || px + py === 14))) {
        return rgb(212, 218, 224, 255);
      }
      return [0, 0, 0, 0];
    },
    bucket: (px, py) => {
      if ((px >= 4 && px <= 11 && py >= 6 && py <= 13) && (px === 4 || px === 11 || py === 13 || py >= 7)) {
        return px === 4 || px === 11 || py === 13 ? rgb(120, 128, 136, 255) : rgb(186, 194, 204, 255);
      }
      if ((py === 3 || py === 4) && px >= 5 && px <= 10) return rgb(140, 146, 154, 255);
      return [0, 0, 0, 0];
    },
    lava_bucket: (px, py) => {
      if (py >= 5 && py <= 7 && px >= 4 && px <= 11) return rgb(246, 114, 24, 255);
      if ((px >= 4 && px <= 11 && py >= 8 && py <= 13) && (px === 4 || px === 11 || py === 13 || py >= 8)) {
        return px === 4 || px === 11 || py === 13 ? rgb(120, 128, 136, 255) : rgb(186, 194, 204, 255);
      }
      if ((py === 3 || py === 4) && px >= 5 && px <= 10) return rgb(140, 146, 154, 255);
      return [0, 0, 0, 0];
    },

    deepslate: (px, py, rand) => {
      const band = (py % 4 === 0 && px % 6 < 4) ? -12 : (px % 5 === 2 ? 8 : 0);
      return shade([74, 74, 82], band + rand(60) * 22 - 11);
    },
    sandstone: (_px, py, rand) => {
      const band = py < 3 ? 12 : py % 5 === 0 ? -10 : 0;
      return shade([216, 200, 146], band + rand(61) * 18 - 9);
    },
    snow: (_px, _py, rand) => shade([242, 248, 252], rand(62) * 12 - 6),
    spruce_log_top: (px, py, rand) => {
      const dist = Math.max(Math.abs(px - 7.5), Math.abs(py - 7.5));
      if (dist >= 6.5) return shade([58, 38, 22], rand(63) * 16 - 8);
      return shade([136, 98, 56], (Math.floor(dist) % 2 === 0 ? 10 : -10) + rand(64) * 12 - 6);
    },
    spruce_log_side: (px, _py, rand) => shade([62, 42, 24], (px % 3 === 0 ? -14 : 8) + rand(65) * 16 - 8),
    spruce_planks: (px, py, rand) => {
      const seam = py % 4 === 0 || px === (Math.floor(py / 4) * 5 + 3) % 16;
      return shade(seam ? [76, 52, 28] : [114, 82, 48], rand(66) * 16 - 8);
    },
    spruce_leaves: (px, py, rand) => {
      if (rand(67) < 0.18 && (px + py) % 2 === 0) return [0, 0, 0, 0];
      const v = 165 + (rand(68) * 50 - 25);
      return rgb(v * 0.88, v, v * 0.92, 255);
    },
    jungle_log_top: (px, py, rand) => {
      const dist = Math.max(Math.abs(px - 7.5), Math.abs(py - 7.5));
      if (dist >= 6.5) return shade([84, 68, 34], rand(69) * 16 - 8);
      return shade([164, 124, 78], (Math.floor(dist) % 2 === 0 ? 10 : -8) + rand(70) * 12 - 6);
    },
    jungle_log_side: (_px, py, rand) => shade([88, 72, 36], (py % 3 === 0 ? -12 : 8) + rand(71) * 18 - 9),
    jungle_planks: (px, py, rand) => {
      const seam = py % 4 === 0 || px === (Math.floor(py / 4) * 5 + 3) % 16;
      return shade(seam ? [116, 82, 56] : [164, 118, 84], rand(72) * 16 - 8);
    },
    jungle_leaves: (px, py, rand) => {
      if (rand(73) < 0.22 && (px + py) % 2 === 0) return [0, 0, 0, 0];
      const v = 205 + (rand(74) * 46 - 23);
      return rgb(v, v, v, 255);
    },
    mycelium_top: (_px, _py, rand) => {
      const speck = rand(75) > 0.8 ? 16 : -6;
      return shade([116, 98, 116], speck + rand(76) * 20 - 10);
    },
    mycelium_side: (px, py, rand) => {
      if (py < 3 + (hashCoords3D(93, px, 0, 0) % 2)) return shade([116, 98, 116], rand(77) * 18 - 9);
      return dirtPixel(px, py, rand);
    },
    sculk: (px, py, rand) => {
      const spot = (px * 7 + py * 11) % 13 === 0;
      return spot ? rgb(28, 148, 158) : shade([14, 34, 42], rand(78) * 16 - 8);
    },
    lava: (px, py, rand) => {
      const crust = Math.sin(px * 0.7 + py * 0.6) > 0.35;
      return crust ? shade([212, 68, 14], rand(79) * 24 - 12) : shade([252, 166, 36], rand(80) * 24 - 12);
    },
    glowstone: (px, py, rand) => {
      const seam = (px + py * 2) % 7 === 0;
      return seam ? shade([142, 92, 34], rand(81) * 16 - 8) : shade([248, 214, 114], rand(82) * 22 - 11);
    },
    lantern: (px, py, rand) => {
      if (px >= 5 && px <= 10 && py >= 4 && py <= 13) {
        if (px === 5 || px === 10 || py === 4 || py === 13) return rgb(52, 58, 66, 255);
        return shade([252, 206, 92], rand(83) * 20 - 10, 255);
      }
      if ((px === 7 || px === 8) && py >= 1 && py <= 3) return rgb(64, 70, 78, 255);
      return [0, 0, 0, 0];
    },
    soul_torch: (px, py, rand) => {
      if (px >= 6 && px <= 9 && py >= 1 && py <= 5) {
        if (px >= 7 && px <= 8 && py >= 3 && py <= 5) return rgb(196, 252, 255, 255);
        return rgb(48, 204 + rand(84) * 40, 236, 255);
      }
      if (px >= 7 && px <= 8 && py >= 6 && py <= 15) return shade([86, 62, 48], rand(85) * 18 - 9, 255);
      return [0, 0, 0, 0];
    },
    redstone_torch: (px, py, rand) => {
      if (px >= 6 && px <= 9 && py >= 2 && py <= 5) {
        return rgb(246, 48 + rand(86) * 32, 36, 255);
      }
      if (px >= 7 && px <= 8 && py >= 6 && py <= 15) return shade([136, 98, 52], rand(87) * 18 - 9, 255);
      return [0, 0, 0, 0];
    },
    magma_block: (px, py, rand) => {
      const crack = (px + py * 3) % 5 === 0;
      return crack ? shade([246, 134, 24], rand(88) * 20 - 10) : shade([62, 26, 18], rand(89) * 16 - 8);
    },
    copper_ore: (px, py, rand) => orePixel(px, py, rand, ORE_FLECKS_A, [218, 118, 72], [96, 184, 148]),
    redstone_ore: (px, py, rand) => orePixel(px, py, rand, ORE_FLECKS_B, [216, 26, 24], [255, 96, 84]),
    lapis_ore: (px, py, rand) => orePixel(px, py, rand, ORE_FLECKS_A, [34, 72, 186], [76, 132, 244]),
    emerald_ore: (px, py, rand) => orePixel(px, py, rand, ORE_FLECKS_B, [26, 198, 86], [108, 248, 152]),
    copper_block: (px, py, rand) => shade([194, 108, 76], (px === 0 || py === 0 || px === 15 || py === 15 ? -24 : 0) + rand(90) * 16 - 8),
    exposed_copper: (px, py, rand) => shade([156, 126, 104], (px === 0 || py === 0 || px === 15 || py === 15 ? -20 : 0) + rand(91) * 18 - 9),
    weathered_copper: (px, py, rand) => shade([108, 152, 122], (px === 0 || py === 0 || px === 15 || py === 15 ? -20 : 0) + rand(92) * 18 - 9),
    oxidized_copper: (px, py, rand) => shade([82, 166, 136], (px === 0 || py === 0 || px === 15 || py === 15 ? -20 : 0) + rand(93) * 18 - 9),
    farmland_dry: (px, py, rand) => shade([114, 78, 48], (py % 4 === 0 ? -18 : 0) + rand(94) * 16 - 8),
    farmland_wet: (px, py, rand) => shade([76, 48, 28], (py % 4 === 0 ? -16 : 0) + rand(95) * 16 - 8),
    wheat_0: (px, py) => ((px === 4 || px === 8 || px === 11) && py >= 12 ? rgb(98, 174, 52, 255) : [0, 0, 0, 0]),
    wheat_7: (px, py, rand) => {
      if ((px === 3 || px === 6 || px === 9 || px === 12) && py >= 3) {
        return py <= 7 ? shade([224, 194, 74], rand(96) * 20 - 10, 255) : rgb(146, 154, 56, 255);
      }
      return [0, 0, 0, 0];
    },
    fire: (px, py, rand) => {
      const h = 15 - py;
      if (h > 12 || (px + py) % 3 === 0 && h > 7) return [0, 0, 0, 0];
      if (px >= 2 && px <= 13 && h <= 11 - Math.abs(px - 7.5)) {
        return h < 4 ? rgb(255, 242, 132, 255) : rgb(248, 118 + rand(97) * 60, 24, 255);
      }
      return [0, 0, 0, 0];
    },
    anvil: (px, py, rand) => {
      const dark = px === 0 || py === 0 || px === 15 || py === 15 ? -14 : 0;
      return shade([74, 76, 82], dark + rand(98) * 14 - 7);
    },
    concrete_powder: (_px, _py, rand) => shade([188, 192, 196], rand(99) * 28 - 14),
    vines: (px, py, rand) => {
      if ((px % 3 === 1 || py % 4 === 2) && rand(100) > 0.25) {
        const v = 188 + rand(101) * 40 - 20;
        return rgb(v, v, v, 255);
      }
      return [0, 0, 0, 0];
    },
    brown_mushroom: (px, py) => {
      if (py >= 7 && py <= 10 && px >= 4 && px <= 11) return rgb(156, 114, 78, 255);
      if ((px === 7 || px === 8) && py >= 11 && py <= 15) return rgb(216, 204, 184, 255);
      return [0, 0, 0, 0];
    },
    red_mushroom: (px, py) => {
      if (py >= 7 && py <= 10 && px >= 4 && px <= 11) {
        return (px + py) % 4 === 0 ? rgb(244, 240, 236, 255) : rgb(218, 42, 38, 255);
      }
      if ((px === 7 || px === 8) && py >= 11 && py <= 15) return rgb(224, 214, 198, 255);
      return [0, 0, 0, 0];
    },
    coal: (px, py) => (Math.hypot(px - 7.5, py - 7.5) <= 4.5 ? rgb(34, 34, 40, 255) : [0, 0, 0, 0]),
    raw_iron: (px, py) => (Math.hypot(px - 7.5, py - 7.5) <= 4.5 ? rgb(206, 166, 134, 255) : [0, 0, 0, 0]),
    raw_copper: (px, py) => (Math.hypot(px - 7.5, py - 7.5) <= 4.5 ? rgb(214, 118, 72, 255) : [0, 0, 0, 0]),
    raw_gold: (px, py) => (Math.hypot(px - 7.5, py - 7.5) <= 4.5 ? rgb(242, 198, 48, 255) : [0, 0, 0, 0]),
    diamond: (px, py) => (Math.abs(px - 7.5) + Math.abs(py - 7.5) <= 5 ? rgb(72, 236, 232, 255) : [0, 0, 0, 0]),
    emerald: (px, py) => (Math.abs(px - 7.5) <= 3.5 && Math.abs(py - 7.5) <= 4.5 ? rgb(34, 218, 96, 255) : [0, 0, 0, 0]),
    lapis_lazuli: (px, py) => (Math.hypot(px - 7.5, py - 7.5) <= 4.2 ? rgb(44, 88, 212, 255) : [0, 0, 0, 0]),
    redstone: (px, py) => (Math.hypot(px - 7.5, py - 7.5) <= 4.2 ? rgb(224, 34, 28, 255) : [0, 0, 0, 0]),
    wheat_seeds: (px, py) => ((px === 5 && py === 9) || (px === 9 && py === 7) || (px === 7 && py === 11) ? rgb(142, 168, 62, 255) : [0, 0, 0, 0]),
    wheat_item: (px, py) => (px + py >= 12 && px + py <= 18 && px >= 3 && px <= 12 ? rgb(224, 192, 68, 255) : [0, 0, 0, 0]),
    flint: (px, py) => (Math.abs(px - 7.5) + Math.abs(py - 8) <= 4.5 ? rgb(68, 70, 78, 255) : [0, 0, 0, 0]),
    glowstone_dust: (px, py) => (Math.hypot(px - 7.5, py - 7.5) <= 4.2 ? rgb(250, 216, 102, 255) : [0, 0, 0, 0]),
  };

  for (let s = 0; s < 10; s += 1) {
    shaders[`destroy_stage_${s}`] = createDestroyStageShader(s);
  }

  return shaders;
}

function drawHoeIcon(px: number, py: number, head: readonly [number, number, number]): Rgba {
  if (px + py === 15 && px >= 3 && px <= 11 && py >= 4 && py <= 12) {
    return rgb(128, 86, 44, 255);
  }
  if ((py === 3 && px >= 8 && px <= 12) || (py === 4 && px >= 11 && px <= 12)) {
    return rgb(head[0], head[1], head[2], 255);
  }
  return [0, 0, 0, 0];
}

function drawPickaxeIcon(px: number, py: number, head: readonly [number, number, number]): Rgba {
  // Diagonal handle from bottom-left (2,13) toward top-right (12,3)
  if (px + py === 15 && px >= 3 && px <= 11 && py >= 4 && py <= 12) {
    return rgb(128, 86, 44, 255);
  }
  const headArc =
    (py === 2 && px >= 7 && px <= 12) ||
    (py === 3 && px >= 10 && px <= 13) ||
    (px === 13 && py >= 3 && py <= 8) ||
    (px === 12 && py >= 4 && py <= 6);
  if (headArc) {
    return rgb(head[0], head[1], head[2], 255);
  }
  return [0, 0, 0, 0];
}

function drawAxeIcon(px: number, py: number, head: readonly [number, number, number]): Rgba {
  if (px + py === 15 && px >= 3 && px <= 11 && py >= 4 && py <= 12) {
    return rgb(128, 86, 44, 255);
  }
  if (px >= 8 && px <= 13 && py >= 2 && py <= 7 && (px + py >= 12)) {
    return rgb(head[0], head[1], head[2], 255);
  }
  return [0, 0, 0, 0];
}

function drawShovelIcon(px: number, py: number, head: readonly [number, number, number]): Rgba {
  if (px + py === 15 && px >= 3 && px <= 9 && py >= 6 && py <= 12) {
    return rgb(128, 86, 44, 255);
  }
  if (px >= 9 && px <= 13 && py >= 2 && py <= 6) {
    return rgb(head[0], head[1], head[2], 255);
  }
  return [0, 0, 0, 0];
}

function drawSwordIcon(px: number, py: number, blade: readonly [number, number, number]): Rgba {
  if (px + py === 15 && px >= 2 && px <= 4) {
    return rgb(128, 86, 44, 255);
  }
  if ((px === 5 && py === 10) || (px === 4 && py === 9) || (px === 6 && py === 11)) {
    return rgb(104, 72, 36, 255);
  }
  if (px + py === 15 && px >= 6 && px <= 13) {
    return rgb(blade[0], blade[1], blade[2], 255);
  }
  if (px + py === 14 && px >= 7 && px <= 13) {
    return rgb(Math.min(255, blade[0] + 24), Math.min(255, blade[1] + 24), Math.min(255, blade[2] + 24), 255);
  }
  return [0, 0, 0, 0];
}

export function createProceduralAtlas(): ProceduralAtlas {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_SIZE_PX;
  canvas.height = ATLAS_SIZE_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Failed to create 2D context for procedural texture atlas');
  }

  const imgData = ctx.createImageData(ATLAS_SIZE_PX, ATLAS_SIZE_PX);
  const data = imgData.data;
  const shaders = buildTileShaders();

  for (const [tileId, shader] of Object.entries(shaders)) {
    const coord = getAtlasTileCoord(tileId);
    if (coord.id !== tileId) continue;

    const tileSeed = hashCoords3D(777, coord.col, coord.row, 19);
    const ox = coord.col * TILE_SIZE_PX;
    const oy = coord.row * TILE_SIZE_PX;

    for (let py = 0; py < TILE_SIZE_PX; py += 1) {
      for (let px = 0; px < TILE_SIZE_PX; px += 1) {
        const rand = (salt: number): number =>
          (hashCoords3D(tileSeed ^ (salt * 2654435761), px, py, salt) >>> 0) / 4294967296;
        const [r, g, b, a] = shader(px, py, rand);
        const pIdx = ((oy + py) * ATLAS_SIZE_PX + (ox + px)) * 4;
        data[pIdx] = r;
        data[pIdx + 1] = g;
        data[pIdx + 2] = b;
        data[pIdx + 3] = a;
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;

  const drawTileToCanvas = (tileId: string, target: HTMLCanvasElement): void => {
    const tCtx = target.getContext('2d');
    if (!tCtx) return;
    const coord = getAtlasTileCoord(tileId);
    tCtx.imageSmoothingEnabled = false;
    tCtx.clearRect(0, 0, target.width, target.height);
    tCtx.drawImage(
      canvas,
      coord.col * TILE_SIZE_PX,
      coord.row * TILE_SIZE_PX,
      TILE_SIZE_PX,
      TILE_SIZE_PX,
      0,
      0,
      target.width,
      target.height,
    );
  };

  return {
    canvas,
    texture,
    size: ATLAS_SIZE_PX,
    drawTileToCanvas,
    dispose: () => {
      texture.dispose();
    },
  };
}
