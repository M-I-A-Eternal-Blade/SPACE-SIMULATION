import * as THREE from 'three';
import { blackHoleVertexShader, blackHoleFragmentShader } from '../shaders/blackhole.glsl.js';

let _bhIdCounter = 0;

/**
 * BlackHoleObject
 *
 * Renders a full-screen raymarched black hole using:
 *  - Schwarzschild geodesic integration (RK4) for non-rotating holes
 *  - Kerr metric approximation with frame-dragging for spinning holes
 *  - Accretion disk with Doppler beaming, relativistic temperature gradient
 *  - Procedural starfield background distorted by gravitational lensing
 *
 * The mesh is a single quad covering the viewport, rendered in a second
 * render pass using a ShaderMaterial with custom uniforms.
 */
export class BlackHoleObject {
  /**
   * @param {import('../engine/UniverseEngine.js').UniverseEngine} engine
   * @param {{ mass: number, spin: number, accretionTemp: number }} params
   */
  constructor(engine, params) {
    this.engine = engine;
    this.id     = `bh_${_bhIdCounter++}`;
    this.mass   = params.mass       ?? 10;        // Solar masses
    this.spin   = params.spin       ?? 0.0;       // a/M ∈ [0, 0.9999]
    this.accT   = params.accretionTemp ?? 1e7;    // K

    // Schwarzschild radius in scene units (1 unit ≈ 1 Rs for display)
    // We normalise so Rs = 1 inside the shader.
    this.rs = 1.0;  // shader normalised

    this.mesh    = null;
    this.time    = 0;
    this._mat    = null;
  }

  async build() {
    // Build a full-screen triangle (covers NDC [-1, 1] with 3 vertices — more efficient than a quad)
    const geo = new THREE.BufferGeometry();
    const verts = new Float32Array([-1, -1, 0,  3, -1, 0,  -1, 3, 0]);
    geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));

    this._mat = new THREE.RawShaderMaterial({
      uniforms: {
        uTime:          { value: 0.0 },
        uResolution:    { value: new THREE.Vector2(window.innerWidth, window.innerHeight) },
        uCamPos:        { value: new THREE.Vector3(0, 0, 22) },
        uCamDir:        { value: new THREE.Vector3(0, 0, -1) },
        uCamRight:      { value: new THREE.Vector3(1, 0, 0) },
        uCamUp:         { value: new THREE.Vector3(0, 1, 0) },
        uFov:           { value: Math.tan(THREE.MathUtils.degToRad(60) * 0.5) },
        uSpin:          { value: this.spin },
        uAccretionTemp: { value: this.accT },
        uMass:          { value: this.mass },
        uQuality:       { value: 1.0 },   // 0=low,1=med,2=high
      },
      vertexShader:   blackHoleVertexShader,
      fragmentShader: blackHoleFragmentShader,
      depthTest:  false,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(geo, this._mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder   = -1;
    this.engine.scene.add(this.mesh);

    // Pre-allocate reusable vectors (avoids GC pressure each frame)
    this._dir   = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._up    = new THREE.Vector3();
    this._fwd   = new THREE.Vector3(0,0,-1);
    this._rgt   = new THREE.Vector3(1,0,0);
    this._upv   = new THREE.Vector3(0,1,0);

    window.addEventListener('resize', () => {
      const u = this._mat.uniforms;
      u.uResolution.value.set(window.innerWidth, window.innerHeight);
    });
    window.addEventListener('universe:qualityChange', e => {
      if (this._mat) this._mat.uniforms.uQuality.value = e.detail.quality;
    });
  }

  update(dt) {
    if (!this._mat) return;
    this.time += dt;
    const u   = this._mat.uniforms;
    const cam = this.engine.camera;
    u.uTime.value = this.time;
    u.uCamPos.value.copy(cam.position);
    u.uCamDir.value.copy(this._fwd.set(0,0,-1).applyQuaternion(cam.quaternion));
    u.uCamRight.value.copy(this._rgt.set(1,0,0).applyQuaternion(cam.quaternion));
    u.uCamUp.value.copy(this._upv.set(0,1,0).applyQuaternion(cam.quaternion));
    u.uFov.value = Math.tan(THREE.MathUtils.degToRad(cam.fov) * 0.5);
  }

  dispose() {
    if (this.mesh) {
      this.mesh.geometry.dispose();
      this._mat.dispose();
      this.engine.scene.remove(this.mesh);
    }
  }
}
