/**
 * HUD — coordinates all DOM overlays, nearest-object detection, scale readout.
 */
import * as THREE from 'three';

const SCALE_BANDS = [
  { threshold: 800, label: 'Cosmic Web' },
  { threshold: 200, label: 'Intergalactic' },
  { threshold: 50,  label: 'Galactic' },
  { threshold: 10,  label: 'Interstellar' },
  { threshold: 2,   label: 'Stellar' },
  { threshold: 0,   label: 'Planetary' },
];

export class HUD {
  constructor(engine) {
    this.engine     = engine;
    this._fpsEl     = document.getElementById('hud-fps');
    this._posEl     = document.getElementById('hud-position');
    this._scaleEl   = document.getElementById('hud-scale');
    this._nearEl    = document.getElementById('hud-nearest');
    this._timer     = 0;
  }

  setFPS(fps) {
    if (!this._fpsEl) return;
    this._fpsEl.textContent = fps;
    this._fpsEl.style.color = fps >= 55 ? '#22d3ee' : fps >= 30 ? '#fbbf24' : '#f87171';
  }

  update(dt) {
    this._timer += dt;
    if (this._timer < 0.08) return;
    this._timer = 0;

    const abs = this.engine.absoluteCameraPosition;
    if (this._posEl) {
      this._posEl.textContent = `${fmt(abs.x)} / ${fmt(abs.y)} / ${fmt(abs.z)}`;
    }

    const dist = abs.length();
    if (this._scaleEl) {
      const band = SCALE_BANDS.find(b => dist >= b.threshold) ?? SCALE_BANDS[SCALE_BANDS.length-1];
      this._scaleEl.textContent = band.label;
    }

    // Nearest object from octree
    if (this._nearEl) {
      const nearby = this.engine.octree.queryRadius(abs, 200, []);
      if (nearby.length > 0) {
        const nearest = nearby.reduce((a, b) =>
          a.worldPos.distanceTo(abs) < b.worldPos.distanceTo(abs) ? a : b
        );
        const d = nearest.worldPos.distanceTo(abs);
        this._nearEl.textContent = `${nearest.id.replace(/_\d+$/, '')} (${fmt(d)} u)`;
      } else {
        this._nearEl.textContent = '—';
      }
    }
  }
}

function fmt(v) {
  if (Math.abs(v) >= 1000) return v.toExponential(2);
  return v.toFixed(2);
}
