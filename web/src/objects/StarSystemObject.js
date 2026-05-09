import * as THREE from 'three';
import { StarFieldObject }  from './StarFieldObject.js';
import { PlanetObject }     from './PlanetObject.js';

/**
 * StarSystemObject — a procedurally generated multi-body star system.
 *
 * Generation is seeded and deterministic. The system contains:
 *   - 1–3 stars (spectral type determined by mass)
 *   - 2–6 planets with orbital parameters from a seeded LCG
 *   - Keplerian orbital mechanics solved per frame (no physics engine)
 *   - Asteroid belt represented as a particle torus
 *
 * All mesh generation is asynchronous via Promises.
 */
export class StarSystemObject {
  constructor(engine, params = {}) {
    this.engine = engine;
    this.seed   = params.seed ?? 1234;
    this._objects = [];
    this._orbits  = [];
    this._time    = 0;
  }

  async build() {
    const lcg = this._makeLCG(this.seed);

    // ── Central star(s) ────────────────────────────────────────────────────
    const numStars = 1 + Math.floor(lcg() * 2);  // 1 or 2 stars
    for (let i = 0; i < numStars; i++) {
      const mass    = 0.3 + lcg() * 3.5;  // Solar masses
      const temp    = this._starTemp(mass);
      const radius  = 0.5 * Math.pow(mass, 0.8);
      const [r,g,b] = this._bbColor(temp);

      const geo = new THREE.SphereGeometry(radius, 32, 24);
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b) });
      const mesh = new THREE.Mesh(geo, mat);
      // Binary orbit offset
      mesh.position.x = i * (numStars > 1 ? 3.0 : 0);
      this.engine.scene.add(mesh);

      // Glow (additive point light)
      const light = new THREE.PointLight(new THREE.Color(r, g, b), 2.0, 200);
      light.position.copy(mesh.position);
      this.engine.scene.add(light);

      this._objects.push({ mesh, mat, geo });
      if (numStars > 1) {
        this._orbits.push({
          mesh,
          a: 2.5, e: 0.05, period: 8.0,
          offset: i * Math.PI, plane: 'XZ',
          starIndex: -1,
        });
      }
    }

    // ── Planets ────────────────────────────────────────────────────────────
    const numPlanets = 2 + Math.floor(lcg() * 4);
    for (let p = 0; p < numPlanets; p++) {
      const sma      = 8 + p * (4 + lcg() * 8);   // semi-major axis in scene units
      const ecc      = lcg() * 0.3;
      const inc      = (lcg() - 0.5) * 0.4;        // inclination radians
      const period   = Math.pow(sma, 1.5) * 0.15;  // Kepler's 3rd law (normalised)
      const phaseOff = lcg() * Math.PI * 2;
      const pRadius  = 0.3 + lcg() * 1.5;

      const isGasGiant = lcg() > 0.65 && p > 1;

      let meshObj;
      if (isGasGiant) {
        meshObj = this._buildGasGiant(pRadius, lcg);
      } else {
        meshObj = this._buildRockyPlanet(pRadius, lcg);
      }

      const pivot = new THREE.Object3D();
      pivot.rotation.x = inc;
      pivot.add(meshObj.mesh);
      this.engine.scene.add(pivot);

      this._objects.push(meshObj);
      this._orbits.push({ pivot, mesh: meshObj.mesh, a: sma, e: ecc, period, phaseOff });

      // Gas giant ring
      if (isGasGiant && lcg() > 0.5) {
        const ring = this._buildRing(pRadius, lcg);
        meshObj.mesh.add(ring);
      }
    }

    // ── Asteroid belt ─────────────────────────────────────────────────────
    await this._buildAsteroidBelt(lcg);

    // ── Background stars ─────────────────────────────────────────────────
    const sf = new StarFieldObject(this.engine, { count: 6000, seed: this.seed });
    await sf.build();
    this._objects.push(sf);
  }

  _buildRockyPlanet(r, lcg) {
    const geo  = new THREE.SphereGeometry(r, 32, 24);
    const col  = new THREE.Color(0.2 + lcg() * 0.5, 0.15 + lcg() * 0.4, 0.1 + lcg() * 0.3);
    const mat  = new THREE.MeshStandardMaterial({
      color: col, roughness: 0.8, metalness: 0.05
    });
    const mesh = new THREE.Mesh(geo, mat);
    return { mesh, mat, geo };
  }

  _buildGasGiant(r, lcg) {
    const geo  = new THREE.SphereGeometry(r, 48, 36);
    const c1   = new THREE.Color(0.6 + lcg()*0.4, 0.4 + lcg()*0.3, 0.1 + lcg()*0.2);
    const mat  = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0.0 }, uColor1: { value: c1 }, uColor2: { value: c1.clone().offsetHSL(0.05, 0, -0.2) } },
      vertexShader: /* glsl */`
        varying vec2 vUv; varying vec3 vNorm;
        void main() { vUv = uv; vNorm = normalize(normal); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }
      `,
      fragmentShader: /* glsl */`
        precision highp float;
        uniform float uTime; uniform vec3 uColor1; uniform vec3 uColor2;
        varying vec2 vUv; varying vec3 vNorm;
        float hash(float n){return fract(sin(n)*43758.5);}
        void main(){
          float band = sin(vUv.y * 24.0 + uTime * 0.05 + sin(vUv.x*3.0)*0.6) * 0.5 + 0.5;
          vec3 col = mix(uColor1, uColor2, band);
          float storm = exp(-pow(length(vUv - vec2(0.7,0.5))*8.0,2.0));
          col = mix(col, vec3(0.9,0.7,0.6), storm * 0.4);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    const mesh = new THREE.Mesh(geo, mat);
    return { mesh, mat, geo, isGas: true };
  }

  _buildRing(r, lcg) {
    const inner = r * 1.3, outer = r * 2.2;
    const geo   = new THREE.RingGeometry(inner, outer, 64, 4);
    const mat   = new THREE.MeshBasicMaterial({
      color: new THREE.Color(0.65, 0.55, 0.4),
      side: THREE.DoubleSide, transparent: true, opacity: 0.55
    });
    const ring = new THREE.Mesh(geo, mat);
    ring.rotation.x = Math.PI / 2 + (lcg() - 0.5) * 0.4;
    return ring;
  }

  async _buildAsteroidBelt(lcg) {
    const count   = 3000;
    const pos     = new Float32Array(count * 3);
    const beltR   = 28 + lcg() * 8;
    for (let i = 0; i < count; i++) {
      const angle = lcg() * Math.PI * 2;
      const r     = beltR + (lcg() - 0.5) * 5;
      const y     = (lcg() - 0.5) * 0.8;
      pos[i*3]   = Math.cos(angle) * r;
      pos[i*3+1] = y;
      pos[i*3+2] = Math.sin(angle) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat  = new THREE.PointsMaterial({ color: 0x998877, size: 0.12 });
    const belt = new THREE.Points(geo, mat);
    this.engine.scene.add(belt);
    this._objects.push({ mesh: belt, mat, geo });
  }

  // Stellar temperature from mass (K) — main-sequence approximation
  _starTemp(M) {
    return 5778 * Math.pow(M, 0.505);
  }

  _bbColor(T) {
    T = Math.max(1000, Math.min(T, 40000));
    let r = 1, g, b;
    if (T <= 6600) g = Math.max(0, Math.min(1, 0.39*Math.log(T)-0.63));
    else { r = Math.max(0,Math.min(1,1.046*Math.pow(T/6500,-0.4545))); g = Math.max(0,Math.min(1,0.956*Math.pow(T/6500,-0.1613))); }
    if (T >= 6600) b = 1; else if (T <= 2000) b = 0; else b = Math.max(0,Math.min(1,0.543*Math.log(T-2000)-1.196));
    return [r,g,b];
  }

  _makeLCG(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 0xFFFFFFFF; };
  }

  // Kepler's equation solved via Newton-Raphson (E - e*sinE = M)
  _solveKepler(M, e, iters = 5) {
    let E = M;
    for (let i = 0; i < iters; i++) {
      E = E - (E - e * Math.sin(E) - M) / (1 - e * Math.cos(E));
    }
    return E;
  }

  update(dt) {
    this._time += dt;
    for (const orbit of this._orbits) {
      if (!orbit.a) continue;
      const M = (this._time / orbit.period) * Math.PI * 2 + (orbit.phaseOff ?? 0) + (orbit.offset ?? 0);
      const E = this._solveKepler(M, orbit.e ?? 0);
      const x = orbit.a * (Math.cos(E) - (orbit.e ?? 0));
      const z = orbit.a * Math.sqrt(1 - (orbit.e ?? 0)**2) * Math.sin(E);

      if (orbit.pivot) {
        orbit.mesh.position.set(x, 0, z);
      } else if (orbit.starIndex === -1) {
        orbit.mesh.position.set(x, 0, z);
      }
    }

    // Update gas giant shaders time
    for (const obj of this._objects) {
      if (obj.mat?.uniforms?.uTime) obj.mat.uniforms.uTime.value = this._time;
    }

    // Update StarField
    this._objects.forEach(o => o.update?.(dt));
  }

  dispose() {
    this._objects.forEach(o => {
      o.dispose?.();
      if (o.mesh) {
        o.geo?.dispose();
        o.mat?.dispose();
        this.engine.scene.remove(o.mesh);
      }
      if (o.pivot) this.engine.scene.remove(o.pivot);
    });
  }
}
