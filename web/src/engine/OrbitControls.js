/**
 * Minimal OrbitControls — no external dependency.
 * Supports: mouse drag (orbit), scroll (dolly), touch (pinch-zoom, rotate).
 */
import * as THREE from 'three';

const _spherical     = new THREE.Spherical();
const _sphericalDelta = new THREE.Spherical();
const _v3 = new THREE.Vector3();

export class OrbitControls {
  constructor(camera, domElement) {
    this.camera     = camera;
    this.domElement = domElement;
    this.target     = new THREE.Vector3(0, 0, 0);

    this.minDistance = 0.5;
    this.maxDistance = 500;
    this.dampingFactor = 0.08;
    this.zoomSpeed  = 0.15;
    this.rotateSpeed = 0.5;

    this._isDragging = false;
    this._lastPointer = { x: 0, y: 0 };
    this._scale = 1.0;
    this._thetaDelta = 0;
    this._phiDelta   = 0;

    // Touch state
    this._touches = [];
    this._lastPinchDist = 0;

    domElement.addEventListener('mousedown',   e => this._onMouseDown(e));
    domElement.addEventListener('mousemove',   e => this._onMouseMove(e));
    domElement.addEventListener('mouseup',     () => { this._isDragging = false; });
    domElement.addEventListener('wheel',       e => this._onWheel(e), { passive: false });
    domElement.addEventListener('touchstart',  e => this._onTouchStart(e), { passive: false });
    domElement.addEventListener('touchmove',   e => this._onTouchMove(e),  { passive: false });
    domElement.addEventListener('touchend',    () => { this._touches = []; });
    domElement.addEventListener('contextmenu', e => e.preventDefault());

    window.addEventListener('keydown', e => {
      if (e.key === 'r' || e.key === 'R') this._reset();
    });
  }

  _reset() {
    this.camera.position.set(0, 3, 22);
    this.target.set(0, 0, 0);
    this._thetaDelta = 0;
    this._phiDelta   = 0;
    this._scale = 1;
  }

  _onMouseDown(e) {
    this._isDragging = true;
    this._lastPointer = { x: e.clientX, y: e.clientY };
  }

  _onMouseMove(e) {
    if (!this._isDragging) return;
    const dx = e.clientX - this._lastPointer.x;
    const dy = e.clientY - this._lastPointer.y;
    this._lastPointer = { x: e.clientX, y: e.clientY };

    const el = this.domElement;
    this._thetaDelta -= (2 * Math.PI * dx) / el.clientHeight * this.rotateSpeed;
    this._phiDelta   -= (2 * Math.PI * dy) / el.clientHeight * this.rotateSpeed;
  }

  _onWheel(e) {
    e.preventDefault();
    if (e.deltaY > 0) this._scale *= 1 + this.zoomSpeed;
    else              this._scale /= 1 + this.zoomSpeed;
  }

  _onTouchStart(e) {
    e.preventDefault();
    this._touches = Array.from(e.touches);
    if (this._touches.length === 2) {
      const dx = this._touches[0].clientX - this._touches[1].clientX;
      const dy = this._touches[0].clientY - this._touches[1].clientY;
      this._lastPinchDist = Math.sqrt(dx*dx + dy*dy);
    }
  }

  _onTouchMove(e) {
    e.preventDefault();
    const touches = Array.from(e.touches);
    if (touches.length === 1 && this._touches.length === 1) {
      const dx = touches[0].clientX - this._touches[0].clientX;
      const dy = touches[0].clientY - this._touches[0].clientY;
      const el = this.domElement;
      this._thetaDelta -= (2 * Math.PI * dx) / el.clientHeight * this.rotateSpeed;
      this._phiDelta   -= (2 * Math.PI * dy) / el.clientHeight * this.rotateSpeed;
    } else if (touches.length === 2 && this._touches.length === 2) {
      const dx = touches[0].clientX - touches[1].clientX;
      const dy = touches[0].clientY - touches[1].clientY;
      const dist = Math.sqrt(dx*dx + dy*dy);
      const delta = this._lastPinchDist / dist;
      this._scale *= delta;
      this._lastPinchDist = dist;
    }
    this._touches = touches;
  }

  update() {
    const offset = _v3.copy(this.camera.position).sub(this.target);

    _spherical.setFromVector3(offset);
    _spherical.theta += this._thetaDelta * this.dampingFactor;
    _spherical.phi   += this._phiDelta   * this.dampingFactor;
    _spherical.phi    = Math.max(0.01, Math.min(Math.PI - 0.01, _spherical.phi));

    const scale = 1 + (this._scale - 1) * this.dampingFactor;
    _spherical.radius = THREE.MathUtils.clamp(
      _spherical.radius * scale,
      this.minDistance,
      this.maxDistance
    );

    this._thetaDelta *= (1 - this.dampingFactor);
    this._phiDelta   *= (1 - this.dampingFactor);
    this._scale       = 1 + (this._scale - 1) * (1 - this.dampingFactor);

    offset.setFromSpherical(_spherical);
    this.camera.position.copy(this.target).add(offset);
    this.camera.lookAt(this.target);
  }
}
