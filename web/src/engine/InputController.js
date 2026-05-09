/**
 * InputController — wraps keyboard, pointer-lock, and click-to-select logic.
 * Heavy logic (selection raycasting) is forwarded here so main.js stays lean.
 */
export class InputController {
  constructor(canvas, camera, controls) {
    this.canvas   = canvas;
    this.camera   = camera;
    this.controls = controls;

    // Click-to-select: dispatch a custom event so objects can react
    canvas.addEventListener('click', e => this._onClick(e));
  }

  _onClick(e) {
    const nx = (e.clientX / window.innerWidth)  * 2 - 1;
    const ny = -(e.clientY / window.innerHeight) * 2 + 1;
    canvas.dispatchEvent(new CustomEvent('universe:select', {
      detail: { ndc: { x: nx, y: ny } },
      bubbles: true,
    }));
  }
}
