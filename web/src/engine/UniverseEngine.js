import * as THREE from 'three';
import { Octree } from '../spatial/Octree.js';

/**
 * UniverseEngine — owns the renderer, camera, scene graph and spatial index.
 *
 * Coordinate system:
 *   Internal units are parsecs (1 pc ≈ 3.086e16 m).
 *   At sub-AU scales the camera's "originOffset" is subtracted from all
 *   world positions before rendering to avoid float-32 precision loss
 *   (coordinate rebasing / "floating origin").
 */
export class UniverseEngine {
  constructor(canvas) {
    // ── Renderer ────────────────────────────────────────────────────────────
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,            // off by default — saves MSAA cost
      powerPreference: 'high-performance',
      stencil: false,
      depth: false,                // BH quad needs no depth buffer
    });
    this._quality = 1;             // 0=low,1=med,2=high
    this._dpr     = 1.0;           // controlled by quality
    this.renderer.setPixelRatio(this._dpr);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping       = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    // ── Scene & camera ──────────────────────────────────────────────────────
    this.scene  = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.001, 5000);
    this.camera.position.set(0, 0, 25);

    // ── Spatial index ────────────────────────────────────────────────────────
    // Bounds: ±1000 pc cube — sufficient for a star system / nebula view.
    this.octree = new Octree(new THREE.Box3(
      new THREE.Vector3(-1000, -1000, -1000),
      new THREE.Vector3( 1000,  1000,  1000)
    ), 6);

    // ── Floating origin ──────────────────────────────────────────────────────
    this.originOffset = new THREE.Vector3(0, 0, 0);

    // ── Resize handler ───────────────────────────────────────────────────────
    window.addEventListener('resize', () => this._onResize());
  }

  /**
   * Insert a celestial object into the spatial index.
   * @param {{ id: string, worldPos: THREE.Vector3, radius: number }} obj
   */
  addSpatialObject(obj) {
    this.octree.insert(obj);
  }

  /**
   * Rebase the floating origin to the camera's current world position.
   * Must be called before rendering large scenes.
   */
  rebaseOrigin() {
    const delta = this.camera.position.clone();
    this.originOffset.add(delta);
    // Shift every scene child back by delta so camera stays near origin
    this.scene.children.forEach(child => child.position.sub(delta));
    this.camera.position.set(0, 0, 0);
  }

  update(dt) {
    // Rebase when camera drifts > 1000 units from scene origin
    if (this.camera.position.lengthSq() > 1e6) {
      this.rebaseOrigin();
    }
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Set render quality (0=Low, 1=Medium, 2=High).
   * Adjusts DPR and exposes quality level for shaders.
   */
  setQuality(q) {
    this._quality = q;
    // DPR: Low=0.6, Med=1.0, High=min(1.5, native)
    const dprMap  = [0.6, 1.0, Math.min(1.5, window.devicePixelRatio)];
    this._dpr     = dprMap[q] ?? 1.0;
    this.renderer.setPixelRatio(this._dpr);
    // Dispatch event so shaders can read the new quality
    window.dispatchEvent(new CustomEvent('universe:qualityChange', { detail: { quality: q } }));
  }

  _onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  /** Current absolute world position of the camera (parsecs) */
  get absoluteCameraPosition() {
    return this.camera.position.clone().add(this.originOffset);
  }
}
