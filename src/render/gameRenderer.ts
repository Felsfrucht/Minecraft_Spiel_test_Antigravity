import * as THREE from 'three';
import { getLookDirection, worldToChunkCoord } from '../sim/math/coords';
import { raycastVoxels } from '../sim/math/raycast';
import { getBiomeDef } from '../sim/registry/biomes';
import { getBlockCollisionBoxes, getBlockDef } from '../sim/registry/blocks';
import { getItemDef } from '../sim/registry/items';
import type { PlayerSnapshot, SimulationSnapshot } from '../sim/simulationWorld';
import type { WorldStore } from '../sim/world/worldStore';
import type { ChunkWorkerPool } from '../workers/workerPool';
import { BlockOverlayRenderer } from './blockOverlay';
import { ChunkMeshManager } from './chunkMeshManager';
import { EntityRenderer, type RenderableEntity } from './entityRenderer';
import { createTerrainMaterials, type TerrainMaterials } from './materials';
import { getAtlasTileCoord } from './meshing/atlasLayout';
import { SkyRenderer } from './skyRenderer';
import { createProceduralAtlas, type ProceduralAtlas } from './textures/atlasGenerator';

export type CameraPerspective = 'first_person' | 'third_person_back' | 'third_person_front';

const PERSPECTIVE_ORDER: readonly CameraPerspective[] = [
  'first_person',
  'third_person_back',
  'third_person_front',
];

const BASE_FOV_DEG = 75;
const SPRINT_FOV_DEG = 86;
const THIRD_PERSON_DISTANCE = 4.0;
const ORIGIN_SNAP_STEP = 1024;

const VIEWMODEL_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormal;
void main() {
  vUv = uv;
  vNormal = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const VIEWMODEL_FRAG = /* glsl */ `
uniform sampler2D uAtlas;
uniform vec4 uTileBounds;
uniform float uBrightness;
varying vec2 vUv;
varying vec3 vNormal;

void main() {
  float margin = 0.25 / 512.0;
  vec2 uvMin = vec2(uTileBounds.x + margin, uTileBounds.y + margin);
  vec2 uvMax = vec2(uTileBounds.z - margin, uTileBounds.w - margin);
  vec4 texel = texture2D(uAtlas, mix(uvMin, uvMax, clamp(vUv, 0.0, 1.0)));
  if (texel.a < 0.2) {
    discard;
  }
  float shade = vNormal.y > 0.5 ? 1.0 : (vNormal.y < -0.5 ? 0.62 : (abs(vNormal.x) > 0.5 ? 0.78 : 0.88));
  gl_FragColor = vec4(texel.rgb * shade * uBrightness, 1.0);
}
`;

function createHandSkinTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 16;
  c.height = 16;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(16, 16);
  for (let y = 0; y < 16; y += 1) {
    for (let x = 0; x < 16; x += 1) {
      const idx = (y * 16 + x) * 4;
      const noise = ((x * 17 + y * 31) % 5) * 4 - 8;
      if (y < 5) {
        // Teal shirt sleeve with cuff stripe
        const cuff = y === 4 ? -24 : 0;
        img.data[idx] = Math.max(0, Math.min(255, 34 + cuff + noise));
        img.data[idx + 1] = Math.max(0, Math.min(255, 138 + cuff + noise));
        img.data[idx + 2] = Math.max(0, Math.min(255, 156 + cuff + noise));
      } else {
        // Warm skin hand with knuckle shading
        const edge = x === 0 || x === 15 || y === 15 ? -18 : 0;
        img.data[idx] = Math.max(0, Math.min(255, 218 + edge + noise));
        img.data[idx + 1] = Math.max(0, Math.min(255, 168 + edge + noise));
        img.data[idx + 2] = Math.max(0, Math.min(255, 128 + edge + noise));
      }
      img.data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

interface PlayerAvatarRig {
  readonly root: THREE.Group;
  readonly bodyGroup: THREE.Group;
  readonly headPivot: THREE.Group;
  readonly leftArm: THREE.Mesh;
  readonly rightArm: THREE.Mesh;
  readonly leftLeg: THREE.Mesh;
  readonly rightLeg: THREE.Mesh;
  readonly geometries: THREE.BufferGeometry[];
  readonly materials: THREE.Material[];
}

function createPlayerAvatarRig(): PlayerAvatarRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];

  const makeMat = (hex: number): THREE.MeshLambertMaterial => {
    const m = new THREE.MeshLambertMaterial({ color: hex });
    materials.push(m);
    return m;
  };

  const skinMat = makeMat(0xd6a37a);
  const hairMat = makeMat(0x4b311d);
  const shirtMat = makeMat(0x238a9c);
  const sleeveMat = makeMat(0x1b6d7c);
  const pantsMat = makeMat(0x2f437e);
  const shoeMat = makeMat(0x4a4a52);
  const eyeWhiteMat = makeMat(0xf4f6fa);
  const eyePupilMat = makeMat(0x284e94);

  // Legs (0.24 x 0.72 x 0.24)
  const legGeo = new THREE.BoxGeometry(0.24, 0.72, 0.24);
  legGeo.translate(0, -0.36, 0);
  geometries.push(legGeo);

  const leftLeg = new THREE.Mesh(legGeo, pantsMat);
  leftLeg.position.set(-0.13, 0.72, 0);
  const rightLeg = new THREE.Mesh(legGeo, pantsMat);
  rightLeg.position.set(0.13, 0.72, 0);

  const shoeGeo = new THREE.BoxGeometry(0.25, 0.14, 0.25);
  geometries.push(shoeGeo);
  const leftShoe = new THREE.Mesh(shoeGeo, shoeMat);
  leftShoe.position.set(0, -0.65, 0);
  leftLeg.add(leftShoe);
  const rightShoe = new THREE.Mesh(shoeGeo, shoeMat);
  rightShoe.position.set(0, -0.65, 0);
  rightLeg.add(rightShoe);

  // Torso (0.48 x 0.72 x 0.24)
  const torsoGeo = new THREE.BoxGeometry(0.48, 0.72, 0.24);
  geometries.push(torsoGeo);
  const torso = new THREE.Mesh(torsoGeo, shirtMat);
  torso.position.set(0, 1.08, 0);

  // Arms (0.20 x 0.68 x 0.20)
  const armGeo = new THREE.BoxGeometry(0.2, 0.68, 0.2);
  armGeo.translate(0, -0.28, 0);
  geometries.push(armGeo);
  const handTipGeo = new THREE.BoxGeometry(0.21, 0.22, 0.21);
  geometries.push(handTipGeo);

  const leftArm = new THREE.Mesh(armGeo, sleeveMat);
  leftArm.position.set(-0.35, 1.38, 0);
  const leftHandTip = new THREE.Mesh(handTipGeo, skinMat);
  leftHandTip.position.set(0, -0.51, 0);
  leftArm.add(leftHandTip);

  const rightArm = new THREE.Mesh(armGeo, sleeveMat);
  rightArm.position.set(0.35, 1.38, 0);
  const rightHandTip = new THREE.Mesh(handTipGeo, skinMat);
  rightHandTip.position.set(0, -0.51, 0);
  rightArm.add(rightHandTip);

  // Head pivot at neck Y=1.44 (0.48 x 0.48 x 0.48)
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.44, 0);
  const headGeo = new THREE.BoxGeometry(0.46, 0.46, 0.46);
  geometries.push(headGeo);
  const headMesh = new THREE.Mesh(headGeo, skinMat);
  headMesh.position.set(0, 0.23, 0);
  headPivot.add(headMesh);

  // Hair cap (top & back) facing -Z
  const hairTopGeo = new THREE.BoxGeometry(0.48, 0.14, 0.48);
  geometries.push(hairTopGeo);
  const hairTop = new THREE.Mesh(hairTopGeo, hairMat);
  hairTop.position.set(0, 0.42, 0);
  headPivot.add(hairTop);

  const hairBackGeo = new THREE.BoxGeometry(0.48, 0.34, 0.12);
  geometries.push(hairBackGeo);
  const hairBack = new THREE.Mesh(hairBackGeo, hairMat);
  hairBack.position.set(0, 0.26, 0.19);
  headPivot.add(hairBack);

  // Eyes facing -Z (forward direction at yaw=0)
  const eyeGeo = new THREE.BoxGeometry(0.1, 0.07, 0.04);
  const pupilGeo = new THREE.BoxGeometry(0.05, 0.07, 0.05);
  geometries.push(eyeGeo, pupilGeo);

  const eyeL = new THREE.Mesh(eyeGeo, eyeWhiteMat);
  eyeL.position.set(-0.11, 0.24, -0.22);
  const eyeR = new THREE.Mesh(eyeGeo, eyeWhiteMat);
  eyeR.position.set(0.11, 0.24, -0.22);
  const pupilL = new THREE.Mesh(pupilGeo, eyePupilMat);
  pupilL.position.set(-0.1, 0.24, -0.225);
  const pupilR = new THREE.Mesh(pupilGeo, eyePupilMat);
  pupilR.position.set(0.1, 0.24, -0.225);
  headPivot.add(eyeL, eyeR, pupilL, pupilR);

  bodyGroup.add(leftLeg, rightLeg, torso, leftArm, rightArm, headPivot);

  return {
    root,
    bodyGroup,
    headPivot,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    geometries,
    materials,
  };
}

export class GameRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;

  private readonly viewmodelScene = new THREE.Scene();
  private readonly viewmodelCamera: THREE.PerspectiveCamera;
  private readonly handGroup = new THREE.Group();
  private readonly handArmMesh: THREE.Mesh;
  private readonly handBlockMesh: THREE.Mesh;
  private readonly handItemMesh: THREE.Mesh;
  private readonly handBlockMaterials: THREE.ShaderMaterial[];
  private readonly handItemMaterial: THREE.ShaderMaterial;
  private readonly handSkinTexture: THREE.CanvasTexture;

  private readonly atlas: ProceduralAtlas;
  private readonly terrainMaterials: TerrainMaterials;
  private readonly chunkMeshManager: ChunkMeshManager;
  private readonly skyRenderer: SkyRenderer;
  private readonly blockOverlay: BlockOverlayRenderer;
  private readonly entityRenderer: EntityRenderer;
  private readonly avatarRig: PlayerAvatarRig;

  private perspective: CameraPerspective = 'first_person';
  private currentFov = BASE_FOV_DEG;
  private swingProgress = 0;
  private isSwinging = false;
  private walkPhase = 0;
  private lastHeldSignature = '';
  private originX = 0;
  private originZ = 0;
  private width = 1280;
  private height = 720;
  private readonly dpr: number;
  private disposed = false;

  public constructor(canvas: HTMLCanvasElement, requestedDpr?: number) {
    this.canvas = canvas;
    const rawDpr =
      requestedDpr !== undefined && Number.isFinite(requestedDpr)
        ? requestedDpr
        : Math.min(window.devicePixelRatio || 1, 2);
    this.dpr = Math.max(0.5, Math.min(4, rawDpr));

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      powerPreference: 'high-performance',
    });
    this.renderer.autoClear = false;
    this.renderer.setPixelRatio(this.dpr);

    this.width = Math.max(32, canvas.clientWidth || window.innerWidth || 1280);
    this.height = Math.max(32, canvas.clientHeight || window.innerHeight || 720);
    this.renderer.setSize(this.width, this.height, false);

    this.camera = new THREE.PerspectiveCamera(BASE_FOV_DEG, this.width / this.height, 0.08, 420);
    this.camera.rotation.order = 'YXZ';

    this.viewmodelCamera = new THREE.PerspectiveCamera(65, this.width / this.height, 0.05, 10);

    // Lighting for 3rd-person player avatar
    const ambient = new THREE.AmbientLight(0xffffff, 0.72);
    const sunLight = new THREE.DirectionalLight(0xfff6e5, 0.9);
    sunLight.position.set(1, 2, 0.7);
    this.scene.add(ambient, sunLight);

    this.atlas = createProceduralAtlas();
    this.terrainMaterials = createTerrainMaterials(this.atlas.texture);
    this.chunkMeshManager = new ChunkMeshManager(this.scene, this.terrainMaterials);
    this.skyRenderer = new SkyRenderer(this.scene);
    this.blockOverlay = new BlockOverlayRenderer(this.scene, this.atlas.texture);
    this.entityRenderer = new EntityRenderer(this.scene, this.atlas);

    this.avatarRig = createPlayerAvatarRig();
    this.avatarRig.root.visible = false;
    this.scene.add(this.avatarRig.root);

    // 1st-person viewmodel setup (lower-right corner)
    this.handSkinTexture = createHandSkinTexture();
    const armMat = new THREE.MeshBasicMaterial({ map: this.handSkinTexture });
    const armGeo = new THREE.BoxGeometry(0.17, 0.42, 0.17);
    this.handArmMesh = new THREE.Mesh(armGeo, armMat);
    this.handArmMesh.position.set(0.02, -0.02, 0.0);
    this.handArmMesh.rotation.set(-0.55, 0.35, 0.28);

    const makeVmMat = (tileId: string): THREE.ShaderMaterial => {
      const tile = getAtlasTileCoord(tileId);
      return new THREE.ShaderMaterial({
        uniforms: {
          uAtlas: { value: this.atlas.texture },
          uTileBounds: { value: new THREE.Vector4(tile.u0, tile.v0, tile.u1, tile.v1) },
          uBrightness: { value: 1.0 },
        },
        vertexShader: VIEWMODEL_VERT,
        fragmentShader: VIEWMODEL_FRAG,
        side: THREE.DoubleSide,
      });
    };

    // Three.js BoxGeometry material order: +X, -X, +Y, -Y, +Z, -Z
    this.handBlockMaterials = [
      makeVmMat('stone'),
      makeVmMat('stone'),
      makeVmMat('stone'),
      makeVmMat('stone'),
      makeVmMat('stone'),
      makeVmMat('stone'),
    ];
    const blockGeo = new THREE.BoxGeometry(0.24, 0.24, 0.24);
    this.handBlockMesh = new THREE.Mesh(blockGeo, this.handBlockMaterials);
    this.handBlockMesh.position.set(-0.02, 0.04, -0.04);
    this.handBlockMesh.rotation.set(0.22, -0.62, 0.08);
    this.handBlockMesh.visible = false;

    this.handItemMaterial = makeVmMat('wooden_pickaxe');
    const itemGeo = new THREE.PlaneGeometry(0.30, 0.30);
    this.handItemMesh = new THREE.Mesh(itemGeo, this.handItemMaterial);
    this.handItemMesh.position.set(-0.02, 0.06, -0.03);
    this.handItemMesh.rotation.set(0.08, -0.45, 0.12);
    this.handItemMesh.visible = false;

    this.handGroup.add(this.handArmMesh, this.handBlockMesh, this.handItemMesh);
    this.handGroup.position.set(0.43, -0.33, -0.66);
    this.viewmodelScene.add(this.handGroup);
  }

  public getPerspective(): CameraPerspective {
    return this.perspective;
  }

  public cyclePerspective(): CameraPerspective {
    const idx = PERSPECTIVE_ORDER.indexOf(this.perspective);
    this.perspective = PERSPECTIVE_ORDER[(idx + 1) % PERSPECTIVE_ORDER.length]!;
    return this.perspective;
  }

  public resetPerspective(): void {
    this.perspective = 'first_person';
    this.currentFov = BASE_FOV_DEG;
    this.camera.fov = BASE_FOV_DEG;
    this.camera.updateProjectionMatrix();
  }

  public triggerSwing(): void {
    this.isSwinging = true;
    this.swingProgress = 0.12;
  }

  public resize(width: number, height: number): void {
    if (this.disposed) return;
    const w = Math.max(32, Math.floor(width));
    const h = Math.max(32, Math.floor(height));
    if (w === this.width && h === this.height) {
      return;
    }
    this.width = w;
    this.height = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.viewmodelCamera.aspect = w / h;
    this.viewmodelCamera.updateProjectionMatrix();
  }

  public setWorkerPool(pool: ChunkWorkerPool | null): void {
    this.chunkMeshManager.setWorkerPool(pool);
  }

  public getAtlas(): ProceduralAtlas {
    return this.atlas;
  }

  public getMeshedChunkCount(): number {
    return this.chunkMeshManager.getMeshedChunkCount();
  }

  public clearWorldMeshes(): void {
    this.chunkMeshManager.clearAll();
    this.entityRenderer.clear();
  }

  public updateHeldItemVisual(player: PlayerSnapshot, dayLightFactor: number): void {
    const stack = player.hotbar[player.selectedSlot] ?? null;
    const sig = stack ? stack.itemId : '__empty__';
    if (sig !== this.lastHeldSignature) {
      this.lastHeldSignature = sig;
      const itemDef = stack ? getItemDef(stack.itemId) : undefined;
      if (!stack || !itemDef) {
        this.handArmMesh.visible = true;
        this.handBlockMesh.visible = false;
        this.handItemMesh.visible = false;
      } else if (
        itemDef.placesBlock !== undefined &&
        itemDef.id !== 'water_bucket' &&
        itemDef.id !== 'lava_bucket' &&
        itemDef.id !== 'wheat_seeds'
      ) {
        const blockDef = getBlockDef(itemDef.placesBlock);
        const faceOrder = [
          blockDef.atlasTiles.east,
          blockDef.atlasTiles.west,
          blockDef.atlasTiles.top,
          blockDef.atlasTiles.bottom,
          blockDef.atlasTiles.south,
          blockDef.atlasTiles.north,
        ] as const;
        for (let i = 0; i < 6; i += 1) {
          const tile = getAtlasTileCoord(faceOrder[i]!);
          (this.handBlockMaterials[i]!.uniforms.uTileBounds!.value as THREE.Vector4).set(
            tile.u0,
            tile.v0,
            tile.u1,
            tile.v1,
          );
        }
        this.handArmMesh.visible = false;
        this.handBlockMesh.visible = true;
        this.handItemMesh.visible = false;
      } else {
        const tile = getAtlasTileCoord(itemDef.id);
        (this.handItemMaterial.uniforms.uTileBounds!.value as THREE.Vector4).set(
          tile.u0,
          tile.v0,
          tile.u1,
          tile.v1,
        );
        this.handArmMesh.visible = false;
        this.handBlockMesh.visible = false;
        this.handItemMesh.visible = true;
      }
    }

    const brightness = 0.45 + 0.55 * dayLightFactor;
    for (const m of this.handBlockMaterials) {
      m.uniforms.uBrightness!.value = brightness;
    }
    this.handItemMaterial.uniforms.uBrightness!.value = brightness;
  }

  public render(
    world: WorldStore,
    prevPlayer: PlayerSnapshot,
    snapshot: SimulationSnapshot,
    alpha: number,
    dtSec: number,
    viewYaw: number,
    viewPitch: number,
    renderDistance: number,
    immediateMeshOnly = false,
  ): void {
    if (this.disposed) return;

    // Check responsive canvas resize
    const rectW = Math.max(32, Math.floor(this.canvas.clientWidth || window.innerWidth || this.width));
    const rectH = Math.max(32, Math.floor(this.canvas.clientHeight || window.innerHeight || this.height));
    if (rectW !== this.width || rectH !== this.height) {
      this.resize(rectW, rectH);
    }

    const p = snapshot.player;
    const clampedAlpha = Math.max(0, Math.min(1, alpha));

    const interpX = prevPlayer.pos.x + (p.pos.x - prevPlayer.pos.x) * clampedAlpha;
    const interpY = prevPlayer.pos.y + (p.pos.y - prevPlayer.pos.y) * clampedAlpha;
    const interpZ = prevPlayer.pos.z + (p.pos.z - prevPlayer.pos.z) * clampedAlpha;
    const interpEye =
      prevPlayer.eyeHeight + (p.eyeHeight - prevPlayer.eyeHeight) * clampedAlpha;

    // Snap float32 render origin in 1024-block steps so ±30,000,000 coords never suffer float32 jitter
    const nextOriginX = Math.floor(interpX / ORIGIN_SNAP_STEP) * ORIGIN_SNAP_STEP;
    const nextOriginZ = Math.floor(interpZ / ORIGIN_SNAP_STEP) * ORIGIN_SNAP_STEP;
    if (nextOriginX !== this.originX || nextOriginZ !== this.originZ) {
      this.originX = nextOriginX;
      this.originZ = nextOriginZ;
    }
    this.chunkMeshManager.setOrigin(this.originX, this.originZ);

    // Update dirty terrain sub-chunk meshes around player
    const playerCx = worldToChunkCoord(interpX);
    const playerCz = worldToChunkCoord(interpZ);
    if (immediateMeshOnly) {
      this.chunkMeshManager.update(world, snapshot.dimension, playerCx, playerCz, 32, 16);
    } else {
      this.chunkMeshManager.update(world, snapshot.dimension, playerCx, playerCz, 24, 10);
    }

    // Dynamic FOV (sprint widening + smooth restore)
    const targetFov = p.sprinting ? SPRINT_FOV_DEG : BASE_FOV_DEG;
    const fovLerp = Math.min(1, Math.max(0.05, dtSec * 12));
    this.currentFov += (targetFov - this.currentFov) * fovLerp;
    if (Math.abs(this.camera.fov - this.currentFov) > 0.02) {
      this.camera.fov = this.currentFov;
      this.camera.updateProjectionMatrix();
    }

    // Position camera according to F5 perspective
    const relEyeX = interpX - this.originX;
    const relEyeY = interpY + interpEye;
    const relEyeZ = interpZ - this.originZ;
    const lookDir = getLookDirection(viewYaw, viewPitch);

    if (this.perspective === 'first_person') {
      this.camera.position.set(relEyeX, relEyeY, relEyeZ);
      this.camera.rotation.set(viewPitch, viewYaw, 0, 'YXZ');
      this.avatarRig.root.visible = false;
    } else {
      const sign = this.perspective === 'third_person_back' ? -1 : 1;
      const rayDir = {
        x: lookDir.x * sign,
        y: lookDir.y * sign,
        z: lookDir.z * sign,
      };
      const hit = raycastVoxels(
        { x: interpX, y: interpY + interpEye, z: interpZ },
        rayDir,
        THIRD_PERSON_DISTANCE,
        (bx, by, bz) => {
          const blockId = world.getBlock(bx, by, bz, snapshot.dimension);
          if (blockId === 0) return null;
          const def = getBlockDef(blockId);
          if (!def.solid) return null;
          const boxes = getBlockCollisionBoxes(blockId);
          if (boxes.length === 0) return null;
          return { blockId, boxes };
        },
      );
      const dist = hit !== null ? Math.max(0.45, hit.distance - 0.25) : THIRD_PERSON_DISTANCE;
      this.camera.position.set(
        relEyeX + rayDir.x * dist,
        relEyeY + rayDir.y * dist,
        relEyeZ + rayDir.z * dist,
      );
      this.camera.lookAt(relEyeX, relEyeY, relEyeZ);

      // Update rigged player avatar
      this.avatarRig.root.visible = p.gameMode !== 'spectator';
      this.avatarRig.root.position.set(relEyeX, interpY, relEyeZ);
      this.avatarRig.root.rotation.y = viewYaw;
      this.avatarRig.headPivot.rotation.x = viewPitch;

      if (p.sneaking) {
        this.avatarRig.bodyGroup.position.y = -0.18;
        this.avatarRig.bodyGroup.rotation.x = 0.22;
      } else {
        this.avatarRig.bodyGroup.position.y = 0;
        this.avatarRig.bodyGroup.rotation.x = 0;
      }

      const horizSpeed = Math.hypot(p.vel.x, p.vel.z);
      if (horizSpeed > 0.2) {
        this.walkPhase += dtSec * horizSpeed * 2.2;
      } else {
        this.walkPhase = 0;
      }
      const limbSwing = horizSpeed > 0.2 ? Math.sin(this.walkPhase) * 0.65 : 0;
      this.avatarRig.leftLeg.rotation.x = limbSwing;
      this.avatarRig.rightLeg.rotation.x = -limbSwing;
      this.avatarRig.leftArm.rotation.x = -limbSwing * 0.8;
      this.avatarRig.rightArm.rotation.x =
        limbSwing * 0.8 - (this.isSwinging ? Math.sin(this.swingProgress * Math.PI) * 1.1 : 0);
    }

    // Update sky, sun/moon/stars, drifting clouds, precipitation, and horizon fog
    const biomeDef = getBiomeDef(snapshot.biome);
    const isColdBiome =
      biomeDef.temperature <= 0.25 || (biomeDef.id === 'mountains' && p.pos.y >= 95);
    const skyEnv = this.skyRenderer.update(
      this.camera.position,
      this.originX,
      this.originZ,
      snapshot.dayTime,
      snapshot.totalTime,
      clampedAlpha,
      snapshot.weather,
      renderDistance,
      isColdBiome,
    );
    this.terrainMaterials.updateEnvironment(skyEnv);
    this.scene.background = skyEnv.fogColor;

    this.entityRenderer.update(
      snapshot.entities as readonly RenderableEntity[],
      this.originX,
      this.originZ,
      skyEnv.dayLightFactor,
    );

    // Update block outline wireframe & 10-stage break crack decals
    this.blockOverlay.update(
      snapshot.targetBlock,
      p.breakTarget,
      p.breakProgress,
      this.originX,
      this.originZ,
    );

    // Update 1st-person hand / held item swing animation
    if (this.isSwinging) {
      this.swingProgress += Math.max(0.016, dtSec) * 3.8;
      if (this.swingProgress >= 1) {
        this.isSwinging = false;
        this.swingProgress = 0;
      }
    }
    const swingSin = this.isSwinging ? Math.sin(this.swingProgress * Math.PI) : 0;
    const horizSpeed = Math.hypot(p.vel.x, p.vel.z);
    const bob =
      this.perspective === 'first_person' && horizSpeed > 0.4 && p.onGround
        ? Math.sin(performance.now() * 0.011) * 0.014
        : 0;
    this.handGroup.position.set(
      0.43 - swingSin * 0.14,
      -0.33 - swingSin * 0.08 + bob,
      -0.66 - swingSin * 0.16,
    );
    this.handGroup.rotation.set(-swingSin * 0.85, swingSin * 0.35, swingSin * 0.25);
    this.updateHeldItemVisual(p, skyEnv.dayLightFactor);

    // Render world scene, then depth-cleared 1st-person hand viewmodel
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    if (this.perspective === 'first_person' && p.gameMode !== 'spectator') {
      this.renderer.clearDepth();
      this.renderer.render(this.viewmodelScene, this.viewmodelCamera);
    }
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.chunkMeshManager.dispose();
    this.entityRenderer.dispose();
    this.terrainMaterials.dispose();
    this.skyRenderer.dispose();
    this.blockOverlay.dispose();
    this.atlas.dispose();
    this.handSkinTexture.dispose();
    this.handArmMesh.geometry.dispose();
    (this.handArmMesh.material as THREE.Material).dispose();
    this.handBlockMesh.geometry.dispose();
    for (const m of this.handBlockMaterials) m.dispose();
    this.handItemMesh.geometry.dispose();
    this.handItemMaterial.dispose();
    for (const g of this.avatarRig.geometries) g.dispose();
    for (const m of this.avatarRig.materials) m.dispose();
    this.renderer.dispose();
  }
}
