import * as THREE from 'three';
import { BlackHoleObject } from '../objects/BlackHoleObject.js';
import { PlanetObject }    from '../objects/PlanetObject.js';
import { StarFieldObject } from '../objects/StarFieldObject.js';
import { StarSystemObject } from '../objects/StarSystemObject.js';
import { OrbitControls }   from '../engine/OrbitControls.js';

/**
 * SceneManager — owns the lifecycle of every scene preset.
 *
 * Each scene is destroyed then asynchronously rebuilt on switch so the
 * main thread is never blocked during procedural generation.
 */
export class SceneManager {
  constructor(engine) {
    this.engine   = engine;
    this.active   = null;    // { name, objects: [], dispose() }
    this.controls = new OrbitControls(engine.camera, engine.renderer.domElement);

    // Expose controls to engine so InputController can reference them
    engine.controls = this.controls;
  }

  async loadScene(name) {
    // Tear down current scene
    if (this.active) {
      for (const obj of this.active.objects) obj.dispose?.();
      this.active.objects.forEach(o => {
        if (o.mesh) this.engine.scene.remove(o.mesh);
      });
      // Clear spatial index
      this.engine.octree.items = [];
      this.engine.octree.children = null;
    }

    const objects = [];

    switch (name) {
      case 'schwarzschild':
        await this._buildSchwarzschild(objects);
        break;
      case 'kerr':
        await this._buildKerr(objects);
        break;
      case 'planet':
        await this._buildPlanet(objects);
        break;
      case 'system':
        await this._buildStarSystem(objects);
        break;
    }

    this.active = { name, objects };
    this.engine.camera.position.set(0, 3, 22);
    this.engine.camera.lookAt(0, 0, 0);
    this.controls.target.set(0, 0, 0);
    this.controls.update();
  }

  async _buildSchwarzschild(objects) {
    const sf = new StarFieldObject(this.engine, { count: 8000, seed: 1337 });
    await sf.build();
    objects.push(sf);

    const bh = new BlackHoleObject(this.engine, {
      mass: 10,            // solar masses
      spin: 0.0,           // Schwarzschild
      accretionTemp: 1e7,  // K
    });
    await bh.build();
    objects.push(bh);
    this.engine.addSpatialObject({ id: bh.id, worldPos: new THREE.Vector3(0,0,0), radius: bh.rs * 3 });
  }

  async _buildKerr(objects) {
    const sf = new StarFieldObject(this.engine, { count: 8000, seed: 2025 });
    await sf.build();
    objects.push(sf);

    const bh = new BlackHoleObject(this.engine, {
      mass: 20,
      spin: 0.95,          // near-extremal Kerr (a/M = 0.95)
      accretionTemp: 2e7,
    });
    await bh.build();
    objects.push(bh);
  }

  async _buildPlanet(objects) {
    const sf = new StarFieldObject(this.engine, { count: 6000, seed: 999 });
    await sf.build();
    objects.push(sf);

    const planet = new PlanetObject(this.engine, {
      seed: 42,
      radius: 6.371,        // Earth-radii units
      atmosphereHeight: 0.08,
      atmosphereRayleigh: new THREE.Vector3(0.18, 0.42, 1.0),
      atmosphereMie: 0.003,
    });
    await planet.build();
    objects.push(planet);
  }

  async _buildStarSystem(objects) {
    const sys = new StarSystemObject(this.engine, { seed: 7777 });
    await sys.build();
    objects.push(sys);
  }

  update(dt) {
    if (!this.active) return;
    for (const obj of this.active.objects) obj.update?.(dt);
    this.controls.update();
  }
}
