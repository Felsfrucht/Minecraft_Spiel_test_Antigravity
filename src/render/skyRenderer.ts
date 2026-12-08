import * as THREE from 'three';
import type { WeatherKind } from '../sim/commands/commandEngine';
import { DAY_LENGTH_TICKS } from '../sim/math/coords';
import { createMulberry32 } from '../sim/math/prng';

const SKY_DOME_VERTEX = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vWorldDir = normalize(position);
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = clip.xyww;
}
`;

const SKY_DOME_FRAGMENT = /* glsl */ `
uniform vec3 uZenithColor;
uniform vec3 uHorizonColor;
uniform vec3 uGlowColor;
uniform float uGlowStrength;
uniform vec3 uSunDir;

varying vec3 vWorldDir;

void main() {
  float h = clamp(vWorldDir.y, 0.0, 1.0);
  float curve = sqrt(h);
  vec3 col = mix(uHorizonColor, uZenithColor, curve);

  if (uGlowStrength > 0.001) {
    float horizonBand = 1.0 - smoothstep(0.0, 0.45, abs(vWorldDir.y));
    float sunAlign = max(0.0, dot(normalize(vWorldDir), normalize(uSunDir)));
    float glow = horizonBand * (0.35 + 0.65 * (sunAlign * sunAlign)) * uGlowStrength;
    col = mix(col, uGlowColor, clamp(glow, 0.0, 0.85));
  }

  gl_FragColor = vec4(col, 1.0);
}
`;

export interface SkyEnvironmentState {
  dayLightFactor: number;
  fogColor: THREE.Color;
  fogNear: number;
  fogFar: number;
}

const DAY_ZENITH = new THREE.Color(0x4c8cf5);
const DAY_HORIZON = new THREE.Color(0x9bc4ff);
const TWILIGHT_ZENITH = new THREE.Color(0x3a3f78);
const TWILIGHT_HORIZON = new THREE.Color(0xd97343);
const NIGHT_ZENITH = new THREE.Color(0x050919);
const NIGHT_HORIZON = new THREE.Color(0x0e1630);
const SUNSET_GLOW = new THREE.Color(0xff7738);
const SUNRISE_GLOW = new THREE.Color(0xff9a52);
const RAIN_GRAY = new THREE.Color(0x525d6b);
const THUNDER_GRAY = new THREE.Color(0x282f3a);

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function buildMergedCloudsGeometry(): THREE.BufferGeometry {
  const cloudRng = createMulberry32(4242);
  const positions: number[] = [];
  const indices: number[] = [];
  let vertOffset = 0;

  for (let i = 0; i < 36; i += 1) {
    const w = 12 + Math.floor(cloudRng() * 20);
    const d = 10 + Math.floor(cloudRng() * 16);
    const cx = (cloudRng() - 0.5) * 320;
    const cz = (cloudRng() - 0.5) * 320;
    const box = new THREE.BoxGeometry(w, 3.2, d);
    box.translate(cx, 0, cz);
    const posAttr = box.getAttribute('position');
    const idxAttr = box.getIndex();
    for (let k = 0; k < posAttr.count; k += 1) {
      positions.push(posAttr.getX(k), posAttr.getY(k), posAttr.getZ(k));
    }
    if (idxAttr) {
      for (let k = 0; k < idxAttr.count; k += 1) {
        indices.push(idxAttr.getX(k) + vertOffset);
      }
    }
    vertOffset += posAttr.count;
    box.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setIndex(indices);
  merged.computeBoundingSphere();
  return merged;
}

export class SkyRenderer {
  private readonly group = new THREE.Group();
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly skyMesh: THREE.Mesh;
  private readonly sunMesh: THREE.Mesh;
  private readonly moonMesh: THREE.Mesh;
  private readonly starPoints: THREE.Points;
  private readonly starMaterial: THREE.PointsMaterial;
  private readonly cloudsMesh: THREE.Mesh;
  private readonly cloudMaterial: THREE.MeshBasicMaterial;
  private readonly precipPoints: THREE.Points;
  private readonly precipMaterial: THREE.PointsMaterial;
  private readonly precipBasePositions: Float32Array;
  private readonly zenithColor = new THREE.Color();
  private readonly horizonColor = new THREE.Color();
  private readonly glowColor = new THREE.Color();
  private readonly fogColor = new THREE.Color();
  private readonly sunDir = new THREE.Vector3();

  public constructor(scene: THREE.Scene) {
    this.group.name = 'SkyEnvironment';

    this.skyMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uZenithColor: { value: new THREE.Color(DAY_ZENITH) },
        uHorizonColor: { value: new THREE.Color(DAY_HORIZON) },
        uGlowColor: { value: new THREE.Color(SUNSET_GLOW) },
        uGlowStrength: { value: 0 },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      },
      vertexShader: SKY_DOME_VERTEX,
      fragmentShader: SKY_DOME_FRAGMENT,
      side: THREE.BackSide,
      depthTest: true,
      depthFunc: THREE.LessEqualDepth,
      depthWrite: false,
      fog: false,
    });

    const domeGeo = new THREE.SphereGeometry(280, 24, 16);
    this.skyMesh = new THREE.Mesh(domeGeo, this.skyMaterial);
    this.skyMesh.renderOrder = 1;
    this.skyMesh.frustumCulled = false;
    this.group.add(this.skyMesh);

    const sunGeo = new THREE.PlaneGeometry(24, 24);
    const sunMat = new THREE.MeshBasicMaterial({
      color: 0xfff3a8,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: false,
      fog: false,
    });
    this.sunMesh = new THREE.Mesh(sunGeo, sunMat);
    this.sunMesh.renderOrder = 3;
    this.group.add(this.sunMesh);

    const moonGeo = new THREE.PlaneGeometry(18, 18);
    const moonMat = new THREE.MeshBasicMaterial({
      color: 0xdce6f5,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: false,
      fog: false,
    });
    this.moonMesh = new THREE.Mesh(moonGeo, moonMat);
    this.moonMesh.renderOrder = 3;
    this.group.add(this.moonMesh);

    // Deterministic seeded starfield
    const starRng = createMulberry32(90210);
    const starCount = 360;
    const starPositions = new Float32Array(starCount * 3);
    for (let i = 0; i < starCount; i += 1) {
      const theta = starRng() * Math.PI * 2;
      const phi = Math.acos(starRng() * 0.92 + 0.08);
      const r = 250;
      starPositions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPositions[i * 3 + 1] = r * Math.cos(phi);
      starPositions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    this.starMaterial = new THREE.PointsMaterial({
      color: 0xeef4ff,
      size: 2.0,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0,
      depthTest: true,
      depthWrite: false,
      fog: false,
    });
    this.starPoints = new THREE.Points(starGeo, this.starMaterial);
    this.starPoints.renderOrder = 2;
    this.group.add(this.starPoints);

    // Precipitation particle cloud around camera
    const precipRng = createMulberry32(77123);
    const precipCount = 600;
    this.precipBasePositions = new Float32Array(precipCount * 3);
    const precipLive = new Float32Array(precipCount * 3);
    for (let i = 0; i < precipCount; i += 1) {
      const px = (precipRng() - 0.5) * 32;
      const py = precipRng() * 24;
      const pz = (precipRng() - 0.5) * 32;
      this.precipBasePositions[i * 3] = px;
      this.precipBasePositions[i * 3 + 1] = py;
      this.precipBasePositions[i * 3 + 2] = pz;
      precipLive[i * 3] = px;
      precipLive[i * 3 + 1] = py - 12;
      precipLive[i * 3 + 2] = pz;
    }
    const precipGeo = new THREE.BufferGeometry();
    precipGeo.setAttribute('position', new THREE.BufferAttribute(precipLive, 3));
    this.precipMaterial = new THREE.PointsMaterial({
      color: 0x99bfff,
      size: 2.5,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0.7,
      depthTest: true,
      depthWrite: false,
    });
    this.precipPoints = new THREE.Points(precipGeo, this.precipMaterial);
    this.precipPoints.visible = false;
    this.precipPoints.frustumCulled = false;
    this.precipPoints.renderOrder = 5;
    this.group.add(this.precipPoints);

    // Single merged drifting voxel cloud layer at Y = 192
    this.cloudMaterial = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.82,
      depthTest: true,
      depthWrite: false,
      fog: false,
    });
    this.cloudsMesh = new THREE.Mesh(buildMergedCloudsGeometry(), this.cloudMaterial);
    this.cloudsMesh.renderOrder = 4;
    this.cloudsMesh.frustumCulled = false;

    scene.add(this.group);
    scene.add(this.cloudsMesh);
  }

  public update(
    cameraPos: THREE.Vector3,
    worldOriginX: number,
    worldOriginZ: number,
    dayTime: number,
    totalTimeTicks: number,
    alpha: number,
    weather: WeatherKind,
    renderDistance: number,
    isColdBiome = false,
  ): SkyEnvironmentState {
    const t = ((dayTime % DAY_LENGTH_TICKS) + DAY_LENGTH_TICKS) % DAY_LENGTH_TICKS;

    // Celestial angle: noon (6000) -> +Y zenith, 0 -> +X East, 12000 -> -X West, 18000 -> -Y nadir
    const angle = (t / DAY_LENGTH_TICKS) * Math.PI * 2;
    this.sunDir.set(Math.cos(angle), Math.sin(angle), 0.12).normalize();

    let dayFactor: number;
    let glowStrength = 0.0;
    let starAlpha = 0.0;

    if (t <= 12000) {
      // Day (0..12000)
      dayFactor = 1.0;
      this.zenithColor.copy(DAY_ZENITH);
      this.horizonColor.copy(DAY_HORIZON);
      if (t >= 11200) {
        const k = smoothstep(11200, 12000, t);
        this.zenithColor.lerp(TWILIGHT_ZENITH, k * 0.45);
        this.horizonColor.lerp(TWILIGHT_HORIZON, k * 0.45);
        this.glowColor.copy(SUNSET_GLOW);
        glowStrength = k * 0.45;
      } else if (t <= 800) {
        const k = 1 - smoothstep(0, 800, t);
        this.zenithColor.lerp(TWILIGHT_ZENITH, k * 0.35);
        this.horizonColor.lerp(TWILIGHT_HORIZON, k * 0.35);
        this.glowColor.copy(SUNRISE_GLOW);
        glowStrength = k * 0.35;
      }
    } else if (t <= 13000) {
      // Sunset (12000..13000)
      const p = (t - 12000) / 1000;
      dayFactor = 1.0 - 0.82 * smoothstep(0, 1, p);
      if (p < 0.5) {
        const k = p * 2;
        this.zenithColor.copy(DAY_ZENITH).lerp(TWILIGHT_ZENITH, 0.45 + 0.55 * k);
        this.horizonColor.copy(DAY_HORIZON).lerp(TWILIGHT_HORIZON, 0.45 + 0.55 * k);
      } else {
        const k = (p - 0.5) * 2;
        this.zenithColor.copy(TWILIGHT_ZENITH).lerp(NIGHT_ZENITH, k);
        this.horizonColor.copy(TWILIGHT_HORIZON).lerp(NIGHT_HORIZON, k);
      }
      this.glowColor.copy(SUNSET_GLOW);
      glowStrength = Math.sin(p * Math.PI) * 0.95 + 0.15;
      starAlpha = smoothstep(0.45, 1.0, p) * 0.85;
    } else if (t <= 23000) {
      // Night (13000..23000)
      dayFactor = 0.18;
      this.zenithColor.copy(NIGHT_ZENITH);
      this.horizonColor.copy(NIGHT_HORIZON);
      starAlpha = 0.9;
    } else {
      // Sunrise (23000..24000)
      const p = (t - 23000) / 1000;
      dayFactor = 0.18 + 0.82 * smoothstep(0, 1, p);
      if (p < 0.5) {
        const k = p * 2;
        this.zenithColor.copy(NIGHT_ZENITH).lerp(TWILIGHT_ZENITH, k);
        this.horizonColor.copy(NIGHT_HORIZON).lerp(TWILIGHT_HORIZON, k);
      } else {
        const k = (p - 0.5) * 2;
        this.zenithColor.copy(TWILIGHT_ZENITH).lerp(DAY_ZENITH, k * 0.65);
        this.horizonColor.copy(TWILIGHT_HORIZON).lerp(DAY_HORIZON, k * 0.65);
      }
      this.glowColor.copy(SUNRISE_GLOW);
      glowStrength = Math.sin(p * Math.PI) * 0.95 + 0.15;
      starAlpha = (1 - smoothstep(0.0, 0.55, p)) * 0.85;
    }

    // Weather darkening
    if (weather === 'rain') {
      dayFactor = Math.min(dayFactor, 0.72);
      this.zenithColor.lerp(RAIN_GRAY, 0.55);
      this.horizonColor.lerp(RAIN_GRAY, 0.55);
      glowStrength *= 0.25;
      starAlpha *= 0.2;
    } else if (weather === 'thunder') {
      dayFactor = Math.min(dayFactor, 0.44);
      this.zenithColor.lerp(THUNDER_GRAY, 0.78);
      this.horizonColor.lerp(THUNDER_GRAY, 0.78);
      glowStrength = 0;
      starAlpha = 0;
    }

    this.group.position.copy(cameraPos);

    (this.skyMaterial.uniforms.uZenithColor!.value as THREE.Color).copy(this.zenithColor);
    (this.skyMaterial.uniforms.uHorizonColor!.value as THREE.Color).copy(this.horizonColor);
    (this.skyMaterial.uniforms.uGlowColor!.value as THREE.Color).copy(this.glowColor);
    this.skyMaterial.uniforms.uGlowStrength!.value = glowStrength;
    (this.skyMaterial.uniforms.uSunDir!.value as THREE.Vector3).copy(this.sunDir);

    this.sunMesh.position.copy(this.sunDir).multiplyScalar(220);
    this.sunMesh.lookAt(cameraPos);
    this.sunMesh.visible = this.sunDir.y > -0.22 && weather !== 'thunder';

    this.moonMesh.position.copy(this.sunDir).multiplyScalar(-220);
    this.moonMesh.lookAt(cameraPos);
    this.moonMesh.visible = this.sunDir.y < 0.22 && weather !== 'thunder';

    this.starMaterial.opacity = starAlpha;
    this.starPoints.visible = starAlpha > 0.02;
    this.starPoints.rotation.z = angle;

    // Clouds drift slowly overhead at Y=192, anchored near camera XZ modulo 320m tiling
    const drift = (totalTimeTicks + alpha) * 0.03;
    const worldCamX = cameraPos.x + worldOriginX;
    const worldCamZ = cameraPos.z + worldOriginZ;
    const snappedX = Math.floor((worldCamX + drift) / 320) * 320 - drift - worldOriginX;
    const snappedZ = Math.floor(worldCamZ / 320) * 320 - worldOriginZ;
    this.cloudsMesh.position.set(snappedX, 192, snappedZ);
    const cloudShade = Math.max(0.2, dayFactor);
    this.cloudMaterial.color.setRGB(cloudShade, cloudShade, Math.min(1, cloudShade * 1.03));
    this.cloudMaterial.opacity = weather === 'thunder' ? 0.5 : 0.82;

    // Rain / Snow precipitation around camera
    if (weather === 'clear') {
      this.precipPoints.visible = false;
    } else {
      this.precipPoints.visible = true;
      this.precipMaterial.color.setHex(isColdBiome ? 0xf2f7ff : 0x89b4fa);
      this.precipMaterial.size = isColdBiome ? 3.5 : 2.5;
      const fallSpeed = isColdBiome ? 0.14 : 0.55;
      const posAttr = this.precipPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const tSec = (totalTimeTicks + alpha) * fallSpeed;
      const count = arr.length / 3;
      for (let i = 0; i < count; i += 1) {
        const baseY = this.precipBasePositions[i * 3 + 1]!;
        const y = (((baseY - tSec) % 24) + 24) % 24 - 12;
        arr[i * 3 + 1] = y;
      }
      posAttr.needsUpdate = true;
    }

    this.fogColor.copy(this.horizonColor);
    const fogFar = Math.max(38, renderDistance * 16 - 4);
    const fogNear = fogFar * 0.56;

    return {
      dayLightFactor: dayFactor,
      fogColor: this.fogColor,
      fogNear,
      fogFar,
    };
  }

  public dispose(): void {
    this.skyMesh.geometry.dispose();
    this.skyMaterial.dispose();
    this.sunMesh.geometry.dispose();
    (this.sunMesh.material as THREE.Material).dispose();
    this.moonMesh.geometry.dispose();
    (this.moonMesh.material as THREE.Material).dispose();
    this.starPoints.geometry.dispose();
    this.starMaterial.dispose();
    this.precipPoints.geometry.dispose();
    this.precipMaterial.dispose();
    this.cloudsMesh.geometry.dispose();
    this.cloudMaterial.dispose();
  }
}
