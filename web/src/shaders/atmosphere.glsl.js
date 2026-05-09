// ──────────────────────────────────────────────────────────────────────────────
//  atmosphere.glsl.js  —  Rayleigh + Mie Atmospheric Scattering Shaders
//
//  Implements:
//    • Single-scattering Rayleigh (blue sky, sun aureole)
//    • Single-scattering Mie (white/grey haze, large particles)
//    • Volumetric ray marching through atmosphere shell
//    • Phase functions: Rayleigh 3/4(1+cos²θ), Henyey-Greenstein for Mie
//    • Correct limb darkening and horizon glow
//    • Planet surface shader with biome colour mapping from height+latitude
// ──────────────────────────────────────────────────────────────────────────────

// ── Atmosphere vertex ─────────────────────────────────────────────────────────
export const atmosphereVertexShader = /* glsl */`
precision highp float;

varying vec3 vWorldPos;
varying vec3 vNormal;

void main() {
  vec4 worldPos  = modelMatrix * vec4(position, 1.0);
  vWorldPos      = worldPos.xyz;
  vNormal        = normalize(mat3(modelMatrix) * normal);
  gl_Position    = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

// ── Atmosphere fragment ───────────────────────────────────────────────────────
export const atmosphereFragmentShader = /* glsl */`
precision highp float;

uniform float uTime;
uniform vec3  uStarDir;
uniform float uPlanetRadius;
uniform float uAtmRadius;
uniform vec3  uRayleighCoeff;   // β_R per wavelength (m⁻¹, normalised)
uniform float uMieCoeff;         // β_M (grey)
uniform vec3  uCamPos;
uniform int   uScatteringSteps;

varying vec3  vWorldPos;
varying vec3  vNormal;

const float PI = 3.14159265359;
// Scale heights (atmosphere units normalised to [0,1])
const float H_R = 0.25;   // Rayleigh scale height
const float H_M = 0.10;   // Mie scale height
const float G   = 0.76;   // Henyey-Greenstein asymmetry parameter

// Ray–sphere intersection. Returns (tMin, tMax). tMax < 0 → no hit.
vec2 raySphereIntersect(vec3 ro, vec3 rd, float radius) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - radius * radius;
  float d = b * b - c;
  if (d < 0.0) return vec2(-1.0);
  float sq = sqrt(d);
  return vec2(-b - sq, -b + sq);
}

// Optical depth along a ray segment of length L at altitude h (normalised)
float opticalDepthR(float h, float L) {
  return exp(-h / H_R) * L;
}
float opticalDepthM(float h, float L) {
  return exp(-h / H_M) * L;
}

// Henyey-Greenstein phase function (Mie)
float phaseHG(float cosTheta) {
  float g2 = G * G;
  return (1.0 - g2) / (4.0 * PI * pow(1.0 + g2 - 2.0 * G * cosTheta, 1.5));
}

// Rayleigh phase function
float phaseR(float cosTheta) {
  return 0.75 * (1.0 + cosTheta * cosTheta);
}

void main() {
  vec3  ro     = uCamPos;
  vec3  rd     = normalize(vWorldPos - uCamPos);
  float cosTheta = dot(rd, uStarDir);

  // Intersect atmosphere shell
  vec2 tAtm = raySphereIntersect(ro, rd, uAtmRadius);
  if (tAtm.y < 0.0) { gl_FragColor = vec4(0.0); return; }

  float tStart = max(tAtm.x, 0.0);
  float tEnd   = tAtm.y;

  // Intersect planet body (cut ray short if hits surface)
  vec2 tPlanet = raySphereIntersect(ro, rd, uPlanetRadius);
  if (tPlanet.x > 0.0 && tPlanet.x < tEnd) tEnd = tPlanet.x;

  float segLen = (tEnd - tStart) / float(uScatteringSteps);

  vec3  rayleighColor = vec3(0.0);
  vec3  mieColor      = vec3(0.0);
  float odR = 0.0, odM = 0.0;

  for (int i = 0; i < 8; i++) {
    if (i >= uScatteringSteps) break;
    float t   = tStart + (float(i) + 0.5) * segLen;
    vec3  pos = ro + rd * t;
    float alt = (length(pos) - uPlanetRadius) / (uAtmRadius - uPlanetRadius);
    alt = clamp(alt, 0.0, 1.0);

    float dR = opticalDepthR(alt, segLen);
    float dM = opticalDepthM(alt, segLen);
    odR += dR;
    odM += dM;

    // Secondary ray toward star (single-scatter in-scatter)
    vec2 tSun = raySphereIntersect(pos, uStarDir, uAtmRadius);
    if (tSun.y > 0.0) {
      float sunSegLen = tSun.y / float(uScatteringSteps);
      float sunOdR = 0.0, sunOdM = 0.0;
      for (int j = 0; j < 8; j++) {
        if (j >= uScatteringSteps) break;
        float tS   = (float(j) + 0.5) * sunSegLen;
        vec3  posS = pos + uStarDir * tS;
        float altS = (length(posS) - uPlanetRadius) / (uAtmRadius - uPlanetRadius);
        altS = clamp(altS, 0.0, 1.0);
        sunOdR += opticalDepthR(altS, sunSegLen);
        sunOdM += opticalDepthM(altS, sunSegLen);
      }

      // Transmittance
      vec3 transmittance = exp(
        -(uRayleighCoeff * (odR + sunOdR) + vec3(uMieCoeff) * (odM + sunOdM))
      );

      rayleighColor += transmittance * dR;
      mieColor      += transmittance * dM;
    }
  }

  float pR = phaseR(cosTheta);
  float pM = phaseHG(cosTheta);

  vec3 scattered =
    uRayleighCoeff * pR * rayleighColor +
    vec3(uMieCoeff) * pM * mieColor * 0.4;

  // Sun disk
  float sunDisk = smoothstep(0.9995, 0.9999, cosTheta);
  scattered += vec3(1.0, 0.9, 0.8) * sunDisk * 3.0;

  // Horizon limb effect
  float limbDot = abs(dot(rd, vNormal));
  float limb    = pow(1.0 - limbDot, 3.0) * 0.3;
  scattered    += vec3(0.5, 0.7, 1.0) * limb;

  float alpha = clamp(length(scattered) * 0.6, 0.0, 0.92);
  gl_FragColor = vec4(scattered, alpha);
}
`;

export const planetVertexShader = /* glsl */`
precision highp float;

varying vec3 vWorldPos;
varying vec3 vNormal;
varying vec2 vUv;
varying float vHeight;

uniform sampler2D uHeightMap;
uniform float     uRadius;

void main() {
  vUv = uv;
  float h = texture2D(uHeightMap, uv).r;
  vHeight = h;

  vec3 displaced = position;
  vNormal   = normalize(mat3(modelMatrix) * normal);
  vWorldPos = (modelMatrix * vec4(displaced, 1.0)).xyz;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
}
`;


// ── Planet surface fragment ───────────────────────────────────────────────────
export const planetFragmentShader = /* glsl */`
precision highp float;

uniform float uTime;
uniform vec3  uStarDir;
uniform float uRadius;
uniform sampler2D uHeightMap;

varying vec3  vWorldPos;
varying vec3  vNormal;
varying vec2  vUv;
varying float vHeight;

const float PI = 3.14159265359;

// Biome colours — Earth-like palette
vec3 deepOcean    = vec3(0.01, 0.07, 0.22);
vec3 shallowOcean = vec3(0.04, 0.20, 0.48);
vec3 beach        = vec3(0.72, 0.65, 0.45);
vec3 grassland    = vec3(0.18, 0.45, 0.12);
vec3 forest       = vec3(0.06, 0.28, 0.08);
vec3 mountain     = vec3(0.42, 0.38, 0.32);
vec3 snow         = vec3(0.92, 0.95, 1.00);

vec3 biomeColor(float h, float latitude) {
  float polar = abs(cos(latitude * PI));  // 1 at poles, 0 at equator
  h = clamp(h, 0.0, 1.0);

  vec3 col;
  if (h < 0.42) {
    col = mix(deepOcean, shallowOcean, smoothstep(0.30, 0.42, h));
  } else if (h < 0.48) {
    col = beach;
  } else if (h < 0.55) {
    col = mix(grassland, forest, smoothstep(0.48, 0.55, h));
  } else if (h < 0.70) {
    col = mix(forest, mountain, smoothstep(0.55, 0.70, h));
  } else {
    col = mix(mountain, snow, smoothstep(0.70, 0.85, h));
  }

  // Polar ice caps
  col = mix(col, snow, smoothstep(0.65, 0.90, polar) * smoothstep(0.50, 0.55, h));

  return col;
}

// Specular for ocean
float oceanSpecular(vec3 normal, vec3 viewDir, vec3 lightDir, float roughness) {
  vec3  H    = normalize(lightDir + viewDir);
  float NdH  = max(dot(normal, H), 0.0);
  float spec = pow(NdH, 128.0 / max(roughness, 0.01));
  return spec;
}

void main() {
  vec3 N = normalize(vNormal);
  vec3 L = normalize(uStarDir);
  vec3 V = normalize(-vWorldPos);  // approx for far camera

  // Latitude from world normal (Y component)
  float lat = asin(clamp(N.y, -1.0, 1.0));

  vec3 col = biomeColor(vHeight, lat);

  // Diffuse lighting
  float diff = max(dot(N, L), 0.0);
  // Ambient
  float amb  = 0.12;

  // Ocean wave micro-detail (time-animated normal perturbation)
  float specular = 0.0;
  if (vHeight < 0.42) {
    // Fake normal perturbation for water
    float wx = sin(vWorldPos.x * 8.0 + uTime * 0.4) * 0.04;
    float wz = sin(vWorldPos.z * 8.0 + uTime * 0.3) * 0.04;
    vec3 waveN = normalize(N + vec3(wx, 0.0, wz));
    specular   = oceanSpecular(waveN, V, L, 0.05) * 0.8;
  }

  vec3 finalCol = col * (diff + amb) + vec3(1.0, 0.95, 0.8) * specular;

  // Twilight zone colour correction
  float twilight = smoothstep(-0.1, 0.1, dot(N, L));
  finalCol      = mix(finalCol * 0.15, finalCol, twilight);

  gl_FragColor = vec4(finalCol, 1.0);
}
`;
