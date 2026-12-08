import * as THREE from 'three';

const CHUNK_VERTEX_SHADER = /* glsl */ `
attribute vec2 aLocalUv;
attribute vec4 aTileBounds;
attribute vec3 aColor;
attribute vec3 aLight;

varying vec2 vLocalUv;
varying vec4 vTileBounds;
varying vec3 vColor;
varying vec3 vLight;
varying float vDirShade;
varying float vFogDist;

void main() {
  vLocalUv = aLocalUv;
  vTileBounds = aTileBounds;
  vColor = aColor;
  vLight = aLight;

  if (normal.y > 0.5) {
    vDirShade = 1.00;
  } else if (normal.y < -0.5) {
    vDirShade = 0.52;
  } else if (abs(normal.x) > 0.5) {
    vDirShade = 0.74;
  } else {
    vDirShade = 0.84;
  }

  vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
  vFogDist = length(mvPos.xyz);
  gl_Position = projectionMatrix * mvPos;
}
`;

const CHUNK_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uAtlas;
uniform float uDayLightFactor;
uniform vec3 uFogColor;
uniform float uFogNear;
uniform float uFogFar;
uniform float uAlphaTest;

varying vec2 vLocalUv;
varying vec4 vTileBounds;
varying vec3 vColor;
varying vec3 vLight;
varying float vDirShade;
varying float vFogDist;

void main() {
  vec2 tiled = fract(vLocalUv);
  float texelMargin = 0.25 / 512.0;
  vec2 uvMin = vec2(vTileBounds.x + texelMargin, vTileBounds.y + texelMargin);
  vec2 uvMax = vec2(vTileBounds.z - texelMargin, vTileBounds.w - texelMargin);
  vec2 atlasUv = mix(uvMin, uvMax, tiled);
  vec4 texel = texture2D(uAtlas, atlasUv);

  if (uAlphaTest > 0.0 && texel.a < uAlphaTest) {
    discard;
  }

  float skyLevel = clamp(vLight.x, 0.0, 1.0) * clamp(uDayLightFactor, 0.0, 1.0);
  float blockLevel = clamp(vLight.y, 0.0, 1.0);
  float effectiveLight = max(skyLevel, blockLevel);
  float lightCurve = effectiveLight * (0.65 + 0.35 * effectiveLight) * 0.90 + 0.10;

  // Subtle warm tint where blocklight dominates skylight (e.g., torches at night)
  float torchMix = clamp((blockLevel - skyLevel) * 1.4, 0.0, 1.0) * 0.22;
  vec3 lightTint = mix(vec3(1.0, 1.0, 1.0), vec3(1.0, 0.88, 0.72), torchMix);

  float aoFactor = clamp(vLight.z, 0.35, 1.0);
  vec3 litColor = texel.rgb * vColor * vDirShade * aoFactor * lightCurve * lightTint;

  float fogFactor = smoothstep(uFogNear, uFogFar, vFogDist);
  vec3 finalColor = mix(litColor, uFogColor, fogFactor);
  gl_FragColor = vec4(finalColor, texel.a);
}
`;

export interface TerrainMaterials {
  readonly opaque: THREE.ShaderMaterial;
  readonly cutout: THREE.ShaderMaterial;
  readonly translucent: THREE.ShaderMaterial;
  updateEnvironment(params: {
    dayLightFactor: number;
    fogColor: THREE.Color;
    fogNear: number;
    fogFar: number;
  }): void;
  dispose(): void;
}

export function createTerrainMaterials(atlasTexture: THREE.Texture): TerrainMaterials {
  const createPassMaterial = (options: {
    alphaTest: number;
    transparent: boolean;
    depthWrite: boolean;
    side: THREE.Side;
  }): THREE.ShaderMaterial =>
    new THREE.ShaderMaterial({
      uniforms: {
        uAtlas: { value: atlasTexture },
        uDayLightFactor: { value: 1.0 },
        uFogColor: { value: new THREE.Color(0x9bc4ff) },
        uFogNear: { value: 42.0 },
        uFogFar: { value: 68.0 },
        uAlphaTest: { value: options.alphaTest },
      },
      vertexShader: CHUNK_VERTEX_SHADER,
      fragmentShader: CHUNK_FRAGMENT_SHADER,
      transparent: options.transparent,
      depthWrite: options.depthWrite,
      depthTest: true,
      side: options.side,
    });

  const opaque = createPassMaterial({
    alphaTest: 0.0,
    transparent: false,
    depthWrite: true,
    side: THREE.FrontSide,
  });

  const cutout = createPassMaterial({
    alphaTest: 0.5,
    transparent: false,
    depthWrite: true,
    side: THREE.DoubleSide,
  });

  const translucent = createPassMaterial({
    alphaTest: 0.0,
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
  });

  const allMaterials = [opaque, cutout, translucent] as const;

  return {
    opaque,
    cutout,
    translucent,
    updateEnvironment: ({ dayLightFactor, fogColor, fogNear, fogFar }) => {
      for (const mat of allMaterials) {
        mat.uniforms.uDayLightFactor!.value = dayLightFactor;
        (mat.uniforms.uFogColor!.value as THREE.Color).copy(fogColor);
        mat.uniforms.uFogNear!.value = fogNear;
        mat.uniforms.uFogFar!.value = fogFar;
      }
    },
    dispose: () => {
      for (const mat of allMaterials) {
        mat.dispose();
      }
    },
  };
}
