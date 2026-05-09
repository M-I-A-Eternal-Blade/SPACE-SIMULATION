import * as THREE from 'three';

/**
 * StarFieldObject — procedural GPU point-cloud starfield.
 *
 * Stars are generated deterministically using a seeded LCG hash.
 * Rendered as THREE.Points with a custom shader that:
 *   - Draws each star as a glowing circular billboard
 *   - Tints each star by its blackbody temperature
 *   - Adds a subtle twinkle via time-animated noise
 *   - Disables depth write so it always appears behind scene objects
 */
export class StarFieldObject {
  constructor(engine, params = {}) {
    this.engine = engine;
    this.count  = params.count ?? 8000;
    this.seed   = params.seed  ?? 42;
    this.mesh   = null;
  }

  async build() {
    const positions  = new Float32Array(this.count * 3);
    const colors     = new Float32Array(this.count * 3);
    const sizes      = new Float32Array(this.count);

    let s = this.seed;
    const lcg = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 0xFFFFFFFF; };

    for (let i = 0; i < this.count; i++) {
      // Uniform distribution on a sphere at large radius
      const theta = lcg() * Math.PI * 2;
      const phi   = Math.acos(2 * lcg() - 1);
      const r     = 900 + lcg() * 80;

      positions[i*3]   = r * Math.sin(phi) * Math.cos(theta);
      positions[i*3+1] = r * Math.sin(phi) * Math.sin(theta);
      positions[i*3+2] = r * Math.cos(phi);

      // Stellar classification temperature (K) biased toward K/G types
      const t = Math.pow(lcg(), 2.35);  // IMF-like weighting
      const T = 2800 + t * 22000;

      const [r_, g_, b_] = this._bbColor(T);
      colors[i*3]   = r_;
      colors[i*3+1] = g_;
      colors[i*3+2] = b_;

      // Larger points for brighter (hotter) stars
      sizes[i] = 0.8 + t * 2.5 + lcg() * 0.5;
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('starColor', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('starSize',  new THREE.BufferAttribute(sizes, 1));

    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 } },
      vertexShader: /* glsl */`
        attribute vec3 starColor;
        attribute float starSize;
        varying vec3  vColor;
        varying float vSize;
        uniform float uTime;
        void main() {
          vColor = starColor;
          vSize  = starSize;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = starSize * (400.0 / -mv.z);
          gl_Position  = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */`
        varying vec3  vColor;
        varying float vSize;
        uniform float uTime;
        void main() {
          vec2  uv   = gl_PointCoord * 2.0 - 1.0;
          float dist = length(uv);
          if (dist > 1.0) discard;
          float core  = exp(-dist * dist * 6.0);
          float glow  = exp(-dist * dist * 1.5) * 0.4;
          float twinkle = 0.85 + 0.15 * sin(uTime * (2.5 + vSize) + gl_FragCoord.x * 0.1);
          gl_FragColor = vec4(vColor * (core + glow) * twinkle, core + glow);
        }
      `,
      transparent: true,
      depthWrite:  false,
      blending:    THREE.AdditiveBlending,
    });

    this.mesh = new THREE.Points(geo, mat);
    this.mesh.frustumCulled = false;
    this.engine.scene.add(this.mesh);
    this._mat = mat;
  }

  // Approximate blackbody RGB for a given temperature
  _bbColor(T) {
    T = Math.max(1000, Math.min(T, 40000));
    let r, g, b;
    if (T <= 6600) {
      r = 1.0;
      g = Math.max(0, Math.min(1, 0.39 * Math.log(T) - 0.63));
    } else {
      r = Math.max(0, Math.min(1, 1.046 * Math.pow(T / 6500, -0.4545)));
      g = Math.max(0, Math.min(1, 0.956 * Math.pow(T / 6500, -0.1613)));
    }
    if (T >= 6600) b = 1.0;
    else if (T <= 2000) b = 0.0;
    else b = Math.max(0, Math.min(1, 0.543 * Math.log(T - 2000) - 1.196));
    return [r, g, b];
  }

  update(dt) {
    if (this._mat) this._mat.uniforms.uTime.value += dt;
  }

  dispose() {
    if (this.mesh) {
      this.mesh.geometry.dispose();
      this.mesh.material.dispose();
      this.engine.scene.remove(this.mesh);
    }
  }
}
