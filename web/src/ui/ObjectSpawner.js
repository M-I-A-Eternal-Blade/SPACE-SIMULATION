/**
 * ObjectSpawner — creates live interactive objects at the camera's focus point.
 *
 * Supports:
 *   black holes (Schwarzschild, Kerr, supermassive)
 *   neutron stars, white dwarfs
 *   main sequence stars (O, G, M types)
 *   planets (terrestrial, gas giant, ice world)
 *   galaxies, nebulae
 *
 * All heavy generation is async — the spawner shows a transient placement
 * ghost mesh immediately, then replaces it with the real mesh once ready.
 */
import * as THREE from 'three';
import { BlackHoleObject } from '../objects/BlackHoleObject.js';
import { PlanetObject }    from '../objects/PlanetObject.js';

let _spawnId = 0;

const SPAWN_CONFIGS = {
  schwarzschild_bh: {
    label: 'Schwarzschild Black Hole', icon: '⬤', color: '#a78bfa',
    stats: [ ['Mass','10 M☉'], ['Rs','29.5 km'], ['Photon Sphere','44.3 km'], ['ISCO','88.5 km'], ['Spin','0'] ],
  },
  kerr_bh: {
    label: 'Kerr Black Hole', icon: '◉', color: '#fb923c',
    stats: [ ['Mass','20 M☉'], ['Spin (a/M)','0.95'], ['ISCO (prograde)','20.1 km'], ['Frame-drag','Yes'] ],
  },
  supermassive_bh: {
    label: 'Supermassive Black Hole', icon: '◎', color: '#c084fc',
    stats: [ ['Mass','10⁹ M☉'], ['Rs','2.95 × 10⁹ km'], ['Photon Sphere','4.4 × 10⁹ km'], ['Spin','~0.85'] ],
  },
  neutron_star: {
    label: 'Neutron Star (Pulsar)', icon: '✦', color: '#67e8f9',
    stats: [ ['Mass','1.4 M☉'], ['Radius','~10 km'], ['Density','~5×10¹⁷ kg/m³'], ['Period','33 ms'] ],
  },
  white_dwarf: {
    label: 'White Dwarf', icon: '★', color: '#e2e8f0',
    stats: [ ['Mass','0.6 M☉'], ['Radius','~7000 km'], ['Temp','~25 000 K'], ['Class','DA'] ],
  },
  star_o: {
    label: 'O-type Star', icon: '●', color: '#bfdbfe',
    stats: [ ['Mass','~30 M☉'], ['Temp','~40 000 K'], ['Luminosity','~100 000 L☉'], ['Lifetime','~3 Myr'] ],
  },
  star_g: {
    label: 'G-type Star (Sun-like)', icon: '●', color: '#fde68a',
    stats: [ ['Mass','1 M☉'], ['Temp','5 778 K'], ['Luminosity','1 L☉'], ['Lifetime','~10 Gyr'] ],
  },
  star_m: {
    label: 'M-type Star (Red Dwarf)', icon: '●', color: '#fca5a5',
    stats: [ ['Mass','~0.3 M☉'], ['Temp','~3 000 K'], ['Luminosity','~0.004 L☉'], ['Lifetime','~1 Tyr'] ],
  },
  planet_earth: {
    label: 'Terrestrial Planet', icon: '🌍', color: '#34d399',
    stats: [ ['Radius','1.0 R⊕'], ['Atm.','N₂/O₂ Earth-like'], ['Ocean','Yes'], ['Biomes','All'] ],
  },
  planet_gas: {
    label: 'Gas Giant', icon: '🪐', color: '#f59e0b',
    stats: [ ['Radius','~11 R⊕'], ['Composition','H₂/He'], ['Rings','Yes'], ['Moons','62+'] ],
  },
  planet_ice: {
    label: 'Ice World', icon: '❄', color: '#7dd3fc',
    stats: [ ['Radius','~3 R⊕'], ['Surface','Water ice'], ['Subsurface','Liquid ocean'], ['Temp','~70 K'] ],
  },
  galaxy: {
    label: 'Spiral Galaxy', icon: '🌀', color: '#a78bfa',
    stats: [ ['Stars','~200 billion'], ['Diameter','~100 kly'], ['Type','Sb/Sc'], ['DM Halo','Yes'] ],
  },
  nebula: {
    label: 'Emission Nebula', icon: '☁', color: '#f9a8d4',
    stats: [ ['Composition','H₂, He, O, N'], ['Diameter','~50 ly'], ['Temperature','~10 000 K'], ['Type','H II region'] ],
  },
};

export class ObjectSpawner {
  constructor(engine, universeMap) {
    this.engine      = engine;
    this.universeMap = universeMap;
    this._objects    = [];
    this._panel      = document.getElementById('object-panel');
    this._panelStats = document.getElementById('panel-stats');
    this._panelName  = document.getElementById('object-name');
    this._panelType  = document.getElementById('object-type');
    this._panelIcon  = document.getElementById('object-icon');

    // Wire panel close button
    document.getElementById('panel-close')?.addEventListener('click', () => {
      this._panel?.classList.add('hidden');
    });

    // Wire spawner sidebar toggle
    const sp = document.getElementById('spawner-panel');
    document.getElementById('spawner-toggle')?.addEventListener('click', () => {
      sp?.classList.toggle('collapsed');
    });

    // Wire spawn buttons
    document.querySelectorAll('.spawn-btn').forEach(btn => {
      btn.addEventListener('click', () => this.spawn(btn.dataset.type));
    });
  }

  async spawn(type) {
    const cfg = SPAWN_CONFIGS[type];
    if (!cfg) return;

    const id  = `spawned_${type}_${_spawnId++}`;
    const pos = this._spawnPosition();

    // Show info panel immediately
    this._showPanel(cfg);
    showToast(`Spawning ${cfg.label}…`);

    // Ghost mesh while building
    const ghost = this._makeGhost(pos, cfg.color);
    this.engine.scene.add(ghost);

    let mesh = null;

    try {
      switch (type) {
        case 'schwarzschild_bh':
        case 'supermassive_bh': {
          const bh = new BlackHoleObject(this.engine, {
            mass: type === 'supermassive_bh' ? 1e9 : 10,
            spin: 0.0,
            accretionTemp: type === 'supermassive_bh' ? 5e6 : 1e7,
          });
          await bh.build();
          this._objects.push(bh);
          this.engine.scene.remove(ghost);
          showToast(`${cfg.label} deployed`);
          return;
        }

        case 'kerr_bh': {
          const bh = new BlackHoleObject(this.engine, { mass: 20, spin: 0.95, accretionTemp: 2e7 });
          await bh.build();
          this._objects.push(bh);
          this.engine.scene.remove(ghost);
          showToast(`${cfg.label} deployed`);
          return;
        }

        case 'planet_earth':
        case 'planet_ice': {
          const seed = Math.floor(Math.random() * 9999);
          const planet = new PlanetObject(this.engine, {
            seed,
            radius: type === 'planet_ice' ? 3.2 : 6.371,
            atmosphereHeight: 0.07,
            atmosphereRayleigh: type === 'planet_ice'
              ? new THREE.Vector3(0.4, 0.7, 1.0)
              : new THREE.Vector3(0.18, 0.42, 1.0),
            atmosphereMie: 0.003,
          });
          await planet.build();
          planet._planetMesh.position.copy(pos);
          planet._atmMesh.position.copy(pos);
          this._objects.push(planet);
          this.engine.scene.remove(ghost);
          showToast(`${cfg.label} deployed`);
          return;
        }

        default:
          mesh = this._buildGenericMesh(type, pos, cfg);
          break;
      }
    } catch (e) {
      console.error('[Spawner] Error:', e);
      showToast('Spawn error: ' + e.message, 'error');
    }

    this.engine.scene.remove(ghost);
    if (mesh) {
      this.engine.scene.add(mesh);
      this.engine.addSpatialObject({ id, worldPos: pos.clone(), radius: 2 });
      this.universeMap.addLiveObject({ id, mesh, update: null, dispose: () => { mesh.geometry?.dispose(); mesh.material?.dispose(); } });
      showToast(`${cfg.label} deployed`);
    }
  }

  _buildGenericMesh(type, pos, cfg) {
    let geo, mat;

    if (type === 'neutron_star') {
      geo = new THREE.SphereGeometry(0.15, 16, 12);
      mat = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 } },
        vertexShader: `varying vec3 vNorm; void main(){ vNorm=normalize(normal); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        fragmentShader: `
          precision highp float;
          uniform float uTime;
          varying vec3 vNorm;
          void main(){
            float beam = pow(max(dot(vNorm,vec3(0.,1.,0.)),0.),8.0);
            float pulse = 0.5+0.5*sin(uTime*190.0);  // 33ms period pulsar
            vec3 col = mix(vec3(0.2,0.6,1.0), vec3(1.,1.,1.), beam*pulse);
            gl_FragColor = vec4(col, 1.0);
          }
        `,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      // Pulsed light
      const light = new THREE.PointLight(0x99ccff, 3.0, 30);
      light.position.copy(pos);
      mesh.add(light);
      this._objects.push({ update: dt => { mat.uniforms.uTime.value += dt; light.intensity = 1+2*Math.abs(Math.sin(mat.uniforms.uTime.value*190)); }, dispose: ()=>{geo.dispose();mat.dispose();} });
      return mesh;
    }

    if (type === 'white_dwarf') {
      geo = new THREE.SphereGeometry(0.6, 20, 16);
      mat = new THREE.MeshBasicMaterial({ color: 0xddeeff });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      const light = new THREE.PointLight(0xddeeff, 1.5, 60);
      light.position.copy(pos);
      mesh.add(light);
      return mesh;
    }

    const starColors = { star_o: 0xaaccff, star_g: 0xffee88, star_m: 0xff8866 };
    const starRadius = { star_o: 3.5, star_g: 1.0, star_m: 0.4 };

    if (starColors[type]) {
      geo = new THREE.SphereGeometry(starRadius[type] ?? 1, 24, 18);
      mat = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uCol: { value: new THREE.Color(starColors[type]) } },
        vertexShader: `varying vec3 vN; uniform float uTime; void main(){ vN=normalize(normal); gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        fragmentShader: `
          precision highp float;
          uniform vec3 uCol; uniform float uTime; varying vec3 vN;
          float hash(float n){return fract(sin(n)*43758.5);}
          void main(){
            float gran = hash(floor(vN.x*20.+uTime*0.1)*137.+floor(vN.y*20.)*41.);
            float limb = pow(abs(dot(vN,vec3(0.,0.,1.))),0.4);
            vec3 col = uCol * (0.85+0.15*gran) * (0.6+0.4*limb);
            gl_FragColor = vec4(col,1.0);
          }
        `,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      const lPow = { star_o: 8, star_g: 2, star_m: 0.5 };
      const light = new THREE.PointLight(starColors[type], lPow[type] ?? 2, 200);
      light.position.copy(pos);
      mesh.add(light);
      this._objects.push({ update: dt => { mat.uniforms.uTime.value += dt; }, dispose: ()=>{geo.dispose();mat.dispose();} });
      return mesh;
    }

    if (type === 'planet_gas') {
      geo = new THREE.SphereGeometry(4, 40, 30);
      const hue = Math.random() * 0.15 + 0.05;
      mat = new THREE.ShaderMaterial({
        uniforms: { uTime: { value: 0 }, uHue: { value: hue } },
        vertexShader: `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`,
        fragmentShader: `
          precision highp float;
          uniform float uTime, uHue; varying vec2 vUv;
          vec3 hsv(float h,float s,float v){vec4 K=vec4(1.,2./3.,1./3.,3.); vec3 p=abs(fract(vec3(h)+K.xyz)*6.-K.www); return v*mix(K.xxx,clamp(p-K.xxx,0.,1.),s);}
          float hash(float n){return fract(sin(n)*43758.5);}
          void main(){
            float band = sin(vUv.y*22.+uTime*0.04+sin(vUv.x*3.)*0.5)*0.5+0.5;
            vec3 col = hsv(uHue+band*0.08, 0.7, 0.6+0.4*band);
            float storm = exp(-pow(length(vUv-vec2(0.7,0.48))*7.,2.));
            col = mix(col, vec3(0.95,0.8,0.7), storm*0.5);
            gl_FragColor = vec4(col,1.);
          }
        `,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      // Ring
      const rGeo = new THREE.RingGeometry(5.5, 9.0, 80, 3);
      const rMat = new THREE.MeshBasicMaterial({ color: 0xbbaa88, side: THREE.DoubleSide, transparent: true, opacity: 0.5, depthWrite: false });
      const ring = new THREE.Mesh(rGeo, rMat);
      ring.rotation.x = Math.PI/2 + 0.2;
      mesh.add(ring);
      this._objects.push({ update: dt => { mat.uniforms.uTime.value += dt; mesh.rotation.y += dt*0.05; }, dispose: ()=>{geo.dispose();mat.dispose();rGeo.dispose();rMat.dispose();} });
      return mesh;
    }

    if (type === 'galaxy') {
      // Re-use UniverseMap galaxy builder inline
      geo = new THREE.BufferGeometry();
      const N = 8000;
      const pts = new Float32Array(N*3);
      let s = Math.floor(Math.random()*9999);
      const lcg = () => { s=(s*1664525+1013904223)>>>0; return s/0xFFFFFFFF; };
      const R = 20 + lcg()*30;
      for (let i=0;i<N;i++) {
        const arm = Math.floor(lcg()*2)*Math.PI;
        const r   = Math.pow(lcg(),.5)*R;
        const th  = arm + r*1.1 + (lcg()-.5)*.7;
        pts[i*3]  = Math.cos(th)*r; pts[i*3+1]=(lcg()-.5)*.6*(1-r/R); pts[i*3+2]=Math.sin(th)*r;
      }
      geo.setAttribute('position', new THREE.BufferAttribute(pts,3));
      mat = new THREE.PointsMaterial({ color: 0xaabbff, size: 0.18, transparent:true, opacity:0.7, depthWrite:false, blending: THREE.AdditiveBlending });
      const ptsMesh = new THREE.Points(geo, mat);
      ptsMesh.position.copy(pos);
      return ptsMesh;
    }

    if (type === 'nebula') {
      const group = new THREE.Group();
      group.position.copy(pos);
      const R = 15 + Math.random()*25;
      for (let i=0;i<6;i++) {
        const bGeo = new THREE.SphereGeometry(R*(0.3+Math.random()*0.7), 8, 6);
        const col  = new THREE.Color().setHSL(0.7+Math.random()*0.3, 0.8, 0.5);
        const bMat = new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.04+Math.random()*0.06, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false });
        const blob = new THREE.Mesh(bGeo, bMat);
        blob.position.set((Math.random()-.5)*R, (Math.random()-.5)*R*.3, (Math.random()-.5)*R);
        group.add(blob);
      }
      return group;
    }

    return null;
  }

  _spawnPosition() {
    // Spawn in front of camera at a reasonable distance
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(this.engine.camera.quaternion);
    const dist = Math.max(this.engine.camera.position.length() > 100 ? 30 : 12, 8);
    return this.engine.camera.position.clone().addScaledVector(dir, dist);
  }

  _makeGhost(pos, color) {
    const geo  = new THREE.SphereGeometry(0.5, 8, 6);
    const mat  = new THREE.MeshBasicMaterial({ color, wireframe: true, transparent: true, opacity: 0.4 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.copy(pos);
    return mesh;
  }

  _showPanel(cfg) {
    if (!this._panel) return;
    this._panelName.textContent = cfg.label;
    this._panelType.textContent = cfg.icon;
    this._panelIcon.textContent = cfg.icon;
    this._panelStats.innerHTML  = '';
    (cfg.stats || []).forEach(([k, v]) => {
      const row = document.createElement('div');
      row.className = 'stat-row';
      row.innerHTML = `<span class="stat-label">${k}</span><span class="stat-value mono">${v}</span>`;
      this._panelStats.appendChild(row);
    });
    this._panel.classList.remove('hidden');
  }

  update(dt) {
    this._objects.forEach(o => o.update?.(dt));
  }

  dispose() {
    this._objects.forEach(o => o.dispose?.());
  }
}

// ── Toast notification ─────────────────────────────────────────────────────────
let _toastTimer = null;
function showToast(msg, type = 'info') {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    document.getElementById('hud').appendChild(el);
  }
  el.textContent = msg;
  el.className   = 'show';
  el.style.background = type === 'error' ? 'rgba(239,68,68,0.9)' : 'rgba(124,58,237,0.9)';
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => el.classList.remove('show'), 2500);
}

export { showToast };
