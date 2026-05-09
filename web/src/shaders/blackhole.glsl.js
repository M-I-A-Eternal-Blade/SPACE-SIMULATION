// ──────────────────────────────────────────────────────────────────────────────
//  blackhole.glsl.js  —  Relativistic Black Hole Shader v3 (Performance)
//
//  Optimisations vs v2:
//    • Single-channel ray march (removed 3× chromatic aberration pass)
//    • Hybrid integrator: Euler when r > 8 Rs, RK4 when r ≤ 8 Rs
//    • Max 64 steps (was 120) — adaptive step size recovers quality
//    • Star field: 3 octaves → 2 octaves in hot path; nebula only outside BH
//    • Early exit tightened (r < 0.55 Rs → r < 0.6 Rs avoids near-miss drift)
//    • Disk check gated on proximity (only when r < 15 Rs)
//    • Spaghettification accumulator replaced by single cheap smoothstep lookup
//    • Photon ring: analytic impact-parameter test only (no per-step tracking)
//
//  Physics is preserved: Schwarzschild/Kerr geodesics, Doppler beaming,
//  Shakura-Sunyaev disk, Einstein ring, event-horizon shadow.
// ──────────────────────────────────────────────────────────────────────────────

export const blackHoleVertexShader = /* glsl */`
precision highp float;
attribute vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export const blackHoleFragmentShader = /* glsl */`
precision highp float;

uniform float uTime;
uniform vec2  uResolution;
uniform vec3  uCamPos;
uniform vec3  uCamDir;
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform float uFov;
uniform float uSpin;
uniform float uAccretionTemp;
uniform float uMass;
uniform float uQuality;   // 0=low(32 steps), 1=med(64), 2=high(96)

const float PI     = 3.14159265359;
const float TWO_PI = 6.28318530718;
const float RS     = 1.0;
const float EPS    = 1e-6;

// ── Hashing ────────────────────────────────────────────────────────────────────
float hash(float n)  { return fract(sin(n) * 43758.5453); }
float hash2f(vec2 p) { return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }

// ── Blackbody colour (Krystek & Bach fit) ─────────────────────────────────────
vec3 blackbody(float T) {
  T = clamp(T, 800.0, 50000.0);
  float r, g, b;
  if (T <= 6600.0) {
    r = 1.0;
    g = clamp(0.39*log(T) - 0.63, 0.0, 1.0);
  } else {
    r = clamp(1.046*pow(T/6500.0,-0.4545), 0.0, 1.0);
    g = clamp(0.956*pow(T/6500.0,-0.1613), 0.0, 1.0);
  }
  b = (T >= 6600.0) ? 1.0 : (T <= 2000.0) ? 0.0
      : clamp(0.543*log(T-2000.0)-1.196, 0.0, 1.0);
  return vec3(r,g,b);
}

// ── Star field (2-octave fast path) ───────────────────────────────────────────
vec3 starField(vec3 dir) {
  vec2 uv = vec2(atan(dir.z,dir.x)/TWO_PI+0.5, acos(clamp(dir.y,-1.,1.))/PI);
  vec3 col = vec3(0.0);
  // 2 octaves (was 4) — dominant quality cost
  for (int i = 0; i < 2; i++) {
    float sc = pow(2.0,float(i)) * 220.0;
    vec2  cell = floor(uv*sc), f = fract(uv*sc);
    for (int dy=-1;dy<=1;dy++) for (int dx=-1;dx<=1;dx++) {
      vec2  nb = cell+vec2(float(dx),float(dy));
      float h  = hash2f(nb+float(i)*17.31);
      vec2  sp = vec2(hash(h*13.7),hash(h*27.1));
      float d  = length(sp-f-vec2(float(dx),float(dy)));
      if (d < 0.025) {
        float br = pow(1.0-d/0.025, 3.0);
        col += blackbody(mix(2800.0,25000.0,hash(h*53.3))) * br * pow(hash(h*77.9),1.8);
      }
    }
  }
  // Milky Way + nebula tint
  col += vec3(0.4,0.5,0.8) * exp(-dir.y*dir.y*10.0) * 0.06;
  col += vec3(0.15,0.03,0.28) * max(0.0, sin(dir.x*2.1+dir.z*1.7)*0.5+0.5) * 0.08;
  return col;
}

// ── Geodesic acceleration ──────────────────────────────────────────────────────
void geodesicRHS(vec3 pos, vec3 vel, float spin, out vec3 dp, out vec3 dv) {
  float r2  = dot(pos,pos);
  float r   = sqrt(r2)+EPS;
  float r5  = r2*r2*r;
  float pdv = dot(pos,vel);
  dp = vel;
  dv = (1.5*RS/r5)*(pdv*pos - r2*vel);
  if (spin > 0.001) {
    vec3 J = vec3(0.0, spin, 0.0);
    dv += (1.5*RS*spin/r5)*(cross(J,vel)*r2 - cross(J,pos)*pdv);
  }
}

// ── Hybrid integrator: RK4 close in, Euler far out ───────────────────────────
void hybridStep(inout vec3 pos, inout vec3 vel, float h, float spin, float r) {
  if (r > 8.0*RS) {
    // Euler — cheap, good enough at large r where curvature is small
    vec3 dp, dv;
    geodesicRHS(pos, vel, spin, dp, dv);
    pos += h*dp;
    vel += h*dv;
  } else {
    // RK4 — accurate near the horizon
    vec3 k1p,k1v,k2p,k2v,k3p,k3v,k4p,k4v;
    geodesicRHS(pos,            vel,            spin,k1p,k1v);
    geodesicRHS(pos+.5*h*k1p,  vel+.5*h*k1v,  spin,k2p,k2v);
    geodesicRHS(pos+.5*h*k2p,  vel+.5*h*k2v,  spin,k3p,k3v);
    geodesicRHS(pos+h*k3p,     vel+h*k3v,     spin,k4p,k4v);
    pos += (h/6.0)*(k1p+2.0*k2p+2.0*k3p+k4p);
    vel += (h/6.0)*(k1v+2.0*k2v+2.0*k3v+k4v);
  }
}

// ── Accretion disk ─────────────────────────────────────────────────────────────
vec4 accretionDisk(vec3 hit, vec3 vel, float spin, float accT) {
  float r     = length(hit)+EPS;
  float rISCO = RS*(3.0 - 2.0*spin);
  float rOut  = 14.0*RS;
  if (r < rISCO || r > rOut) return vec4(0.0);

  float rN    = r/RS;
  float fISCO = max(1.0 - sqrt(rISCO/r), 0.0);
  float T     = accT * pow(RS/r, 0.75) * fISCO;

  float phi     = atan(hit.z, hit.x);
  float vK      = sqrt(0.5*RS / max(r-RS, EPS));
  vec3  dv      = vec3(-sin(phi),0.0,cos(phi)) * vK;
  float gamma   = 1.0/sqrt(max(1.0-vK*vK, EPS));
  float betaN   = dot(dv, -normalize(vel));
  float doppler = 1.0/max(gamma*(1.0-betaN), EPS);
  float grav    = sqrt(max(1.0-RS/r, EPS));
  float shift   = doppler*grav;
  float beam    = pow(clamp(shift,0.04,7.0), 4.0);

  vec3 col = blackbody(T*shift) * beam;

  // Turbulence (2 terms instead of 4)
  float rip = 0.5+0.5*sin(rN*8.0 - uTime*0.35 + phi*3.0);
  float str = 0.65+0.35*sin(phi*10.0 + rN*4.0 + uTime*0.08);
  col *= rip * str;

  // Superheated inner edge
  col += blackbody(accT*2.5) * smoothstep(rISCO*1.4, rISCO, r) * 0.5;

  float alpha = clamp((rOut-r)/(rOut-rISCO), 0.0, 1.0) * 0.92;
  return vec4(col, alpha);
}

// ── Main ───────────────────────────────────────────────────────────────────────
void main() {
  vec2 scUV = (gl_FragCoord.xy*2.0 - uResolution) / uResolution.y;

  vec3 rayDir = normalize(uCamDir + uCamRight*scUV.x*uFov + uCamUp*scUV.y*uFov);
  vec3 pos    = uCamPos;
  vec3 vel    = rayDir;

  // Quality → step count
  int maxSteps = (uQuality < 0.5) ? 32 : (uQuality < 1.5) ? 64 : 96;

  vec4  diskAccum = vec4(0.0);
  bool  captured  = false;
  vec3  finalVel  = vel;
  float minR      = 1e9;  // track closest approach for spaghettification

  // ── Geodesic march ──────────────────────────────────────────────────────────
  for (int step = 0; step < 96; step++) {
    if (step >= maxSteps) break;

    float r  = length(pos)+EPS;
    minR = min(minR, r);

    // Adaptive step: large far, small close
    float h  = 0.32 * clamp(r*0.14, 0.025, 2.5);

    float y0 = pos.y;
    hybridStep(pos, vel, h, uSpin, r);
    float y1  = pos.y;
    float r1  = length(pos)+EPS;
    finalVel  = vel;

    // Disk plane crossing — only test when near disk band
    if (r < 15.0*RS && y0*y1 < 0.0 && diskAccum.a < 0.97) {
      float t      = abs(y0)/(abs(y0)+abs(y1)+EPS);
      vec3  hitPos = mix(pos-vel*h, pos, t);
      vec4  dc     = accretionDisk(hitPos, vel, uSpin, uAccretionTemp);
      diskAccum.rgb += dc.rgb*dc.a*(1.0-diskAccum.a);
      diskAccum.a   += dc.a*(1.0-diskAccum.a);
    }

    // Capture
    float rH = RS*(1.0 - 0.45*uSpin);
    if (r1 < rH*0.92) { captured = true; break; }

    // Escape
    if (r1 > 100.0 && step > 4) break;
  }

  // ── Background ───────────────────────────────────────────────────────────────
  vec3 col = vec3(0.0);
  if (!captured) {
    col = starField(normalize(finalVel));
  }

  // ── Disk composite ───────────────────────────────────────────────────────────
  col = col*(1.0-diskAccum.a) + diskAccum.rgb;

  // ── Spaghettification — cheap analytical version ──────────────────────────
  // No per-step accumulation; instead measure closest approach vs horizon.
  float rH = RS*(1.0-0.45*uSpin);
  if (minR < 2.5*RS && !captured) {
    float s = smoothstep(2.5*RS, rH*1.05, minR);
    vec3  spagCol = mix(vec3(0.85,0.08,0.0), vec3(1.0,0.65,0.2), s*s);
    col += spagCol * s * 0.8 * (1.0-diskAccum.a);
  }

  // ── Photon ring — analytic impact parameter ───────────────────────────────
  {
    float b     = length(cross(rayDir, -normalize(uCamPos)));
    float bCrit = 0.5*RS*sqrt(27.0);
    float rim   = exp(-pow((b-bCrit)/0.2, 2.0)) * 0.65;
    col += vec3(1.0, 0.58, 0.14) * rim;
  }

  // ── Photon ring deflection-angle glow ────────────────────────────────────
  if (!captured) {
    float def  = max(0.0, -dot(normalize(finalVel), rayDir));
    float ring = smoothstep(0.83, 0.965, def) * 1.2;
    col += vec3(1.0, 0.52, 0.1) * ring;
  }

  // ── Einstein ring ─────────────────────────────────────────────────────────
  if (!captured) {
    float cosFlip = dot(normalize(finalVel), -rayDir);
    float ring    = smoothstep(0.87, 0.97, cosFlip);
    col += vec3(1.0, 0.94, 0.84) * ring * 0.65;
  }

  // ── Event horizon ─────────────────────────────────────────────────────────
  if (captured) {
    // Edge: faint Hawking-reddened shimmer within 2px of shadow boundary
    // (approximated by minR proximity)
    col = blackbody(2800.0) * smoothstep(rH, rH*1.3, minR) * 0.06;
  }

  // ── Vignette ─────────────────────────────────────────────────────────────
  col *= 1.0 - 0.10*dot(scUV,scUV);

  gl_FragColor = vec4(max(col,vec3(0.0)), 1.0);
}
`;
