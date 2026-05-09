/**
 * FlyCamera — free-flight first-person camera.
 *
 * Controls:
 *   WASD / Arrow keys — translate
 *   Mouse drag        — look (no pointer-lock required, but uses delta)
 *   Q / E             — roll
 *   Shift             — 5× speed boost
 *   Scroll wheel      — change base speed
 *   R                 — reset to origin
 *   ESC               — exit fly mode
 *
 * Transitions smoothly via exponential damping on velocity.
 */
import * as THREE from 'three';

export class FlyCamera {
  constructor(camera, domElement) {
    this.camera     = camera;
    this.domElement = domElement;
    this.active     = false;

    // Speed in scene units / second
    this.baseSpeed  = 4.0;
    this.boost      = 5.0;

    // Velocity & angular velocity (damped)
    this._vel     = new THREE.Vector3();
    this._angVel  = new THREE.Vector2();
    this._roll    = 0;

    // Euler accumulator (yaw-pitch order)
    this._yaw   = 0;
    this._pitch = 0;

    // Input state
    this._keys = {};
    this._lastMouse = null;
    this._mouseDown = false;

    this._onKey   = e => this._keys[e.code] = (e.type === 'keydown');
    this._onMouseD = e => { if (this.active) { this._mouseDown = true; this._lastMouse = { x: e.clientX, y: e.clientY }; } };
    this._onMouseM = e => {
      if (!this.active || !this._mouseDown) return;
      const dx = e.clientX - this._lastMouse.x;
      const dy = e.clientY - this._lastMouse.y;
      this._lastMouse = { x: e.clientX, y: e.clientY };
      this._yaw   -= dx * 0.0022;
      this._pitch -= dy * 0.0022;
      this._pitch  = Math.max(-Math.PI/2 + 0.01, Math.min(Math.PI/2 - 0.01, this._pitch));
    };
    this._onMouseU = () => { this._mouseDown = false; };
    this._onWheel  = e => {
      this.baseSpeed = Math.max(0.2, Math.min(200, this.baseSpeed * (e.deltaY > 0 ? 1.25 : 0.8)));
    };

    window.addEventListener('keydown', this._onKey);
    window.addEventListener('keyup',   this._onKey);
    domElement.addEventListener('mousedown',  this._onMouseD);
    domElement.addEventListener('mousemove',  this._onMouseM);
    window.addEventListener('mouseup',   this._onMouseU);
    domElement.addEventListener('wheel', this._onWheel, { passive: true });
  }

  activate() {
    this.active = true;
    this.domElement.classList.add('fly-mode');
    document.body.classList.add('fly-mode');

    // Decompose current camera orientation into yaw/pitch
    const euler = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
    this._yaw   = euler.y;
    this._pitch = euler.x;
  }

  deactivate() {
    this.active = false;
    this._keys  = {};
    this._mouseDown = false;
    this.domElement.classList.remove('fly-mode');
    document.body.classList.remove('fly-mode');
    this._vel.set(0, 0, 0);
  }

  update(dt) {
    if (!this.active) return;

    const speed = this.baseSpeed * (_key(this._keys, 'ShiftLeft') || _key(this._keys, 'ShiftRight') ? this.boost : 1);

    // Build input vector in camera-local space
    const inputLocal = new THREE.Vector3(
      (_bool(this._keys,'KeyD')||_bool(this._keys,'ArrowRight')) - (_bool(this._keys,'KeyA')||_bool(this._keys,'ArrowLeft')),
      (_bool(this._keys,'Space')) - (_bool(this._keys,'ControlLeft')||_bool(this._keys,'KeyC')),
      (_bool(this._keys,'KeyS')||_bool(this._keys,'ArrowDown'))  - (_bool(this._keys,'KeyW')||_bool(this._keys,'ArrowUp'))
    ).multiplyScalar(speed);

    // Roll
    const rollInput = (_bool(this._keys,'KeyE') - _bool(this._keys,'KeyQ')) * 0.04;

    // Apply yaw/pitch quaternion to get world-space move vector
    const quat = new THREE.Quaternion().setFromEuler(new THREE.Euler(this._pitch, this._yaw, this._roll, 'YXZ'));
    const inputWorld = inputLocal.clone().applyQuaternion(quat);

    // Exponential velocity damping
    const damping = Math.pow(0.06, dt);
    this._vel.lerp(inputWorld, 1 - damping);

    this._roll += rollInput;
    this._roll  *= Math.pow(0.1, dt);  // auto-level roll

    this.camera.position.addScaledVector(this._vel, dt);
    this.camera.quaternion.setFromEuler(new THREE.Euler(this._pitch, this._yaw, this._roll, 'YXZ'));
  }

  dispose() {
    window.removeEventListener('keydown', this._onKey);
    window.removeEventListener('keyup',   this._onKey);
    this.domElement.removeEventListener('mousedown', this._onMouseD);
    this.domElement.removeEventListener('mousemove', this._onMouseM);
    window.removeEventListener('mouseup', this._onMouseU);
    this.domElement.removeEventListener('wheel', this._onWheel);
  }
}

function _bool(keys, code) { return keys[code] ? 1 : 0; }
function _key(keys, ...codes) { return codes.some(c => keys[c]); }
