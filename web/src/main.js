import * as THREE from 'three';
import { UniverseEngine }  from './engine/UniverseEngine.js';
import { OrbitControls }   from './engine/OrbitControls.js';
import { FlyCamera }       from './engine/FlyCamera.js';
import { UniverseMap }     from './universe/UniverseMap.js';
import { BlackHoleObject } from './objects/BlackHoleObject.js';
import { StarFieldObject } from './objects/StarFieldObject.js';
import { StarSystemObject } from './objects/StarSystemObject.js';
import { ObjectSpawner }   from './ui/ObjectSpawner.js';
import { HUD }             from './ui/HUD.js';

// ── DOM refs ──────────────────────────────────────────────────────────────────
const canvas  = document.getElementById('universe-canvas');
const loading = document.getElementById('loading-screen');
const fill    = document.getElementById('loader-fill');
const status  = document.getElementById('loader-status');

function setProgress(pct, msg) {
  fill.style.width   = `${pct}%`;
  status.textContent = msg;
}
const tick = (ms = 16) => new Promise(r => setTimeout(r, ms));

// ── Boot ──────────────────────────────────────────────────────────────────────
async function boot() {
  setProgress(8,  'Creating WebGL2 context…');    await tick();
  const engine = new UniverseEngine(canvas);

  setProgress(18, 'Building Octree…');             await tick();
  // Octree already created inside engine

  setProgress(28, 'Generating universe (Worker)…'); await tick();
  const universeMap = new UniverseMap(engine);
  await universeMap.generate();

  setProgress(50, 'Compiling shaders…');            await tick();
  // Initial scene: near the Milky Way analogue — spawn a default BH + starfield
  const starField = new StarFieldObject(engine, { count: 10000, seed: 8765 });
  await starField.build();

  const defaultBH = new BlackHoleObject(engine, { mass: 10, spin: 0.0, accretionTemp: 1.2e7 });
  await defaultBH.build();
  engine.addSpatialObject({ id: 'default_bh', worldPos: new THREE.Vector3(0,0,0), radius: 5 });

  setProgress(68, 'Initialising camera controls…'); await tick();

  // ── Camera modes ──────────────────────────────────────────────────────────
  const orbitControls = new OrbitControls(engine.camera, canvas);
  const flyCamera     = new FlyCamera(engine.camera, canvas);
  let   cameraMode    = 'orbit';   // 'orbit' | 'fly' | 'cinematic'

  // Cinematic tour state
  let cinematicT      = 0;
  const cinematicPath = [
    new THREE.Vector3(0, 3, 22),
    new THREE.Vector3(8, 5, 18),
    new THREE.Vector3(-6, -2, 25),
    new THREE.Vector3(0, 10, 30),
  ];

  engine.camera.position.set(0, 3, 22);
  engine.camera.lookAt(0, 0, 0);
  orbitControls.target.set(0, 0, 0);

  setProgress(80, 'Wiring UI…');                    await tick();

  const hud     = new HUD(engine);
  const spawner = new ObjectSpawner(engine, universeMap);

  // ── Camera mode buttons ───────────────────────────────────────────────────
  function setCameraMode(mode) {
    cameraMode = mode;
    document.querySelectorAll('.cam-btn').forEach(b => b.classList.remove('active'));
    document.getElementById(`btn-${mode}`)?.classList.add('active');
    const flyHint = document.getElementById('fly-hint');

    if (mode === 'fly') {
      flyCamera.activate();
      flyHint?.classList.remove('hidden');
      document.getElementById('controls-panel')?.setAttribute('hidden', '');
    } else {
      flyCamera.deactivate();
      flyHint?.classList.add('hidden');
      document.getElementById('controls-panel')?.removeAttribute('hidden');
    }
  }

  document.getElementById('btn-orbit')?.addEventListener('click', () => setCameraMode('orbit'));
  document.getElementById('btn-fly')?.addEventListener('click',   () => setCameraMode('fly'));
  document.getElementById('btn-cinematic')?.addEventListener('click', () => {
    setCameraMode('cinematic');
    cinematicT = 0;
  });

  // ── Quality buttons ───────────────────────────────────────────────────────
  function setQuality(q) {
    engine.setQuality(q);
    document.querySelectorAll('.q-btn').forEach((b, i) => {
      b.classList.toggle('active', i === q);
    });
  }
  document.getElementById('btn-q0')?.addEventListener('click', () => setQuality(0));
  document.getElementById('btn-q1')?.addEventListener('click', () => setQuality(1));
  document.getElementById('btn-q2')?.addEventListener('click', () => setQuality(2));
  setQuality(1);  // Start at Medium

  // ESC exits fly
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && cameraMode === 'fly') setCameraMode('orbit');
    if ((e.key === 'f' || e.key === 'F') && cameraMode !== 'fly') setCameraMode('fly');
    if (e.key === 'r' || e.key === 'R') {
      engine.camera.position.set(0, 3, 22);
      orbitControls.target.set(0, 0, 0);
    }
  });

  setProgress(95, 'Ready');                          await tick();
  loading.classList.add('fade-out');
  document.getElementById('hud').classList.remove('hidden');

  // Also inject crosshair
  const xhair = document.createElement('div');
  xhair.id = 'crosshair';
  document.getElementById('app').appendChild(xhair);

  // Toast div inside HUD
  const toast = document.createElement('div');
  toast.id = 'toast';
  document.getElementById('hud').appendChild(toast);

  // ── Live object tracking for scene ───────────────────────────────────────
  const liveObjects = [starField, defaultBH];

  // ── Animation loop ────────────────────────────────────────────────────────
  let lastTime   = performance.now();
  let frameCount = 0, fpsTimer = 0;

  function loop(now) {
    const dt = Math.min((now - lastTime) / 1000, 0.05);
    lastTime = now;

    fpsTimer += dt; frameCount++;
    if (fpsTimer >= 0.5) {
      hud.setFPS(Math.round(frameCount / fpsTimer));
      frameCount = 0; fpsTimer = 0;
    }

    // Camera update
    if (cameraMode === 'fly') {
      flyCamera.update(dt);
    } else if (cameraMode === 'cinematic') {
      cinematicT += dt * 0.04;
      const t  = cinematicT % 1.0;
      const i  = Math.floor(t * cinematicPath.length) % cinematicPath.length;
      const i2 = (i + 1) % cinematicPath.length;
      const lt = (t * cinematicPath.length) % 1;
      engine.camera.position.lerpVectors(cinematicPath[i], cinematicPath[i2], lt);
      engine.camera.lookAt(0, 0, 0);
    } else {
      orbitControls.update();
    }

    // Update engine / spatial index
    engine.update(dt);

    // Update all scene objects
    liveObjects.forEach(o => o.update?.(dt));
    universeMap.update(dt);
    spawner.update(dt);
    hud.update(dt);

    engine.render();
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

boot().catch(err => {
  console.error('[Singularity] Fatal:', err);
  status.textContent = `Error: ${err.message}`;
  fill.style.background = '#ef4444';
});
