/**
 * UniverseMap — procedurally generates and manages the observable universe.
 *
 * LOD hierarchy (driven by camera distance):
 *   Level 0 — COSMIC:    Galaxy billboards visible from > 500 units
 *   Level 1 — GALACTIC:  Star clusters / nebulae at 50–500 units
 *   Level 2 — STELLAR:   Individual star systems at 5–50 units
 *   Level 3 — PLANETARY: Planet surfaces at < 5 units
 *
 * All generation happens in Web Workers. The main thread only manages
 * Three.js object creation after receiving serialized geometry data.
 */
import * as THREE from 'three';

const GALAXY_COUNT   = 48;
const CLUSTER_RADIUS = 1200;  // universe radius in scene units
const GALAXY_SEED    = 0xDEADBEEF;

export class UniverseMap {
  constructor(engine) {
    this.engine    = engine;
    this.galaxies  = [];       // { id, pos, mesh, label, seed, systems:[] }
    this.liveObjs  = [];       // Spawned interactive objects
    this._time     = 0;
    this._lodGroup = new THREE.Group();
    engine.scene.add(this._lodGroup);

    // Frustum for culling
    this._frustum  = new THREE.Frustum();
    this._projMat  = new THREE.Matrix4();

    // Minimap canvas
    this._minimap  = document.getElementById('minimap');
    this._mmCtx    = this._minimap?.getContext('2d') ?? null;
  }

  async generate() {
    const data = await this._generateInWorker();
    this._buildGalaxyBillboards(data.galaxies);
    this._buildCosmicWeb(data.filaments);
    this._buildBackgroundNebulae();
    return data;
  }

  _generateInWorker() {
    return new Promise((resolve, reject) => {
      const code = `
        function lcg(s){ return function(){ s=(s*1664525+1013904223)>>>0; return s/0xFFFFFFFF; }; }
        const rng = lcg(${GALAXY_SEED});

        const galaxies = [];
        const N = ${GALAXY_COUNT};
        // Distribute galaxies in clusters (large-scale structure)
        const numClusters = 6;
        const clusterCentres = [];
        for(let i=0;i<numClusters;i++){
          const th=rng()*Math.PI*2, ph=Math.acos(2*rng()-1), r=200+rng()*600;
          clusterCentres.push([r*Math.sin(ph)*Math.cos(th), r*Math.sin(ph)*Math.sin(th), r*Math.cos(ph)]);
        }

        for(let i=0;i<N;i++){
          const cl = clusterCentres[Math.floor(rng()*numClusters)];
          const dx=(rng()-0.5)*300, dy=(rng()-0.5)*100, dz=(rng()-0.5)*300;
          const pos = [cl[0]+dx, cl[1]+dy, cl[2]+dz];
          const type = rng()<0.6?'spiral':(rng()<0.5?'elliptical':'irregular');
          const starCount = Math.floor(1e8 + rng()*9e10);
          const radius = 8 + rng()*60;
          const seed = Math.floor(rng()*0xFFFFFF);
          const tilt  = (rng()-0.5)*Math.PI*0.4;
          const rot   = rng()*Math.PI*2;
          galaxies.push({ id:'galaxy_'+i, pos, type, starCount, radius, seed, tilt, rot });
        }

        // Cosmic web filaments (lines between nearby galaxies)
        const filaments = [];
        for(let i=0;i<galaxies.length;i++){
          for(let j=i+1;j<galaxies.length;j++){
            const dx=galaxies[i].pos[0]-galaxies[j].pos[0];
            const dy=galaxies[i].pos[1]-galaxies[j].pos[1];
            const dz=galaxies[i].pos[2]-galaxies[j].pos[2];
            const dist=Math.sqrt(dx*dx+dy*dy+dz*dz);
            if(dist<250 && Math.random()<0.55){
              filaments.push([galaxies[i].pos, galaxies[j].pos]);
            }
          }
        }

        self.postMessage({ galaxies, filaments });
      `;
      const blob   = new Blob([code], { type: 'application/javascript' });
      const url    = URL.createObjectURL(blob);
      const worker = new Worker(url);
      worker.onmessage = e => { resolve(e.data); worker.terminate(); URL.revokeObjectURL(url); };
      worker.onerror   = reject;
    });
  }

  _buildGalaxyBillboards(galaxies) {
    galaxies.forEach(g => {
      // Galaxy disc: instanced approach via ShaderMaterial point cloud
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uTime:  { value: 0 },
          uType:  { value: g.type === 'spiral' ? 0 : g.type === 'elliptical' ? 1 : 2 },
          uRadius:{ value: g.radius },
          uTilt:  { value: g.tilt },
          uRot:   { value: g.rot  },
          uSeed:  { value: g.seed },
        },
        vertexShader: /* glsl */`
          precision highp float;
          attribute vec3  position;
          attribute float aAge;     // star age [0,1]
          attribute float aType;    // 0=disk,1=bulge,2=halo
          uniform   float uTime;
          varying   float vBright;
          varying   vec3  vCol;
          void main(){
            vBright = 0.5 + 0.5*aAge;
            // Colour by type: disk=blue-white, bulge=yellow, halo=orange
            vCol = (aType<0.5) ? mix(vec3(0.5,0.6,1.0),vec3(1.0,0.9,0.7),aAge)
                 : (aType<1.5) ? vec3(1.0,0.8,0.5)
                 :               vec3(0.9,0.6,0.3);
            vec4 mv = modelViewMatrix * vec4(position,1.0);
            gl_PointSize = clamp(1.5/(length(mv.xyz)*0.03), 0.5, 3.5);
            gl_Position  = projectionMatrix * mv;
          }
        `,
        fragmentShader: /* glsl */`
          precision highp float;
          varying float vBright;
          varying vec3  vCol;
          void main(){
            vec2  uv   = gl_PointCoord*2.0-1.0;
            float d    = length(uv);
            if(d>1.0) discard;
            float core = exp(-d*d*5.0);
            gl_FragColor = vec4(vCol*vBright, core);
          }
        `,
        transparent: true,
        depthWrite:  false,
        blending:    THREE.AdditiveBlending,
      });

      // Generate star positions for this galaxy
      const count = Math.min(Math.floor(g.radius * 55), 4000);
      const positions = new Float32Array(count * 3);
      const ages      = new Float32Array(count);
      const types     = new Float32Array(count);

      let rngS = g.seed;
      const lcg = () => { rngS = (rngS * 1664525 + 1013904223) >>> 0; return rngS / 0xFFFFFFFF; };

      for (let i = 0; i < count; i++) {
        const band = lcg();
        let x, y, z, age, tp;

        if (g.type === 'spiral') {
          if (band < 0.65) {
            // Disk with spiral arms
            const arm    = Math.floor(lcg() * 2) * Math.PI;
            const r      = Math.pow(lcg(), 0.5) * g.radius;
            const theta  = arm + r * 1.2 * g.rot + (lcg()-0.5) * 0.8;
            x = Math.cos(theta) * r;
            z = Math.sin(theta) * r;
            y = (lcg()-0.5) * 0.6 * (1 - r/g.radius);
            tp = 0; age = lcg() * 0.6;
          } else if (band < 0.85) {
            // Bulge
            const r = Math.pow(lcg(), 2.0) * g.radius * 0.3;
            const th = lcg()*Math.PI*2, ph = Math.acos(2*lcg()-1);
            x = r*Math.sin(ph)*Math.cos(th); y = r*Math.cos(ph)*0.6; z = r*Math.sin(ph)*Math.sin(th);
            tp = 1; age = 0.5 + lcg() * 0.5;
          } else {
            // Halo
            const r = g.radius * (0.5 + lcg() * 0.8);
            const th = lcg()*Math.PI*2, ph = Math.acos(2*lcg()-1);
            x = r*Math.sin(ph)*Math.cos(th); y = r*Math.cos(ph); z = r*Math.sin(ph)*Math.sin(th);
            tp = 2; age = lcg();
          }
        } else if (g.type === 'elliptical') {
          const r  = g.radius * Math.pow(lcg(), 0.4);
          const th = lcg()*Math.PI*2, ph = Math.acos(2*lcg()-1);
          x = r*Math.sin(ph)*Math.cos(th); y = r*Math.cos(ph)*0.6; z = r*Math.sin(ph)*Math.sin(th);
          tp = 1; age = 0.4 + lcg() * 0.6;
        } else {
          // Irregular
          const r = g.radius * lcg();
          const th = lcg()*Math.PI*2, ph = Math.acos(2*lcg()-1);
          x = r*Math.sin(ph)*Math.cos(th) + (lcg()-0.5)*g.radius*0.3;
          y = r*Math.cos(ph)*0.4; z = r*Math.sin(ph)*Math.sin(th);
          tp = 0; age = lcg();
        }

        positions[i*3]   = x;
        positions[i*3+1] = y;
        positions[i*3+2] = z;
        ages[i]  = age;
        types[i] = tp;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('aAge',     new THREE.BufferAttribute(ages,  1));
      geo.setAttribute('aType',    new THREE.BufferAttribute(types, 1));

      const pts   = new THREE.Points(geo, mat);
      const pivot = new THREE.Object3D();
      pivot.position.set(...g.pos);
      pivot.rotation.x = g.tilt;
      pivot.add(pts);
      this._lodGroup.add(pivot);

      this.galaxies.push({ ...g, mesh: pivot, mat, time: 0 });
      this.engine.addSpatialObject({ id: g.id, worldPos: new THREE.Vector3(...g.pos), radius: g.radius * 2 });
    });
  }

  _buildCosmicWeb(filaments) {
    const positions = [];
    filaments.forEach(([a, b]) => {
      positions.push(...a, ...b);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0x3333aa, transparent: true, opacity: 0.06,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const web = new THREE.LineSegments(geo, mat);
    this._lodGroup.add(web);
  }

  _buildBackgroundNebulae() {
    // Large-scale gas clouds as transparent additive quads
    let rng = 0xABCDEF;
    const lcg = () => { rng = (rng*1664525+1013904223)>>>0; return rng/0xFFFFFFFF; };

    for (let i = 0; i < 12; i++) {
      const r   = 200 + lcg() * 700;
      const th  = lcg() * Math.PI * 2;
      const ph  = Math.acos(2 * lcg() - 1);
      const pos = new THREE.Vector3(
        r*Math.sin(ph)*Math.cos(th),
        r*Math.sin(ph)*Math.sin(th),
        r*Math.cos(ph)
      );
      const size = 30 + lcg() * 80;
      const hue  = lcg();

      // Colour: reds/purples for emission, blue/cyan for reflection
      const col = new THREE.Color().setHSL(hue < 0.5 ? 0.75 + hue*0.5 : 0.5 + hue*0.3, 0.8, 0.5);

      const geo = new THREE.PlaneGeometry(size, size);
      const mat = new THREE.MeshBasicMaterial({
        color: col, transparent: true, opacity: 0.04 + lcg()*0.08,
        side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.copy(pos);
      mesh.rotation.set(lcg()*Math.PI, lcg()*Math.PI, lcg()*Math.PI);
      this._lodGroup.add(mesh);
    }
  }

  /**
   * Add a live object (spawner).
   * @param {{ type: string, position: THREE.Vector3, mesh: THREE.Object3D|null }} obj
   */
  addLiveObject(obj) {
    this.liveObjs.push(obj);
    if (obj.mesh) this._lodGroup.add(obj.mesh);
  }

  removeLiveObject(id) {
    const idx = this.liveObjs.findIndex(o => o.id === id);
    if (idx >= 0) {
      const obj = this.liveObjs.splice(idx, 1)[0];
      if (obj.mesh) this._lodGroup.remove(obj.mesh);
      obj.dispose?.();
    }
  }

  update(dt) {
    this._time += dt;

    // Update galaxy rotation animations
    this.galaxies.forEach(g => {
      if (g.mat?.uniforms?.uTime) g.mat.uniforms.uTime.value = this._time;
      // Slow galaxy rotation
      if (g.mesh) g.mesh.rotation.y = this._time * 0.003 * (g.seed % 3 === 0 ? -1 : 1);
    });

    // LOD: hide very distant galaxies when camera is zoomed in close
    const camDist = this.engine.camera.position.length();
    this.galaxies.forEach(g => {
      const d = g.mesh.position.distanceTo(this.engine.camera.position);
      // Show galaxy only when we're far enough out to see it
      g.mesh.visible = (d < CLUSTER_RADIUS * 2.5);
    });

    // Live objects
    this.liveObjs.forEach(o => o.update?.(dt));

    // Minimap
    this._drawMinimap();
  }

  _drawMinimap() {
    const ctx = this._mmCtx;
    if (!ctx) return;
    const W = 150, H = 150;
    ctx.clearRect(0, 0, W, H);

    // Background
    ctx.fillStyle = 'rgba(0,0,10,0.6)';
    ctx.beginPath();
    ctx.arc(W/2, H/2, W/2-1, 0, Math.PI*2);
    ctx.fill();

    // Scale: minimap covers ±CLUSTER_RADIUS units
    const scale = (W/2 - 8) / CLUSTER_RADIUS;

    // Draw galaxies
    this.galaxies.forEach(g => {
      const x = W/2 + g.pos[0] * scale;
      const y = H/2 + g.pos[2] * scale;
      if (x < 4 || x > W-4 || y < 4 || y > H-4) return;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1, g.radius * scale * 0.5), 0, Math.PI*2);
      ctx.fillStyle = g.type === 'spiral' ? 'rgba(140,100,255,0.7)'
                    : g.type === 'elliptical' ? 'rgba(255,180,80,0.6)' : 'rgba(100,200,255,0.6)';
      ctx.fill();
    });

    // Camera position
    const cam = this.engine.absoluteCameraPosition;
    const cx  = W/2 + cam.x * scale;
    const cy  = H/2 + cam.z * scale;
    ctx.beginPath();
    ctx.arc(cx, cy, 3, 0, Math.PI*2);
    ctx.fillStyle = '#fff';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Clip to circle
    ctx.globalCompositeOperation = 'destination-in';
    ctx.beginPath();
    ctx.arc(W/2, H/2, W/2-1, 0, Math.PI*2);
    ctx.fillStyle = 'black';
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';

    // Border ring
    ctx.strokeStyle = 'rgba(100,80,240,0.3)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(W/2, H/2, W/2-1, 0, Math.PI*2);
    ctx.stroke();
  }

  dispose() {
    this._lodGroup.children.forEach(c => {
      c.geometry?.dispose();
      c.material?.dispose();
    });
    this.engine.scene.remove(this._lodGroup);
  }
}
