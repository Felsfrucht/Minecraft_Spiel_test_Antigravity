import * as THREE from 'three';
import type { VoxelRaycastHit } from '../sim/math/raycast';
import { getBlockSelectionBoxes } from '../sim/registry/blocks';
import { getAtlasTileCoord, getBreakStageTileId } from './meshing/atlasLayout';

const CRACK_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CRACK_FRAG = /* glsl */ `
uniform sampler2D uAtlas;
uniform vec4 uTileBounds;
varying vec2 vUv;

void main() {
  float margin = 0.25 / 512.0;
  vec2 uvMin = vec2(uTileBounds.x + margin, uTileBounds.y + margin);
  vec2 uvMax = vec2(uTileBounds.z - margin, uTileBounds.w - margin);
  vec2 atlasUv = mix(uvMin, uvMax, clamp(vUv, 0.0, 1.0));
  vec4 texel = texture2D(uAtlas, atlasUv);
  if (texel.a < 0.05) {
    discard;
  }
  gl_FragColor = texel;
}
`;

export class BlockOverlayRenderer {
  private readonly outlineGroup = new THREE.Group();
  private readonly lineMaterial: THREE.LineBasicMaterial;
  private readonly boxEdgeGeo: THREE.EdgesGeometry;
  private readonly outlineMeshes: THREE.LineSegments[] = [];

  private readonly crackGroup = new THREE.Group();
  private readonly crackGeo: THREE.BoxGeometry;
  private readonly crackMaterial: THREE.ShaderMaterial;
  private readonly crackMeshes: THREE.Mesh[] = [];

  public constructor(scene: THREE.Scene, atlasTexture: THREE.Texture) {
    this.outlineGroup.name = 'TargetBlockOutline';
    this.outlineGroup.visible = false;
    this.lineMaterial = new THREE.LineBasicMaterial({
      color: 0x000000,
      transparent: false,
      depthTest: true,
    });
    this.boxEdgeGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    scene.add(this.outlineGroup);

    this.crackGroup.name = 'BreakCrackOverlay';
    this.crackGroup.visible = false;
    this.crackGeo = new THREE.BoxGeometry(1, 1, 1);
    const tile0 = getAtlasTileCoord('destroy_stage_0');
    this.crackMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uAtlas: { value: atlasTexture },
        uTileBounds: { value: new THREE.Vector4(tile0.u0, tile0.v0, tile0.u1, tile0.v1) },
      },
      vertexShader: CRACK_VERT,
      fragmentShader: CRACK_FRAG,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    scene.add(this.crackGroup);
  }

  public update(
    targetBlock: VoxelRaycastHit | null,
    breakTarget: { x: number; y: number; z: number } | null,
    breakProgress: number,
    originX: number,
    originZ: number,
  ): void {
    if (!targetBlock) {
      this.outlineGroup.visible = false;
      this.crackGroup.visible = false;
      return;
    }

    const selBoxes = getBlockSelectionBoxes(targetBlock.blockId);
    if (selBoxes.length === 0) {
      this.outlineGroup.visible = false;
      this.crackGroup.visible = false;
      return;
    }

    // 1. Target black wireframe outline
    while (this.outlineMeshes.length < selBoxes.length) {
      const seg = new THREE.LineSegments(this.boxEdgeGeo, this.lineMaterial);
      seg.renderOrder = 6;
      this.outlineMeshes.push(seg);
      this.outlineGroup.add(seg);
    }

    for (let i = 0; i < this.outlineMeshes.length; i += 1) {
      const seg = this.outlineMeshes[i]!;
      const b = selBoxes[i];
      if (!b) {
        seg.visible = false;
        continue;
      }
      seg.visible = true;
      const pad = 0.004;
      const sx = b.maxX - b.minX + pad;
      const sy = b.maxY - b.minY + pad;
      const sz = b.maxZ - b.minZ + pad;
      seg.scale.set(sx, sy, sz);
      seg.position.set(
        targetBlock.blockX - originX + (b.minX + b.maxX) * 0.5,
        targetBlock.blockY + (b.minY + b.maxY) * 0.5,
        targetBlock.blockZ - originZ + (b.minZ + b.maxZ) * 0.5,
      );
    }
    this.outlineGroup.visible = true;

    // 2. 10-stage break crack decals
    const isBreakingTarget =
      breakTarget !== null &&
      breakProgress > 0 &&
      breakTarget.x === targetBlock.blockX &&
      breakTarget.y === targetBlock.blockY &&
      breakTarget.z === targetBlock.blockZ;

    if (!isBreakingTarget) {
      this.crackGroup.visible = false;
      return;
    }

    const stage = Math.max(0, Math.min(9, Math.floor(breakProgress * 10)));
    const tile = getAtlasTileCoord(getBreakStageTileId(stage));
    (this.crackMaterial.uniforms.uTileBounds!.value as THREE.Vector4).set(
      tile.u0,
      tile.v0,
      tile.u1,
      tile.v1,
    );

    while (this.crackMeshes.length < selBoxes.length) {
      const mesh = new THREE.Mesh(this.crackGeo, this.crackMaterial);
      mesh.renderOrder = 7;
      this.crackMeshes.push(mesh);
      this.crackGroup.add(mesh);
    }

    for (let i = 0; i < this.crackMeshes.length; i += 1) {
      const mesh = this.crackMeshes[i]!;
      const b = selBoxes[i];
      if (!b) {
        mesh.visible = false;
        continue;
      }
      mesh.visible = true;
      const pad = 0.006;
      mesh.scale.set(b.maxX - b.minX + pad, b.maxY - b.minY + pad, b.maxZ - b.minZ + pad);
      mesh.position.set(
        targetBlock.blockX - originX + (b.minX + b.maxX) * 0.5,
        targetBlock.blockY + (b.minY + b.maxY) * 0.5,
        targetBlock.blockZ - originZ + (b.minZ + b.maxZ) * 0.5,
      );
    }
    this.crackGroup.visible = true;
  }

  public dispose(): void {
    this.boxEdgeGeo.dispose();
    this.lineMaterial.dispose();
    this.crackGeo.dispose();
    this.crackMaterial.dispose();
  }
}
