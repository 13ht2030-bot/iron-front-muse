/**
 * IRON FRONT: STACKED COMMAND — True 3D WebGL2 Tactical Low-Poly Renderer (Three.js + Blender .glb)
 * Shared by both Player TPS (index.html) and Spectator Lounge (lounge.html).
 * Coordinate mapping: Sim (x, y, alt) -> Three.js (x, altY, y), facing +X -> rotation.y = -angle.
 */

import * as THREE from '../assets/vendor/three.module.min.js';
import { GLTFLoader } from '../assets/vendor/GLTFLoader.js';
import { WORLD_SIZE } from './mapGen.js';

const MODEL_FILES = [
  'tank_player',
  'tank_assault_blue', 'tank_assault_red',
  'tank_cmd_blue', 'tank_cmd_red',
  'tank_sniper_blue', 'tank_sniper_red',
  'scout_blue', 'scout_red',
  'supply_blue', 'supply_red',
  'bldg_office', 'bldg_apt', 'bldg_depot',
  'bldg_desert_tower', 'bldg_desert_house',
  'hq_blue', 'hq_red',
  'obs_barricade', 'obs_rock',
];

export function getRoofTopY(bldg) {
  if (!bldg) return 0;
  if (bldg.key === 'bldg_office') return 87.5;
  if (bldg.key === 'bldg_apt') return 69.5;
  if (bldg.key === 'bldg_desert_tower') return 71.5;
  return 40;
}

function getVehicleModelKey(role, faction, isPlayer = false) {
  if (isPlayer) return 'tank_player';
  const side = faction === 'ally' ? 'blue' : 'red';
  if (role === 'COMMAND') return `tank_cmd_${side}`;
  if (role === 'SUPPLY') return `supply_${side}`;
  if (role === 'SCOUT') return `scout_${side}`;
  if (role === 'OVERWATCH') return `tank_sniper_${side}`;
  return `tank_assault_${side}`;
}

export class Renderer3D {
  constructor(canvas, labelCanvas = null) {
    this.canvas = canvas;
    this.labelCanvas = labelCanvas;
    this.lctx = labelCanvas ? labelCanvas.getContext('2d') : null;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.0));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(56, 16 / 9, 4, 2800);

    this.templates = new Map();
    this.worldGroup = new THREE.Group();
    this.scene.add(this.worldGroup);

    // Dynamic object pools / maps
    this.buildingMeshes = new Map();
    this.rampMeshes = new Map();
    this.obstacleMeshes = new Map();
    this.unitMeshes = new Map();
    this.playerMesh = null;
    this.playerTurret = null;
    this.playerFlagRing = null;
    this.hqMeshes = [];
    this.sectorMeshes = [];
    this.cloudGroup = new THREE.Group();
    this.scene.add(this.cloudGroup);

    // 3D Player Weapon Range Ring (shows exact firing reach on ground/rooftop!)
    this.playerRangeRing = new THREE.Mesh(
      new THREE.RingGeometry(0.985, 1.0, 64),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.42 })
    );
    this.playerRangeRing.rotation.x = -Math.PI / 2;
    this.playerRangeRing.visible = false;
    this.scene.add(this.playerRangeRing);

    // Pooled daylight-visible 3D Tracers & Explosions (shared materials = faster FPS!)
    this.bulletGroup = new THREE.Group();
    this.scene.add(this.bulletGroup);
    this.bulletPool = [];
    this.bulletGeo = new THREE.BoxGeometry(5.0, 5.0, 30);
    this.bulletMats = {
      player: new THREE.MeshBasicMaterial({ color: 0xfff176 }),
      roof: new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
      ally: new THREE.MeshBasicMaterial({ color: 0x60a5fa }),
      enemy: new THREE.MeshBasicMaterial({ color: 0xff3b3b }),
    };

    this.fxGroup = new THREE.Group();
    this.scene.add(this.fxGroup);
    this.fxPool = [];
    this.fxSphereGeo = new THREE.IcosahedronGeometry(1, 0);

    // Radio & supply link line segments
    this.radioLineMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.55 });
    this.supplyLineMat = new THREE.LineBasicMaterial({ color: 0x4ade80, transparent: true, opacity: 0.78 });
    this.radioLineGeo = new THREE.BufferGeometry();
    this.supplyLineGeo = new THREE.BufferGeometry();
    this.radioLines = new THREE.LineSegments(this.radioLineGeo, this.radioLineMat);
    this.supplyLines = new THREE.LineSegments(this.supplyLineGeo, this.supplyLineMat);
    this.scene.add(this.radioLines);
    this.scene.add(this.supplyLines);

    // 3D CTF Flags
    this.flagMeshes = {
      ally: this._createFlagMesh(0x0ea5e9),
      enemy: this._createFlagMesh(0xef4444),
    };
    this.scene.add(this.flagMeshes.ally.group);
    this.scene.add(this.flagMeshes.enemy.group);

    // Lighting (512x512 tight shadow map for stable 60fps!)
    this.hemiLight = new THREE.HemisphereLight(0x93d8ff, 0x4b5563, 0.95);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff6e0, 1.85);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(512, 512);
    const d = 460;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.camera.near = 100;
    this.sunLight.shadow.camera.far = 1500;
    this.sunLight.shadow.bias = -0.001;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.groundMesh = null;
    this.groundTex = null;
    this.lastRubbleCount = 0;

    this.raycaster = new THREE.Raycaster();
    this.tmpVec = new THREE.Vector3();
    this.resize();
  }

  _createFlagMesh(colorHex) {
    const group = new THREE.Group();
    const pole = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.3, 62, 8),
      new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.4, metalness: 0.5 })
    );
    pole.position.y = 31;
    pole.castShadow = true;
    group.add(pole);

    const cloth = new THREE.Mesh(
      new THREE.BoxGeometry(28, 16, 1.4),
      new THREE.MeshStandardMaterial({ color: colorHex, emissive: colorHex, emissiveIntensity: 0.35, roughness: 0.5 })
    );
    cloth.position.set(14, 52, 0);
    cloth.castShadow = true;
    group.add(cloth);

    const baseRing = new THREE.Mesh(
      new THREE.RingGeometry(18, 24, 24),
      new THREE.MeshBasicMaterial({ color: colorHex, side: THREE.DoubleSide, transparent: true, opacity: 0.75 })
    );
    baseRing.rotation.x = -Math.PI / 2;
    baseRing.position.y = 1.2;
    group.add(baseRing);

    return { group, pole, cloth, baseRing };
  }

  async loadAllModels() {
    const loader = new GLTFLoader();
    await Promise.all(MODEL_FILES.map((name) => new Promise((resolve) => {
      loader.load(
        `/assets/models/${name}.glb`,
        (gltf) => {
          gltf.scene.traverse((obj) => {
            if (obj.isMesh) {
              obj.castShadow = true;
              obj.receiveShadow = true;
            }
          });
          this.templates.set(name, gltf.scene);
          resolve();
        },
        undefined,
        (err) => {
          console.warn(`Failed to load model ${name}.glb`, err);
          resolve();
        }
      );
    })));
  }

  _cloneModel(key) {
    const tpl = this.templates.get(key);
    if (!tpl) {
      const fallback = new THREE.Mesh(
        new THREE.BoxGeometry(24, 16, 24),
        new THREE.MeshStandardMaterial({ color: 0x94a3b8 })
      );
      const g = new THREE.Group();
      g.add(fallback);
      return g;
    }
    return tpl.clone(true);
  }

  resize(w, h) {
    const width = Math.max(300, Math.floor(w || this.canvas.clientWidth || window.innerWidth));
    const height = Math.max(200, Math.floor(h || this.canvas.clientHeight || window.innerHeight));
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.labelCanvas) {
      this.labelCanvas.width = width;
      this.labelCanvas.height = height;
    }
  }

  setupOperation(op) {
    // Clear previous world
    while (this.worldGroup.children.length > 0) this.worldGroup.remove(this.worldGroup.children[0]);
    while (this.cloudGroup.children.length > 0) this.cloudGroup.remove(this.cloudGroup.children[0]);
    this.buildingMeshes.clear();
    this.rampMeshes.clear();
    this.obstacleMeshes.clear();
    this.unitMeshes.clear();
    this.hqMeshes.length = 0;
    this.sectorMeshes.length = 0;
    this.playerMesh = null;
    this.playerTurret = null;
    this.lastRubbleCount = 0;

    // Sky, Fog & Lighting by Weather + Map
    const wId = op.weather.id;
    const isDesert = op.mapType === 'DESERT';
    if (wId === 'NIGHT') {
      this.scene.background = new THREE.Color(0x0c1b33);
      this.scene.fog = new THREE.FogExp2(0x0e1f38, 0.00055);
      this.hemiLight.color.setHex(0x3b6ea5);
      this.hemiLight.groundColor.setHex(0x18202c);
      this.hemiLight.intensity = 0.75;
      this.sunLight.color.setHex(0x93c5fd);
      this.sunLight.intensity = 1.05;
    } else if (wId === 'SANDSTORM') {
      this.scene.background = new THREE.Color(0xd2a463);
      this.scene.fog = new THREE.FogExp2(0xd2a463, 0.00095);
      this.hemiLight.color.setHex(0xfde68a);
      this.hemiLight.groundColor.setHex(0x92683b);
      this.hemiLight.intensity = 1.0;
      this.sunLight.color.setHex(0xfbbf24);
      this.sunLight.intensity = 1.35;
    } else if (wId === 'RAIN') {
      this.scene.background = new THREE.Color(0x5a7891);
      this.scene.fog = new THREE.FogExp2(0x5a7891, 0.00052);
      this.hemiLight.color.setHex(0xb8d4e8);
      this.hemiLight.groundColor.setHex(0x3a4754);
      this.hemiLight.intensity = 0.9;
      this.sunLight.color.setHex(0xdbeafe);
      this.sunLight.intensity = 1.2;
    } else if (isDesert) {
      this.scene.background = new THREE.Color(0x47b5f5);
      this.scene.fog = new THREE.FogExp2(0x8bd3fa, 0.00028);
      this.hemiLight.color.setHex(0xa8e0ff);
      this.hemiLight.groundColor.setHex(0xc29b61);
      this.hemiLight.intensity = 1.05;
      this.sunLight.color.setHex(0xfff5db);
      this.sunLight.intensity = 2.0;
    } else {
      // Vivid Blue Sky Urban Daylight!
      this.scene.background = new THREE.Color(0x38a6f0);
      this.scene.fog = new THREE.FogExp2(0x7cc8fa, 0.00026);
      this.hemiLight.color.setHex(0x9edbff);
      this.hemiLight.groundColor.setHex(0x52606d);
      this.hemiLight.intensity = 1.0;
      this.sunLight.color.setHex(0xfff8e7);
      this.sunLight.intensity = 1.95;
    }

    // Crisp 3D Clouds in CLEAR weather
    if (wId === 'CLEAR') {
      const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.88 });
      for (let i = 0; i < 18; i++) {
        const cg = new THREE.Group();
        const w1 = 90 + (i * 37) % 110;
        const m1 = new THREE.Mesh(new THREE.BoxGeometry(w1, 18, 52 + (i * 19) % 45), cloudMat);
        const m2 = new THREE.Mesh(new THREE.BoxGeometry(w1 * 0.62, 16, 40), cloudMat);
        m2.position.set(12, 12, 0);
        cg.add(m1, m2);
        cg.position.set((i * 317) % WORLD_SIZE, 360 + (i % 4) * 55, (i * 463) % WORLD_SIZE);
        this.cloudGroup.add(cg);
      }
    }

    // 3D Ground Plane using op.ground CanvasTexture
    this.groundTex = new THREE.CanvasTexture(op.ground);
    this.groundTex.colorSpace = THREE.SRGBColorSpace;
    this.groundTex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const groundGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE);
    const groundMat = new THREE.MeshStandardMaterial({ map: this.groundTex, roughness: 0.92, metalness: 0.02 });
    this.groundMesh = new THREE.Mesh(groundGeo, groundMat);
    this.groundMesh.rotation.x = -Math.PI / 2;
    this.groundMesh.position.set(WORLD_SIZE * 0.5, 0, WORLD_SIZE * 0.5);
    this.groundMesh.receiveShadow = true;
    this.worldGroup.add(this.groundMesh);

    // Perimeter border curb
    const borderMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.9 });
    for (const [bx, bz, bw, bd] of [
      [WORLD_SIZE * 0.5, -16, WORLD_SIZE + 64, 32],
      [WORLD_SIZE * 0.5, WORLD_SIZE + 16, WORLD_SIZE + 64, 32],
      [-16, WORLD_SIZE * 0.5, 32, WORLD_SIZE],
      [WORLD_SIZE + 16, WORLD_SIZE * 0.5, 32, WORLD_SIZE],
    ]) {
      const bm = new THREE.Mesh(new THREE.BoxGeometry(bw, 26, bd), borderMat);
      bm.position.set(bx, 13, bz);
      this.worldGroup.add(bm);
    }

    // Buildings + Rooftop Access Pads
    const rampGeo = new THREE.RingGeometry(14, 22, 20);
    const rampMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide, transparent: true, opacity: 0.8 });
    for (const b of op.buildings) {
      const m = this._cloneModel(b.key);
      m.position.set(b.x, 0, b.y);
      m.rotation.y = -b.angle;
      this.worldGroup.add(m);
      this.buildingMeshes.set(b.id, m);

      if (b.hasRooftop) {
        const rm = new THREE.Mesh(rampGeo, rampMat);
        rm.rotation.x = -Math.PI / 2;
        rm.position.set(b.rampX, 1.4, b.rampY);
        this.worldGroup.add(rm);
        this.rampMeshes.set(b.id, rm);
      }
    }

    // Obstacles
    for (const o of (op.obstacles || [])) {
      this._ensureObstacleMesh(o);
    }

    // HQs
    for (const hq of [op.allyHQ, op.enemyHQ]) {
      const m = this._cloneModel(hq.faction === 'ally' ? 'hq_blue' : 'hq_red');
      m.position.set(hq.x, 0, hq.y);
      this.worldGroup.add(m);
      this.hqMeshes.push({ hq, mesh: m });
    }

    // Conquest Sectors (only visible in CONQUEST mode)
    if (op.gameMode !== 'CTF') {
      for (const s of op.sectors) {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(s.radius - 6, s.radius, 36),
          new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.55 })
        );
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(s.x, 1.2, s.y);
        this.worldGroup.add(ring);
        this.sectorMeshes.push({ s, ring });
      }
    }
  }

  _ensureObstacleMesh(o) {
    if (this.obstacleMeshes.has(o.id)) return this.obstacleMeshes.get(o.id);
    const m = this._cloneModel(o.key);
    m.position.set(o.x, 0, o.y);
    m.rotation.y = -o.angle;
    if (o.isRubblePile) m.scale.set(1.25, 0.85, 1.25);
    this.worldGroup.add(m);
    this.obstacleMeshes.set(o.id, m);
    return m;
  }

  _ensurePlayerMesh() {
    if (this.playerMesh) return;
    this.playerMesh = this._cloneModel('tank_player');
    this.playerTurret = this.playerMesh.getObjectByName('Turret') || null;
    this.playerFlagRing = new THREE.Mesh(
      new THREE.RingGeometry(28, 36, 28),
      new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
    );
    this.playerFlagRing.rotation.x = -Math.PI / 2;
    this.playerFlagRing.position.y = 2.0;
    this.playerFlagRing.visible = false;
    this.playerMesh.add(this.playerFlagRing);
    this.worldGroup.add(this.playerMesh);
  }

  _ensureUnitMesh(id, role, faction, isExternal = false) {
    if (this.unitMeshes.has(id)) return this.unitMeshes.get(id);
    const key = getVehicleModelKey(role, faction, isExternal);
    const group = this._cloneModel(key);
    const turret = group.getObjectByName('Turret') || null;

    // High-contrast team halo ring for distant visibility (Item 12)
    const teamHalo = new THREE.Mesh(
      new THREE.RingGeometry(19, 25, 20),
      new THREE.MeshBasicMaterial({
        color: faction === 'enemy' ? 0xff3b3b : 0x38bdf8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: faction === 'enemy' ? 0.9 : 0.65,
      })
    );
    teamHalo.rotation.x = -Math.PI / 2;
    teamHalo.position.y = 1.6;
    group.add(teamHalo);

    // Flag Carrier golden ring + tall beacon pillar (Item 9)
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(27, 36, 24),
      new THREE.MeshBasicMaterial({ color: 0xfacc15, side: THREE.DoubleSide, transparent: true, opacity: 0.92 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 2.2;
    ring.visible = false;
    group.add(ring);

    const beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(2.5, 6.5, 155, 8, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false })
    );
    beacon.position.y = 78;
    beacon.visible = false;
    group.add(beacon);

    this.worldGroup.add(group);
    const entry = { group, turret, ring, beacon, faction };
    this.unitMeshes.set(id, entry);
    return entry;
  }

  /** True 3D Raycast from screen pixels (sx, sy) onto horizontal battlefield plane Y = planeY */
  screenToWorld(sx, sy, planeY = 12) {
    const rect = this.canvas.getBoundingClientRect();
    const ndcX = ((sx - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    const ndcY = -((sy - rect.top) / Math.max(1, rect.height)) * 2 + 1;
    this.raycaster.setFromCamera({ x: ndcX, y: ndcY }, this.camera);
    const ro = this.raycaster.ray.origin;
    const rd = this.raycaster.ray.direction;
    if (Math.abs(rd.y) < 0.001) return { wx: ro.x + rd.x * 400, wy: ro.z + rd.z * 400 };
    const t = Math.max(10, Math.min(1800, (planeY - ro.y) / rd.y));
    return { wx: ro.x + rd.x * t, wy: ro.z + rd.z * t };
  }

  projectToScreen(wx, wy, wz) {
    this.tmpVec.set(wx, wz, wy);
    this.tmpVec.project(this.camera);
    if (this.tmpVec.z > 1 || this.tmpVec.z < -1) return null;
    const w = this.labelCanvas ? this.labelCanvas.width : this.canvas.clientWidth;
    const h = this.labelCanvas ? this.labelCanvas.height : this.canvas.clientHeight;
    return {
      sx: (this.tmpVec.x * 0.5 + 0.5) * w,
      sy: (-this.tmpVec.y * 0.5 + 0.5) * h,
      depth: this.camera.position.distanceTo(new THREE.Vector3(wx, wz, wy)),
    };
  }

  renderFrame(op, sim, cam, opts = {}) {
    const {
      isSpectator = false,
      syncedPilots = null,
      syncedFlags = null,
      paused = false,
      aimInfo = null,
    } = opts;

    // Position True 3D Behind-the-Tank TPS Chase Camera FIRST so proximity culling is exact
    const camElevY = (!isSpectator && sim.player.roofBuilding) ? getRoofTopY(sim.player.roofBuilding) : 0;
    const camDist = camElevY > 20 ? 150 : 128;
    const camHeight = camElevY + (camElevY > 20 ? 84 : 66);
    const shakeX = sim.screenShake > 0 ? (Math.random() - 0.5) * sim.screenShake * 0.7 : 0;
    const shakeY = sim.screenShake > 0 ? (Math.random() - 0.5) * sim.screenShake * 0.5 : 0;

    const cos = Math.cos(cam.angle);
    const sin = Math.sin(cam.angle);
    this.camera.position.set(
      cam.x - cos * camDist + shakeX,
      camHeight + shakeY,
      cam.y - sin * camDist
    );
    this.camera.lookAt(
      cam.x + cos * 140,
      camElevY + 14,
      cam.y + sin * 140
    );

    // Update ground texture if new craters/rubble were stamped
    if (this.groundTex && op.rubbleZones.length !== this.lastRubbleCount) {
      this.groundTex.needsUpdate = true;
      this.lastRubbleCount = op.rubbleZones.length;
    }

    // Drift clouds gently
    for (let i = 0; i < this.cloudGroup.children.length; i++) {
      const c = this.cloudGroup.children[i];
      c.position.x = (c.position.x + 0.12) % WORLD_SIZE;
    }

    // Sync Buildings (hide destroyed, scale slightly down on damage)
    for (const b of op.buildings) {
      const m = this.buildingMeshes.get(b.id);
      if (m) {
        m.visible = !b.destroyed;
        if (!b.destroyed && b.hp < b.maxHp) {
          m.scale.y = Math.max(0.65, 0.65 + 0.35 * (b.hp / b.maxHp));
        }
      }
      const rm = this.rampMeshes.get(b.id);
      if (rm) {
        rm.visible = !b.destroyed;
        if (!b.destroyed) {
          const s = 0.92 + 0.14 * Math.sin(sim.time * 5);
          rm.scale.set(s, s, 1);
        }
      }
    }

    // Sync Obstacles (including newly spawned rubble piles!)
    if (op.obstacles) {
      for (const o of op.obstacles) {
        const m = this._ensureObstacleMesh(o);
        m.visible = !o.destroyed;
      }
    }

    // Sync Conquest Sectors
    for (const { s, ring } of this.sectorMeshes) {
      ring.material.color.setHex(s.owner === 'ally' ? 0x38bdf8 : s.owner === 'enemy' ? 0xf87171 : 0xfacc15);
    }

    // Sync Sim Units (5v5 Muses)
    const activeIds = new Set();
    if (!isSpectator) {
      for (const u of sim.units) {
        if (u.dead) continue;
        const uid = `u_${u.id}`;
        activeIds.add(uid);
        const entry = this._ensureUnitMesh(uid, u.role, u.faction, false);
        const uy = u.roofBuilding ? getRoofTopY(u.roofBuilding) : 0;
        entry.group.position.set(u.x, uy, u.y);
        entry.group.rotation.y = -u.angle;

        // Item 16: Hide allied units too close to camera so they never block view!
        const camToUnit = Math.hypot(
          u.x - this.camera.position.x,
          (uy + 14) - this.camera.position.y,
          u.y - this.camera.position.z
        );
        entry.group.visible = !(u.faction === 'ally' && camToUnit < 92);

        const isCarrier = op.gameMode === 'CTF' && (sim.flags.ally.carrier === u || sim.flags.enemy.carrier === u);
        entry.ring.visible = isCarrier;
        entry.beacon.visible = isCarrier;
        if (isCarrier) {
          const ps = 1 + 0.15 * Math.sin(sim.time * 8);
          entry.ring.scale.set(ps, ps, 1);
        }
      }
    }

    // Sync Server-Synced Muse Pilots in Spectator Lounge
    if (syncedPilots) {
      for (const sp of syncedPilots.values()) {
        if (sp.hp <= 0) continue;
        const uid = `sp_${sp.id}`;
        activeIds.add(uid);
        const entry = this._ensureUnitMesh(uid, sp.role || 'ASSAULT', sp.team, !!sp.isExternal);
        entry.group.position.set(sp.x, 0, sp.y);
        entry.group.rotation.y = -sp.angle;
        entry.group.visible = true;
        const srcF = syncedFlags || sim.flags;
        const isCarrier = op.gameMode === 'CTF' && (srcF?.ally?.carrierId === sp.id || srcF?.enemy?.carrierId === sp.id);
        entry.ring.visible = isCarrier;
        entry.beacon.visible = isCarrier;
      }
    }

    // Hide/remove dead units
    for (const [uid, entry] of this.unitMeshes.entries()) {
      if (!activeIds.has(uid)) {
        this.worldGroup.remove(entry.group);
        this.unitMeshes.delete(uid);
      }
    }

    // Sync Player Hero Tank + 3D Range Ring (Item 2)
    if (!isSpectator) {
      this._ensurePlayerMesh();
      const pl = sim.player;
      this.playerMesh.visible = pl.alive;
      if (pl.alive) {
        const py = pl.roofBuilding ? getRoofTopY(pl.roofBuilding) : 0;
        this.playerMesh.position.set(pl.x, py, pl.y);
        this.playerMesh.rotation.y = -pl.hullAngle;
        if (this.playerTurret) {
          this.playerTurret.rotation.y = -(pl.turretAngle - pl.hullAngle);
        }
        const hasFlag = op.gameMode === 'CTF' && sim.flags.enemy.carrier === pl;
        this.playerFlagRing.visible = hasFlag;
        if (hasFlag) {
          const ps = 1 + 0.15 * Math.sin(sim.time * 8);
          this.playerFlagRing.scale.set(ps, ps, 1);
        }

        // Player Weapon Range Ring on ground
        const rng = typeof sim.getPlayerRange === 'function' ? sim.getPlayerRange() : 640;
        this.playerRangeRing.visible = true;
        this.playerRangeRing.position.set(pl.x, 2.0, pl.y);
        this.playerRangeRing.scale.set(rng, rng, 1);
        this.playerRangeRing.material.color.setHex(aimInfo && aimInfo.outOfRange ? 0xef4444 : 0x38bdf8);
        this.playerRangeRing.material.opacity = aimInfo && aimInfo.outOfRange ? 0.58 : 0.36;
      } else {
        this.playerRangeRing.visible = false;
      }
    } else {
      this.playerRangeRing.visible = false;
    }

    // Sync 3D CTF Flags (non-obstructive when carried by player!)
    const showFlags = op.gameMode === 'CTF';
    const srcFlags = syncedFlags || sim.flags;
    for (const side of ['ally', 'enemy']) {
      const fm = this.flagMeshes[side];
      const f = srcFlags?.[side];
      if (!showFlags || !f) {
        fm.group.visible = false;
        continue;
      }
      fm.group.visible = true;
      const carriedByPlayer = !isSpectator && f.state === 'CARRIED' && f.carrier === sim.player;
      if (carriedByPlayer) {
        const ang = sim.player.hullAngle;
        const fx = sim.player.x - Math.cos(ang) * 14 - Math.sin(ang) * 13;
        const fy = sim.player.y - Math.sin(ang) * 14 + Math.cos(ang) * 13;
        const py = sim.player.roofBuilding ? getRoofTopY(sim.player.roofBuilding) : 0;
        fm.group.position.set(fx, py + 11, fy);
        fm.group.scale.set(0.42, 0.38, 0.42);
        fm.baseRing.visible = false;
      } else {
        const cy = f.state === 'CARRIED' ? 18 : 0;
        fm.group.position.set(f.x, cy, f.y);
        fm.group.scale.set(1, 1, 1);
        fm.baseRing.visible = f.state !== 'CARRIED';
      }
      fm.cloth.rotation.y = Math.sin(sim.time * 7 + (side === 'ally' ? 0 : 2)) * 0.25;
    }

    // Sync 3D Bullets (pooled with shared daylight-visible tracer materials — Items 3 & 15)
    for (let i = 0; i < sim.bullets.length; i++) {
      const b = sim.bullets[i];
      let bm = this.bulletPool[i];
      if (!bm) {
        bm = new THREE.Mesh(this.bulletGeo, this.bulletMats.player);
        this.bulletGroup.add(bm);
        this.bulletPool.push(bm);
      }
      bm.visible = true;
      const bz = b.fromRoof ? 86 : 14;
      bm.position.set(b.x, bz, b.y);
      bm.rotation.y = -Math.atan2(b.vy, b.vx) + Math.PI / 2;
      if (b.fromPlayer) bm.material = b.fromRoof ? this.bulletMats.roof : this.bulletMats.player;
      else if (b.faction === 'ally') bm.material = this.bulletMats.ally;
      else bm.material = this.bulletMats.enemy;
    }
    for (let i = sim.bullets.length; i < this.bulletPool.length; i++) {
      this.bulletPool[i].visible = false;
    }

    // Sync 3D Explosions & Smoke (pooled)
    const maxFx = Math.min(sim.particles.length, 48);
    for (let i = 0; i < maxFx; i++) {
      const pt = sim.particles[i];
      let fm = this.fxPool[i];
      if (!fm) {
        fm = new THREE.Mesh(
          this.fxSphereGeo,
          new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.85 })
        );
        this.fxGroup.add(fm);
        this.fxPool.push(fm);
      }
      const t = Math.max(0.05, pt.life / pt.maxLife);
      fm.visible = true;
      fm.position.set(pt.x, (1 - t) * 28 + 10, pt.y);
      const r = pt.ring ? pt.size * (1.2 - t * 0.65) * 0.6 : Math.max(3, pt.size * t * 1.1);
      fm.scale.set(r, r * (pt.ring ? 0.35 : 1), r);
      fm.material.color.set(pt.color || '#fb923c');
      fm.material.opacity = t * 0.85;
    }
    for (let i = maxFx; i < this.fxPool.length; i++) {
      this.fxPool[i].visible = false;
    }

    // Sync 3D Radio & Supply Tether Beams
    this._updateLines(this.radioLineGeo, sim.radioLinks, 16);
    this._updateLines(this.supplyLineGeo, sim.supplyLinks, 14);

    // Move shadow-casting Sun to track battlefield focus (update shadow map every 3 frames for stable FPS — Item 15)
    this.frameCount = (this.frameCount || 0) + 1;
    if (this.frameCount === 1) {
      this.renderer.shadowMap.autoUpdate = false;
      this.renderer.shadowMap.needsUpdate = true;
    } else if (this.frameCount % 3 === 0) {
      this.sunLight.position.set(cam.x + 280, 480, cam.y + 220);
      this.sunLight.target.position.set(cam.x, 0, cam.y);
      this.sunLight.target.updateMatrixWorld();
      this.renderer.shadowMap.needsUpdate = true;
    }

    // Render 3D WebGL Scene!
    this.renderer.render(this.scene, this.camera);

    // Render Crisp 2D Projected Nameplates, Damage Numbers, Hit Marker, Directional Damage & Reticle!
    if (this.lctx) {
      this._renderLabels(op, sim, cam, isSpectator, syncedPilots, syncedFlags, paused, aimInfo);
    }
  }

  _updateLines(geo, links, yHeight) {
    if (!links || links.length === 0) {
      geo.setDrawRange(0, 0);
      return;
    }
    const pos = new Float32Array(links.length * 6);
    for (let i = 0; i < links.length; i++) {
      const l = links[i];
      pos[i * 6 + 0] = l.x1;
      pos[i * 6 + 1] = yHeight;
      pos[i * 6 + 2] = l.y1;
      pos[i * 6 + 3] = l.x2;
      pos[i * 6 + 4] = yHeight;
      pos[i * 6 + 5] = l.y2;
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setDrawRange(0, links.length * 2);
  }

  _renderLabels(op, sim, cam, isSpectator, syncedPilots, syncedFlags, paused, aimInfo) {
    const ctx = this.lctx;
    const W = this.labelCanvas.width;
    const H = this.labelCanvas.height;
    ctx.clearRect(0, 0, W, H);

    // Rooftop Access Prompts on nearby intact tall buildings (Item 6)
    if (!isSpectator && sim.player.alive && !sim.player.roofBuilding) {
      for (const b of op.buildings) {
        if (b.destroyed || !b.hasRooftop) continue;
        const d = Math.hypot(b.rampX - sim.player.x, b.rampY - sim.player.y);
        if (d > 260) continue;
        const sp = this.projectToScreen(b.rampX, b.rampY, 18);
        if (!sp) continue;
        const inRange = d <= 128;
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = inRange ? 'rgba(14, 165, 233, 0.92)' : 'rgba(8, 28, 48, 0.85)';
        ctx.fillRect(sp.sx - 46, sp.sy - 15, 92, 19);
        ctx.strokeStyle = inRange ? '#fef08a' : '#38bdf8';
        ctx.lineWidth = inRange ? 2 : 1;
        ctx.strokeRect(sp.sx - 46, sp.sy - 15, 92, 19);
        ctx.fillStyle = inRange ? '#ffffff' : '#bae6fd';
        ctx.fillText(inRange ? '▲ [E] 屋上へ！' : `▲ 屋上 ${Math.round(d)}m`, sp.sx, sp.sy - 2);
      }
    }

    // Muse Nameplates + Role Icons + HP Bars (raised cleanly above turret — Item 12)
    const drawPlate = (wx, wy, wz, name, roleIcon, faction, hp, maxHp, isCarrier, statusTxt, statusCol, isExternal = false) => {
      const sp = this.projectToScreen(wx, wy, wz);
      if (!sp || sp.depth > 1450 || sp.sx < -80 || sp.sx > W + 80 || sp.sy < 20 || sp.sy > H - 20) return;
      const label = `${isExternal ? '★ ' : ''}${roleIcon || ''}${name}`;
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      const tw = Math.max(72, label.length * 7.4 + 14);
      const ny = sp.sy - 22;

      ctx.fillStyle = faction === 'ally' ? 'rgba(8, 30, 56, 0.86)' : 'rgba(72, 12, 16, 0.9)';
      ctx.fillRect(sp.sx - tw / 2, ny - 13, tw, 16);
      ctx.strokeStyle = isCarrier || isExternal ? '#facc15' : (faction === 'ally' ? '#38bdf8' : '#ff4d4d');
      ctx.lineWidth = isCarrier || isExternal ? 2 : 1.4;
      ctx.strokeRect(sp.sx - tw / 2, ny - 13, tw, 16);
      ctx.fillStyle = isCarrier || isExternal ? '#fef08a' : (faction === 'ally' ? '#bae6fd' : '#fecaca');
      ctx.fillText(label, sp.sx, ny - 1);

      const bw = Math.max(38, tw * 0.75);
      ctx.fillStyle = 'rgba(0,0,0,0.78)';
      ctx.fillRect(sp.sx - bw / 2, ny + 5, bw, 4);
      ctx.fillStyle = faction === 'ally' ? '#38bdf8' : '#ef4444';
      ctx.fillRect(sp.sx - bw / 2, ny + 5, bw * Math.max(0, hp / Math.max(1, maxHp)), 4);

      if (statusTxt) {
        ctx.fillStyle = statusCol || '#facc15';
        ctx.font = 'bold 10px sans-serif';
        ctx.fillText(statusTxt, sp.sx, ny - 17);
      }
    };

    if (!isSpectator) {
      for (const u of sim.units) {
        if (u.dead) continue;
        // Skip hidden close-by allied unit plates too
        const entry = this.unitMeshes.get(`u_${u.id}`);
        if (entry && !entry.group.visible) continue;
        const uy = (u.roofBuilding ? getRoofTopY(u.roofBuilding) : 0) + 46;
        const isCarrier = op.gameMode === 'CTF' && (sim.flags.ally.carrier === u || sim.flags.enemy.carrier === u);
        let st = '', col = '#facc15';
        if (isCarrier) { st = '🚩 旗運搬中!!'; col = '#fde047'; }
        else if (u.state === 'ROUT') { st = '! 潰走 (ROUT)'; col = '#facc15'; }
        else if (u.alt > 20) { st = '▲ 高所狙撃'; col = '#7dd3fc'; }
        else if (u.supply < 25 && u.role !== 'SUPPLY') { st = '弾切れ'; col = '#fb923c'; }
        else if (u.spottedTimer > 0 && u.faction === 'enemy') { st = '👁 索敵済'; col = '#f87171'; }
        drawPlate(u.x, u.y, uy, u.callsign, u.roleIcon, u.faction, u.hp, u.maxHp, isCarrier, st, col, false);
      }
    } else if (syncedPilots) {
      const srcF = syncedFlags || sim.flags;
      for (const sp of syncedPilots.values()) {
        if (sp.hp <= 0) continue;
        const isCarrier = op.gameMode === 'CTF' && (srcF?.ally?.carrierId === sp.id || srcF?.enemy?.carrierId === sp.id);
        const tags = [];
        if (isCarrier) tags.push('🚩FLAG');
        if (sp.onRoof) tags.push('▲屋上');
        if (sp.orderLabel) tags.push(`📋${sp.orderLabel}`);
        const statusTxt = tags.join(' ');
        const statusCol = isCarrier ? '#fde047' : (sp.isExternal ? '#7dd3fc' : '#cbd5e1');
        drawPlate(sp.x, sp.y, 46, `${sp.name} [${sp.roleLabel || '突撃'}]`, '', sp.team, sp.hp, sp.maxHp, isCarrier, statusTxt, statusCol, !!sp.isExternal);
      }
    }

    // 3D Projected Flag Tags
    if (op.gameMode === 'CTF') {
      const srcF = syncedFlags || sim.flags;
      for (const side of ['ally', 'enemy']) {
        const f = srcF?.[side];
        if (!f) continue;
        if (!isSpectator && f.state === 'CARRIED' && f.carrier === sim.player) continue;
        const sp = this.projectToScreen(f.x, f.y, (f.state === 'CARRIED' ? 105 : 68));
        if (!sp || sp.depth < 70) continue;
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillRect(sp.sx - 46, sp.sy - 13, 92, 17);
        ctx.fillStyle = side === 'ally' ? '#38bdf8' : '#ff6b6b';
        ctx.fillText(side === 'ally' ? '🚩 BLUE FLAG' : '🚩 RED FLAG', sp.sx, sp.sy);
      }
    }

    // Item 3: High-contrast daylight tracer streaks so bullet trajectories pop in bright sunlight
    if (sim.bullets && sim.bullets.length > 0) {
      ctx.lineCap = 'round';
      for (let i = 0; i < sim.bullets.length; i++) {
        const b = sim.bullets[i];
        const bz = b.fromRoof ? 86 : 14;
        const p1 = this.projectToScreen(b.x, b.y, bz);
        const p0 = this.projectToScreen(b.x - b.vx * 0.055, b.y - b.vy * 0.055, bz);
        if (!p1 || !p0) continue;
        // Dark outline for daylight contrast
        ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.lineWidth = b.fromPlayer ? 6.0 : 4.2;
        ctx.beginPath();
        ctx.moveTo(p0.sx, p0.sy);
        ctx.lineTo(p1.sx, p1.sy);
        ctx.stroke();
        // Vivid glowing tracer core
        ctx.strokeStyle = b.fromPlayer ? (b.fromRoof ? '#38bdf8' : '#fef08a') : (b.faction === 'ally' ? '#60a5fa' : '#ff4d4d');
        ctx.lineWidth = b.fromPlayer ? 3.2 : 2.2;
        ctx.beginPath();
        ctx.moveTo(p0.sx, p0.sy);
        ctx.lineTo(p1.sx, p1.sy);
        ctx.stroke();
      }
    }

    // Item 3: Floating Damage Numbers
    if (!isSpectator && sim.damageNumbers && sim.damageNumbers.length > 0) {
      ctx.textAlign = 'center';
      for (const dn of sim.damageNumbers) {
        const alpha = Math.max(0, Math.min(1, dn.life / dn.maxLife));
        const sp = this.projectToScreen(dn.x, dn.y, (dn.z || 32) + (1 - alpha) * 26);
        if (!sp) continue;
        const big = dn.isKill ?? dn.crit;
        const text = dn.text ?? `-${dn.val}`;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.font = big ? '900 20px sans-serif' : '900 15px sans-serif';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = 'rgba(0,0,0,0.9)';
        ctx.strokeText(text, sp.sx, sp.sy);
        ctx.fillStyle = dn.color || (big ? '#ff6b6b' : '#fef08a');
        ctx.fillText(text, sp.sx, sp.sy);
        ctx.restore();
      }
    }

    // Item 4: Large Screen-Edge Directional Damage Taken Indicators
    if (!isSpectator && sim.damageIndicators && sim.damageIndicators.length > 0) {
      const cx = W * 0.5;
      const cy = H * 0.5;
      const rad = Math.min(W, H) * 0.34;
      let maxAlpha = 0;
      for (const di of sim.damageIndicators) {
        const alpha = Math.max(0, Math.min(1, di.life / di.maxLife));
        if (alpha > maxAlpha) maxAlpha = alpha;
        // Relative angle from camera forward (cam.angle) -> screen top is -PI/2
        const rel = di.angle - cam.angle - Math.PI / 2;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rel);
        ctx.globalAlpha = alpha * 0.92;
        // Bold red chevron wedge pointing toward attacker
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.moveTo(rad + 26, 0);
        ctx.lineTo(rad - 10, -24);
        ctx.lineTo(rad - 2, 0);
        ctx.lineTo(rad - 10, 24);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#fecaca';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
      // Subtle red edge vignette on hit
      if (maxAlpha > 0.05) {
        const grad = ctx.createRadialGradient(cx, cy, Math.min(W, H) * 0.25, cx, cy, Math.max(W, H) * 0.65);
        grad.addColorStop(0, 'rgba(239,68,68,0)');
        grad.addColorStop(1, `rgba(220,38,38,${(maxAlpha * 0.34).toFixed(3)})`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
      }
    }

    // Items 2 & 3: Crisp 3D Aiming Reticle (Red + "射程外" when out of range) + X Hit Marker
    if (!isSpectator && sim.player.alive && !paused) {
      const maxRange = aimInfo ? aimInfo.maxRange : (typeof sim.getPlayerRange === 'function' ? sim.getPlayerRange() : 640);
      const ax = aimInfo ? aimInfo.x : (sim.player.x + Math.cos(sim.player.turretAngle) * 340);
      const ay = aimInfo ? aimInfo.y : (sim.player.y + Math.sin(sim.player.turretAngle) * 340);
      const az = (sim.player.roofBuilding ? getRoofTopY(sim.player.roofBuilding) : 0) + 14;
      const ap = this.projectToScreen(ax, ay, az);
      if (ap) {
        const outOfRange = !!(aimInfo && aimInfo.outOfRange);
        const distM = aimInfo ? Math.round(aimInfo.dist) : 340;
        ctx.strokeStyle = outOfRange ? '#ef4444' : 'rgba(250, 204, 21, 0.95)';
        ctx.lineWidth = outOfRange ? 2.6 : 2.1;
        ctx.beginPath();
        ctx.arc(ap.sx, ap.sy, 14, 0, Math.PI * 2);
        ctx.moveTo(ap.sx - 22, ap.sy); ctx.lineTo(ap.sx - 8, ap.sy);
        ctx.moveTo(ap.sx + 8, ap.sy); ctx.lineTo(ap.sx + 22, ap.sy);
        ctx.moveTo(ap.sx, ap.sy - 22); ctx.lineTo(ap.sx, ap.sy - 8);
        ctx.moveTo(ap.sx, ap.sy + 8); ctx.lineTo(ap.sx, ap.sy + 22);
        ctx.stroke();

        // Range readout right under reticle
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'center';
        const rText = outOfRange ? `✖ 射程外 (${distM}m / 射程${maxRange}m)` : `${distM}m / 射程${maxRange}m`;
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(0,0,0,0.88)';
        ctx.strokeText(rText, ap.sx, ap.sy + 31);
        ctx.fillStyle = outOfRange ? '#fca5a5' : '#fef08a';
        ctx.fillText(rText, ap.sx, ap.sy + 31);

        // Crisp X Hit Marker on hit/kill!
        if (sim.hitMarkerTimer > 0) {
          const hmAlpha = Math.min(1, sim.hitMarkerTimer / 0.16);
          ctx.save();
          ctx.globalAlpha = hmAlpha;
          ctx.strokeStyle = sim.hitMarkerKill ? '#ef4444' : '#ffffff';
          ctx.lineWidth = sim.hitMarkerKill ? 3.5 : 2.6;
          const s1 = 6;
          const s2 = sim.hitMarkerKill ? 18 : 14;
          ctx.beginPath();
          ctx.moveTo(ap.sx - s2, ap.sy - s2); ctx.lineTo(ap.sx - s1, ap.sy - s1);
          ctx.moveTo(ap.sx + s2, ap.sy - s2); ctx.lineTo(ap.sx + s1, ap.sy - s1);
          ctx.moveTo(ap.sx - s2, ap.sy + s2); ctx.lineTo(ap.sx - s1, ap.sy + s1);
          ctx.moveTo(ap.sx + s2, ap.sy + s2); ctx.lineTo(ap.sx + s1, ap.sy + s1);
          ctx.stroke();
          ctx.restore();
        }
      }
    }
  }
}
