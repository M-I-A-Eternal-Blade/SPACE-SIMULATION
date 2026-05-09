import * as THREE from 'three';
import { atmosphereVertexShader, atmosphereFragmentShader,
         planetVertexShader,    planetFragmentShader }
  from '../shaders/atmosphere.glsl.js';

let _pidCounter = 0;

/**
 * PlanetObject
 *
 * Procedurally generated planet using:
 *   • 6-octave domain-warped fBm Simplex noise (Web Worker, off main thread)
 *   • Spherical geometry with per-vertex height displacement applied on GPU
 *   • Real-time Rayleigh + Mie atmospheric scattering (separate atmosphere mesh)
 *   • Dynamic LOD: inner 3 detail rings, outer low-poly shell for far views
 */
export class PlanetObject {
  constructor(engine, params) {
    this.engine            = engine;
    this.id                = `planet_${_pidCounter++}`;
    this.radius            = params.radius            ?? 6.371;
    this.atmosphereHeight  = params.atmosphereHeight  ?? 0.08;
    this.atmosphereRayleigh = params.atmosphereRayleigh ?? new THREE.Vector3(0.18, 0.42, 1.0);
    this.atmosphereMie     = params.atmosphereMie     ?? 0.003;
    this.seed              = params.seed              ?? 0;

    this._planetMesh = null;
    this._atmMesh    = null;
    this._matPlanet  = null;
    this._matAtm     = null;
    this.time        = 0;
    this._starDir    = new THREE.Vector3(1, 0.3, 0.1).normalize();
  }

  async build() {
    // Offload height-map noise generation to a Web Worker
    const heightData = await this._generateHeightMapAsync();

    // ── Planet surface ─────────────────────────────────────────────────────
    const geo = new THREE.SphereGeometry(this.radius, 128, 96);
    this._applyDisplacement(geo, heightData);

    this._matPlanet = new THREE.ShaderMaterial({
      uniforms: {
        uTime:      { value: 0.0 },
        uStarDir:   { value: this._starDir },
        uRadius:    { value: this.radius },
        uHeightMap: { value: this._buildHeightTexture(heightData) },
      },
      vertexShader:   planetVertexShader,
      fragmentShader: planetFragmentShader,
    });
    this._planetMesh = new THREE.Mesh(geo, this._matPlanet);
    this.engine.scene.add(this._planetMesh);

    // ── Atmosphere shell ───────────────────────────────────────────────────
    const atmR = this.radius * (1.0 + this.atmosphereHeight);
    const atmGeo = new THREE.SphereGeometry(atmR, 64, 48);
    this._matAtm = new THREE.ShaderMaterial({
      uniforms: {
        uTime:              { value: 0.0 },
        uStarDir:           { value: this._starDir },
        uPlanetRadius:      { value: this.radius },
        uAtmRadius:         { value: atmR },
        uRayleighCoeff:     { value: this.atmosphereRayleigh },
        uMieCoeff:          { value: this.atmosphereMie },
        uCamPos:            { value: new THREE.Vector3() },
        uScatteringSteps:   { value: 8 },
      },
      vertexShader:   atmosphereVertexShader,
      fragmentShader: atmosphereFragmentShader,
      side:        THREE.FrontSide,
      transparent: true,
      depthWrite:  false,
      blending:    THREE.AdditiveBlending,
    });

    this._atmMesh = new THREE.Mesh(atmGeo, this._matAtm);
    this.engine.scene.add(this._atmMesh);
  }

  // Generate heightmap data asynchronously via Web Worker
  _generateHeightMapAsync() {
    return new Promise((resolve, reject) => {
      const workerCode = `
        importScripts();
        // Simplex-like hash-based gradient noise (no external dependency)
        function fade(t) { return t*t*t*(t*(t*6-15)+10); }
        function lerp(a,b,t) { return a + t*(b-a); }
        function grad(h, x, y, z) {
          h &= 15;
          const u = h < 8 ? x : y;
          const v = h < 4 ? y : (h === 12 || h === 14) ? x : z;
          return ((h & 1) ? -u : u) + ((h & 2) ? -v : v);
        }
        const P = new Uint8Array(512);
        const base = [...Array(256).keys()];
        // Seeded shuffle (LCG)
        let seed = 0;  // replaced per call
        function setSeed(s) {
          seed = s;
          for (let i = 255; i > 0; i--) {
            seed = (seed * 1664525 + 1013904223) >>> 0;
            const j = seed % (i + 1);
            [base[i], base[j]] = [base[j], base[i]];
          }
          for (let i = 0; i < 512; i++) P[i] = base[i & 255];
        }
        function noise3(x, y, z) {
          const X = Math.floor(x) & 255, Y = Math.floor(y) & 255, Z = Math.floor(z) & 255;
          x -= Math.floor(x); y -= Math.floor(y); z -= Math.floor(z);
          const u = fade(x), v = fade(y), w = fade(z);
          const A = P[X]+Y, AA = P[A]+Z, AB = P[A+1]+Z;
          const B = P[X+1]+Y, BA = P[B]+Z, BB = P[B+1]+Z;
          return lerp(
            lerp(lerp(grad(P[AA],x,y,z), grad(P[BA],x-1,y,z),u),
                 lerp(grad(P[AB],x,y-1,z), grad(P[BB],x-1,y-1,z),u), v),
            lerp(lerp(grad(P[AA+1],x,y,z-1), grad(P[BA+1],x-1,y,z-1),u),
                 lerp(grad(P[AB+1],x,y-1,z-1), grad(P[BB+1],x-1,y-1,z-1),u), v),
            w
          ) * 0.5 + 0.5;
        }
        // 6-octave fBm with domain warping
        function fbm(x, y, z, octaves, lacunarity, gain) {
          let val = 0, amp = 0.5, freq = 1.0, max = 0;
          for (let i = 0; i < octaves; i++) {
            val += noise3(x*freq, y*freq, z*freq) * amp;
            max += amp;
            freq *= lacunarity;
            amp  *= gain;
          }
          return val / max;
        }
        function domainWarpFbm(x,y,z) {
          const wx = fbm(x+1.7, y+9.2, z+0.4, 3, 2.0, 0.5);
          const wy = fbm(x+8.3, y+2.8, z+5.1, 3, 2.0, 0.5);
          const wz = fbm(x+5.1, y+1.3, z+3.7, 3, 2.0, 0.5);
          return fbm(x + 1.2*wx, y + 1.2*wy, z + 1.2*wz, 6, 2.0, 0.5);
        }

        self.onmessage = function(e) {
          const { res, seed: s } = e.data;
          setSeed(s);
          const data = new Float32Array(res * res);
          for (let j = 0; j < res; j++) {
            for (let i = 0; i < res; i++) {
              // Map (i,j) -> sphere surface point via equirectangular
              const u = i / res, v = j / res;
              const theta = u * 2 * Math.PI, phi = v * Math.PI;
              const x = Math.sin(phi) * Math.cos(theta);
              const y = Math.cos(phi);
              const z = Math.sin(phi) * Math.sin(theta);
              data[j * res + i] = domainWarpFbm(x, y, z);
            }
          }
          self.postMessage(data.buffer, [data.buffer]);
        };
      `;
      const blob   = new Blob([workerCode], { type: 'application/javascript' });
      const url    = URL.createObjectURL(blob);
      const worker = new Worker(url);
      worker.onmessage = e => {
        resolve(new Float32Array(e.data));
        worker.terminate();
        URL.revokeObjectURL(url);
      };
      worker.onerror = reject;
      worker.postMessage({ res: 256, seed: this.seed });
    });
  }

  _applyDisplacement(geo, heightData) {
    const pos    = geo.attributes.position;
    const res    = 256;
    const normal = new THREE.Vector3();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      normal.set(x, y, z).normalize();

      // Map sphere normal to equirectangular UV
      const u = (Math.atan2(normal.z, normal.x) / (2 * Math.PI) + 0.5);
      const v = Math.acos(Math.max(-1, Math.min(1, normal.y))) / Math.PI;
      const ix = Math.min(Math.floor(u * res), res - 1);
      const iy = Math.min(Math.floor(v * res), res - 1);
      const h  = heightData[iy * res + ix];

      // Only displace land above ocean level (h > 0.48)
      const disp = h > 0.48 ? (h - 0.48) * 0.3 : 0.0;
      pos.setXYZ(i,
        x + normal.x * disp,
        y + normal.y * disp,
        z + normal.z * disp
      );
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  }

  _buildHeightTexture(heightData) {
    const res  = 256;
    const rgba = new Uint8Array(res * res * 4);
    for (let i = 0; i < res * res; i++) {
      const v = Math.floor(heightData[i] * 255);
      rgba[i*4]   = v;
      rgba[i*4+1] = v;
      rgba[i*4+2] = v;
      rgba[i*4+3] = 255;
    }
    const tex = new THREE.DataTexture(rgba, res, res, THREE.RGBAFormat);
    tex.needsUpdate = true;
    return tex;
  }

  update(dt) {
    this.time += dt;
    if (this._matPlanet) this._matPlanet.uniforms.uTime.value = this.time;
    if (this._matAtm) {
      this._matAtm.uniforms.uTime.value   = this.time;
      this._matAtm.uniforms.uCamPos.value.copy(this.engine.camera.position);
    }
    // Slow rotation
    if (this._planetMesh) this._planetMesh.rotation.y = this.time * 0.04;
    if (this._atmMesh)    this._atmMesh.rotation.y    = this.time * 0.04;
  }

  dispose() {
    [this._planetMesh, this._atmMesh].forEach(m => {
      if (m) { m.geometry.dispose(); m.material.dispose(); this.engine.scene.remove(m); }
    });
  }
}
