import * as THREE from 'three';
import { getBlockDef, type BlockStateId } from '../sim/registry/blocks';
import { getAtlasTileCoord } from './meshing/atlasLayout';
import type { ProceduralAtlas } from './textures/atlasGenerator';

export interface RenderableEntity {
  readonly id: string;
  readonly kind: string;
  readonly blockStateId?: BlockStateId;
  readonly pos: { readonly x: number; readonly y: number; readonly z: number };
}

const ENTITY_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormal;
void main() {
  vUv = uv;
  vNormal = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const ENTITY_FRAG = /* glsl */ `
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

export class EntityRenderer {
  private readonly group = new THREE.Group();
  private readonly atlas: ProceduralAtlas;
  private readonly unitBoxGeo: THREE.BoxGeometry;
  private readonly meshes = new Map<string, { mesh: THREE.Mesh; mats: THREE.ShaderMaterial[]; blockId: number }>();

  public constructor(scene: THREE.Scene, atlas: ProceduralAtlas) {
    this.atlas = atlas;
    this.group.name = 'EntitiesRoot';
    this.unitBoxGeo = new THREE.BoxGeometry(0.98, 0.98, 0.98);
    scene.add(this.group);
  }

  public update(
    entities: readonly RenderableEntity[],
    originX: number,
    originZ: number,
    dayLightFactor: number,
  ): void {
    const activeIds = new Set<string>();
    const brightness = 0.45 + 0.55 * dayLightFactor;

    for (let i = 0; i < entities.length; i += 1) {
      const ent = entities[i]!;
      if (ent.kind !== 'falling_block' || ent.blockStateId === undefined) continue;
      activeIds.add(ent.id);

      let entry = this.meshes.get(ent.id);
      if (!entry || entry.blockId !== ent.blockStateId) {
        if (entry) {
          this.group.remove(entry.mesh);
          for (const m of entry.mats) m.dispose();
        }
        const def = getBlockDef(ent.blockStateId);
        const faces = [
          def.atlasTiles.east,
          def.atlasTiles.west,
          def.atlasTiles.top,
          def.atlasTiles.bottom,
          def.atlasTiles.south,
          def.atlasTiles.north,
        ] as const;
        const mats = faces.map((tileId) => {
          const t = getAtlasTileCoord(tileId);
          return new THREE.ShaderMaterial({
            uniforms: {
              uAtlas: { value: this.atlas.texture },
              uTileBounds: { value: new THREE.Vector4(t.u0, t.v0, t.u1, t.v1) },
              uBrightness: { value: brightness },
            },
            vertexShader: ENTITY_VERT,
            fragmentShader: ENTITY_FRAG,
          });
        });
        const mesh = new THREE.Mesh(this.unitBoxGeo, mats);
        this.group.add(mesh);
        entry = { mesh, mats, blockId: ent.blockStateId };
        this.meshes.set(ent.id, entry);
      }

      for (const m of entry.mats) {
        m.uniforms.uBrightness!.value = brightness;
      }
      entry.mesh.position.set(
        ent.pos.x - originX,
        ent.pos.y + 0.49,
        ent.pos.z - originZ,
      );
    }

    for (const [id, entry] of this.meshes.entries()) {
      if (!activeIds.has(id)) {
        this.group.remove(entry.mesh);
        for (const m of entry.mats) m.dispose();
        this.meshes.delete(id);
      }
    }
  }

  public clear(): void {
    for (const entry of this.meshes.values()) {
      this.group.remove(entry.mesh);
      for (const m of entry.mats) m.dispose();
    }
    this.meshes.clear();
  }

  public dispose(): void {
    this.clear();
    this.unitBoxGeo.dispose();
  }
}
