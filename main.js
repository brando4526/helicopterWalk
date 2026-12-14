import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
const modelUrl = new URL('./models/Bell206B.glb', import.meta.url).href;

const canvas = document.querySelector('canvas');
const status = document.querySelector('p');
const parts = new Map();
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.03, 100);

function bind(id, object, speed = 0, side = 0) {
  if (!object) throw new Error(`Missing model part: ${id}`);
  const button = document.getElementById(id);
  const part = { object, button, speed, side, rest: object.rotation.clone(), progress: 0, on: false };
  parts.set(object, part);
  button.setAttribute('aria-pressed', 'false');
  button.onclick = () => {
    part.on = !part.on;
    button.setAttribute('aria-pressed', String(part.on));
  };
}

// Batch the 1,700+ meshes within each rigid assembly, preserving its pivot.
function batch(group) {
  const batches = new Map();
  for (const mesh of group.children) {
    if (!mesh.isMesh || mesh.material.transparent) continue;
    mesh.updateMatrix();
    const geometry = mesh.geometry.clone().applyMatrix4(mesh.matrix);
    if (!mesh.material.map) geometry.deleteAttribute('uv');
    if (!batches.has(mesh.material)) batches.set(mesh.material, []);
    batches.get(mesh.material).push(geometry);
  }
  for (const mesh of [...group.children]) {
    if (batches.has(mesh.material)) group.remove(mesh);
  }
  for (const [material, geometries] of batches) {
    const mesh = new THREE.Mesh(mergeGeometries(geometries), material);
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
}

// The GLB names the Regatta paint but exports neither its color nor a map.
function paintBody(aircraft) {
  const panel = document.createElement('canvas');
  panel.width = 4096;
  panel.height = 1024;
  const ctx = panel.getContext('2d');
  ctx.setTransform(panel.width / 9, 0, 0, -panel.height / 2, 0, panel.height);
  ctx.fillStyle = '#f6f4ea';
  ctx.fillRect(0, 0, 9, 2);
  for (const [offset, color] of [[0.12, '#0a3151'], [0.10, '#f6f4ea'], [0.08, '#fc501f'], [0.02, '#f6f4ea'], [0, '#0a3151']]) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(0, 0.66 + offset);
    ctx.bezierCurveTo(3.6, 0.64 + offset, 3.5, 0.80 + offset, 5.25, 1.51 + offset);
    ctx.lineTo(9, 1.65 + offset);
    ctx.lineTo(9, 0);
    ctx.lineTo(0, 0);
    ctx.fill();
  }
  const paint = new THREE.CanvasTexture(panel);
  paint.colorSpace = THREE.SRGBColorSpace;
  aircraft.updateMatrixWorld(true);
  const point = new THREE.Vector3();
  aircraft.traverse(mesh => {
    if (mesh.material?.name !== 'JR Regatta | swept stripes' || mesh.material.map && mesh.material.map !== paint) return;
    mesh.material.map = paint;
    // Project in the closed position so the paint moves with each door.
    const positions = mesh.geometry.attributes.position;
    const uv = new THREE.BufferAttribute(new Float32Array(positions.count * 2), 2);
    for (let i = 0; i < positions.count; i++) {
      point.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld);
      uv.setXY(i, point.x / 9, point.y / 2);
    }
    mesh.geometry.setAttribute('uv', uv);
  });
}

function setupLights(aircraft) {
  const halo = document.createElement('canvas');
  halo.width = halo.height = 128;
  const ctx = halo.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, '#fff');
  gradient.addColorStop(0.15, '#ffffffe0');
  gradient.addColorStop(0.4, '#ffffff55');
  gradient.addColorStop(1, '#ffffff00');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const map = new THREE.CanvasTexture(halo);

  const lights = aircraft.children.filter(mesh => /^Position_(lamp|light)/.test(mesh.name)).map(mesh => {
    const beacon = mesh.name === 'Position_light';
    // The original lens materials are also used by cockpit instruments.
    const lens = mesh.material = mesh.material.clone();
    const color = lens.name === 'JR Starboard' ? 0x00ff65 : 0xff1608;
    lens.emissive.setHex(color);
    lens.color.multiplyScalar(0.25);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      map, color, depthWrite: false, toneMapped: false,
    }));
    const bounds = new THREE.Box3().setFromObject(mesh);
    bounds.getCenter(glow.position);
    if (beacon) glow.position.y = bounds.max.y;
    else glow.position.z = glow.position.z > 0 ? bounds.max.z : bounds.min.z;
    glow.scale.setScalar(beacon ? 0.52 : 0.4);
    aircraft.add(glow);
    return { lens, glow, beacon };
  });

  return time => {
    let changed = false;
    for (const { lens, glow, beacon } of lights) {
      const phase = (time + (beacon ? 0 : 0.5)) % 1;
      const pulse = 1 - THREE.MathUtils.smoothstep(phase, 0.08, 0.26);
      const intensity = (beacon ? 0 : 0.65) + pulse * 6;
      if (lens.emissiveIntensity === intensity) continue;
      lens.emissiveIntensity = intensity;
      glow.material.opacity = beacon ? pulse : 0.16 + 0.84 * pulse;
      changed = true;
    }
    return changed;
  };
}

function rig(model) {
  const aircraft = model.children.find(child => child.name.startsWith('BELL'));
  scene.add(aircraft);
  const main = aircraft.children.find(child => child.name.startsWith('Main_rotor'));
  // Only the mast meshes have the shaft's five-degree tilt baked into the GLB.
  const tilt = Math.atan2(2.90128 - 2.86570, 2.69158 - 2.28422);
  for (const child of [...main.children]) {
    if (child.name.startsWith('Mast_&_swashplate')) aircraft.attach(child);
  }
  main.rotateZ(tilt);
  main.rotateY(0.28);
  bind('main', main, 9);

  // The tail assembly is exported in airframe coordinates without a pivot.
  const tail = new THREE.Group();
  tail.position.set(8.64, 1.45, 0.287);
  aircraft.add(tail);
  for (const child of [...aircraft.children]) {
    if (/^(Tail_(blade|grip|pitch_link)|Pitch_change_hub)/.test(child.name)) tail.attach(child);
  }
  if (!tail.children.length) throw new Error('Missing tail rotor geometry');
  bind('tail', tail, -22);

  for (const side of ['L', 'R']) {
    for (const section of ['Flight', 'Cabin']) {
      const door = aircraft.children.find(child =>
        child.name.startsWith(`OPEN__${side}`) && child.name.includes(section));
      bind(section.toLowerCase() + side, door, 0, side === 'L' ? -1 : 1);
    }
  }
  aircraft.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.castShadow = mesh.receiveShadow = true;
    if (mesh.material.name.includes('Glazing')) {
      mesh.material.transparent = true;
      mesh.material.opacity = 0.43;
      mesh.material.depthWrite = false;
      mesh.castShadow = false;
    }
  });
  paintBody(aircraft);
  const updateLights = setupLights(aircraft);
  for (const group of [aircraft, ...parts.keys()]) batch(group);
  return { aircraft, updateLights };
}

function studio(renderer) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  scene.environment = pmrem.fromScene(room, 0.04).texture;
  scene.environmentIntensity = 0.74;
  room.dispose();
  pmrem.dispose();

  const key = new THREE.DirectionalLight(0xffebd2, 3.1);
  key.position.set(-2, 10, 5);
  key.target.position.x = 3;
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 26 });
  key.shadow.normalBias = 0.008;
  const rim = new THREE.DirectionalLight(0xd6e7ff, 4);
  rim.position.set(5, 3, -6);
  scene.add(key, key.target, rim);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(90, 90),
    new THREE.ShadowMaterial({ opacity: 0.22, color: 0x273341 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const texture = document.createElement('canvas');
  texture.width = texture.height = 256;
  const ctx = texture.getContext('2d');
  const gradient = ctx.createRadialGradient(128, 128, 0, 128, 128, 128);
  gradient.addColorStop(0, '#0009');
  gradient.addColorStop(1, '#0000');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);
  const contact = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(texture), transparent: true, depthWrite: false });
  for (const z of [0, -0.922, 0.922]) {
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(z ? 3.4 : 6.5, z ? 0.25 : 3.6), contact);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(2.5, 0.001, z);
    scene.add(shadow);
  }
}

function picking(aircraft) {
  const ray = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  function hit(event) {
    pointer.set(event.clientX / canvas.clientWidth * 2 - 1, 1 - event.clientY / canvas.clientHeight * 2);
    ray.setFromCamera(pointer, camera);
    let object = ray.intersectObject(aircraft)[0]?.object;
    while (object && !parts.has(object)) object = object.parent;
    return parts.get(object);
  }
  let down;
  canvas.addEventListener('pointerdown', e => { down = e.isPrimary ? e : null; });
  canvas.addEventListener('pointermove', e => {
    if (!e.buttons) canvas.style.cursor = hit(e) ? 'pointer' : '';
  });
  canvas.addEventListener('pointerup', e => {
    if (down && e.button === 0 && Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 5) {
      hit(e)?.button.click();
    }
    down = null;
  });
}

async function start() {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.maxPolarAngle = Math.PI / 2 - 0.01;
  controls.minDistance = 1;
  controls.maxDistance = 75;
  let dirty = true;
  const fitDistance = () => Math.max(11.8, 19.5 / camera.aspect);
  function reset() {
    controls.target.set(3.65, 1.25, 0);
    camera.position.set(-0.53, 0.23, 1).setLength(fitDistance()).add(controls.target);
    controls.update();
  }
  function resize() {
    const { clientWidth: w, clientHeight: h } = canvas;
    const previous = fitDistance();
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.setViewOffset(w, h, 0, Math.min(42, h * 0.05), w, h);
    camera.position.sub(controls.target).multiplyScalar(fitDistance() / previous).add(controls.target);
    dirty = true;
  }
  resize();
  reset();
  window.addEventListener('resize', resize);
  document.querySelector('#reset').onclick = reset;
  const full = document.querySelector('#full');
  if (!document.fullscreenEnabled) full.remove();
  full.onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();

  const gltf = await new GLTFLoader().loadAsync(modelUrl);
  const { aircraft, updateLights } = rig(gltf.scene);
  picking(aircraft);
  studio(renderer);
  document.querySelector('fieldset').disabled = false;
  status.hidden = true;
  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.08);
    let moving = updateLights(clock.elapsedTime);
    for (const part of parts.values()) {
      if (part.progress === Number(part.on) && !(part.speed && part.on)) continue;
      moving = true;
      part.progress = THREE.MathUtils.clamp(part.progress + (part.on ? dt : -dt) * 1.35, 0, 1);
      const eased = THREE.MathUtils.smoothstep(part.progress, 0, 1);
      if (part.speed) {
        if (part.button.id === 'main') part.object.rotateY(part.speed * eased * dt);
        else part.object.rotateZ(part.speed * eased * dt);
      } else {
        part.object.rotation.copy(part.rest);
        part.object.rotateY(part.side * eased * 1.23);
      }
    }
    if (controls.update() || moving || dirty) {
      renderer.render(scene, camera);
      dirty = false;
    }
  });
  controls.addEventListener('change', () => { dirty = true; });
}

start().catch(error => {
  status.hidden = false;
  status.textContent = `Unable to display helicopter: ${error.message}`;
  console.error(error);
});
