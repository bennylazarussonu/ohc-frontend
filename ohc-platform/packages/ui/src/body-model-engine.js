import * as THREE from './vendor/three.module.js';
import { OrbitControls } from './vendor/orbit-controls.js';
import { locateBodySurface } from './body-surface-anatomy.js';

// Ray normals may be flipped toward the viewer on double-sided geometry.
// Anatomical labels and saved-point symbols use the model's outward skin normal.
export function bodyNormalForHit(hit, { positions, normals, indices }) {
  const ids = [indices[hit.faceIndex * 3], indices[hit.faceIndex * 3 + 1], indices[hit.faceIndex * 3 + 2]];
  const vertices = ids.map(id => new THREE.Vector3().fromArray(positions, id * 3));
  const bary = THREE.Triangle.getBarycoord(hit.point, ...vertices, new THREE.Vector3());
  const normal = new THREE.Vector3();
  ids.forEach((id, i) => normal.addScaledVector(new THREE.Vector3().fromArray(normals, id * 3), bary.getComponent(i)));
  return normal.normalize();
}

const assets = [new URL('./assets/body-female.bin.gz', import.meta.url), new URL('./assets/body-male-morph.bin.gz', import.meta.url)];
let modelData;
async function loadModel() {
  if (!modelData) modelData = Promise.all(assets.map(async url => {
    const response = await fetch(url); if (!response.ok) throw new Error('The body model could not be loaded.');
    const data = await response.arrayBuffer();
    // Some hosts send Content-Encoding: gzip, which fetch already decodes.
    const bytes = new Uint8Array(data);
    return bytes[0] === 0x1f && bytes[1] === 0x8b
      ? new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
      : data;
  })).catch(error => { modelData = null; throw error; });
  return modelData;
}


let preparedModel;
export function preloadBodyModel() {
  if (!preparedModel) preparedModel = loadModel().then(([buffer, morphBuffer]) => {
  const header = new DataView(buffer), count = header.getUint32(0, true), triangleCount = header.getUint32(4, true);
  const deltas = new Int16Array(buffer, 8, count * 3), female = new Float32Array(count * 3), accumulator = new Int16Array(3);
  for (let i = 0; i < count; i++) for (let axis = 0; axis < 3; axis++) {
    accumulator[axis] += deltas[i * 3 + axis]; female[i * 3 + axis] = accumulator[axis] / 16000;
  }
  const deltaIndices = new Uint16Array(buffer, 8 + count * 6, triangleCount * 3), indices = new Uint16Array(deltaIndices.length);
  let previous = 0;
  for (let i = 0; i < indices.length; i++) { previous = (previous + deltaIndices[i]) & 65535; indices[i] = previous; }
  const morph = new Int16Array(morphBuffer), male = new Float32Array(female.length); accumulator.fill(0);
  for (let i = 0; i < count; i++) for (let axis = 0; axis < 3; axis++) {
    accumulator[axis] += morph[i * 3 + axis]; male[i * 3 + axis] = accumulator[axis] / 3000;
  }

    const positions = female.slice();
    for (let i = 0; i < positions.length; i++) positions[i] = female[i] + male[i];
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position',new THREE.BufferAttribute(positions,3));geometry.setIndex(new THREE.BufferAttribute(indices,1));
    geometry.computeVertexNormals();geometry.computeBoundingSphere();
    const normals=geometry.attributes.normal.array, sphere=geometry.boundingSphere.clone();
    const clothing=clothingData(positions,indices,normals);geometry.dispose();
    return {positions,indices,normals,sphere,clothing};
  }).catch(error => { preparedModel=null;throw error; });
  return preparedModel;
}
function clothingData(positions, indices, bodyNormals) {
    const layers = [];
    const clip = (vertices, boundary, above) => {
      const out = [];
      for (let i = 0; i < vertices.length; i++) {
        const a = vertices[i], b = vertices[(i + 1) % vertices.length];
        const ina = above ? a.p.y >= boundary : a.p.y <= boundary, inb = above ? b.p.y >= boundary : b.p.y <= boundary;
        if (ina) out.push(a);
        if (ina !== inb) { const t = (boundary - a.p.y) / (b.p.y - a.p.y); out.push({ p: a.p.clone().lerp(b.p, t), n: a.n.clone().lerp(b.n, t).normalize() }); }
      }
      return out;
    };
    const layer = (bottom, top, colour, inflation) => {
      const coords = [], normals = [];
      for (let i = 0; i < indices.length; i += 3) {
        const ids = [indices[i], indices[i + 1], indices[i + 2]], ys = ids.map(id => positions[id * 3 + 1]);
        if (Math.max(...ys) < bottom || Math.min(...ys) > top) continue;
        if (ids.every(id => Math.abs(positions[id * 3]) > .34)) continue;
        let vertices = ids.map(id => ({ p: new THREE.Vector3().fromArray(positions, id * 3), n: new THREE.Vector3().fromArray(bodyNormals, id * 3) }));
        vertices = clip(clip(vertices, bottom, true), top, false);
        for (let j = 1; j < vertices.length - 1; j++) for (const v of [vertices[0], vertices[j], vertices[j + 1]]) {
          const p = v.p.clone().addScaledVector(v.n, inflation); coords.push(p.x, p.y, p.z); normals.push(v.n.x, v.n.y, v.n.z);
        }
      }
      layers.push({ positions: new Float32Array(coords), normals: new Float32Array(normals), colour });
    };
    layer(.765, 1.025, 0x302d66, .009); layer(1.002, 1.025, 0x494677, .012); layer(.765, .776, 0x494677, .012);
    return layers;
  }

export async function createBodyModel(stage, { onPick, onFocus, onBlocked, signal }) {
  const data = await preloadBodyModel();
  if (signal?.aborted) throw new DOMException('Cancelled','AbortError');
  const {positions,indices,normals}=data, scene=new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, .01, 30);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05; renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const canvas = renderer.domElement; canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', '3D identification body map. Drag to rotate, pinch to zoom, or tap to choose a location. The location selector offers the same task without the map.');
  stage.append(canvas);
  const controls = new OrbitControls(camera, canvas); controls.target.set(0, .9, 0); controls.enablePan = false;
  controls.rotateSpeed = .65; controls.minDistance = .08; controls.maxDistance = 5; controls.minPolarAngle = .15; controls.maxPolarAngle = Math.PI - .15;
  scene.add(new THREE.HemisphereLight(0xfff5e5, 0x7c6d93, 2.1));
  const key = new THREE.DirectionalLight(0xfff2dd, 3.6); key.position.set(-2.4, 4, 3.5); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); Object.assign(key.shadow.camera, { left: -1.4, right: 1.4, top: 2.2, bottom: -.5 });
  key.shadow.bias = -.0002; key.shadow.normalBias = .008; scene.add(key);
  for (const [colour, intensity, pos] of [[0xe1e5ff, 2.1, [3, 2, -2.5]], [0xfff1df, 1.6, [-2, 1, -3]]]) {
    const light = new THREE.DirectionalLight(colour, intensity); light.position.set(...pos); scene.add(light);
  }
  const geometry = new THREE.BufferGeometry(); geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));geometry.setAttribute('normal',new THREE.BufferAttribute(normals,3));geometry.boundingSphere=data.sphere.clone();
  const body = new THREE.Mesh(geometry, new THREE.MeshPhysicalMaterial({ color: 0xcabbb0, roughness: .58, clearcoat: .12, clearcoatRoughness: .65, side: THREE.DoubleSide }));
  body.castShadow = true; body.receiveShadow = true; scene.add(body);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(.8, 64), new THREE.ShadowMaterial({ opacity: .16 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -.003; floor.receiveShadow = true; scene.add(floor);
  const platform = new THREE.Mesh(new THREE.CylinderGeometry(.61, .61, .014, 64), new THREE.MeshStandardMaterial({ color: 0xe6dccd, roughness: 1 }));
  platform.position.y = -.019; platform.receiveShadow = true; scene.add(platform);
  const markers = new THREE.Group(); scene.add(markers);
  const pending = new THREE.Mesh(new THREE.SphereGeometry(.013, 16, 12), new THREE.MeshStandardMaterial({ color: 0xff6b5b, roughness: .5 }));
  pending.visible = false; scene.add(pending);
  let disposed = false, frame = 0, aspect = 0, annotations = [], focused = null, areaFocused = false, clothes = null;
  const disposeObject = object => { object.geometry?.dispose(); object.material?.map?.dispose(); object.material?.dispose(); };
  function draw() {
    frame = 0; if (disposed || !stage.isConnected || stage.closest('[hidden]')) return;
    const r = stage.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return;
    renderer.setSize(r.width, r.height, false); camera.aspect = r.width / r.height;
    if (Math.abs(aspect - camera.aspect) > .01 && controls.target.distanceTo(new THREE.Vector3(0, .9, 0)) < .02) {
      const distance = Math.max(3.35, 1.25 / (2 * Math.tan(THREE.MathUtils.degToRad(17.5)) * camera.aspect));
      camera.position.sub(controls.target).normalize().multiplyScalar(distance).add(controls.target); aspect = camera.aspect;
    }
    camera.updateProjectionMatrix(); controls.update();
    // Keep point symbols legible without covering small landmarks at close range.
    const sizePoint = marker => {
      const anchor = marker.userData.surfaceAnchor;
      const scale = Math.min(1, camera.position.distanceTo(anchor?.p || marker.position) / 2);
      if (anchor) marker.position.copy(anchor.p).addScaledVector(anchor.n, anchor.offset * scale);
      marker.scale.setScalar(marker.isSprite ? .044 * scale : scale);
    };
    sizePoint(pending);markers.children.forEach(sizePoint);
    renderer.render(scene, camera);
  }
  function render() { if (!frame && !disposed) frame = requestAnimationFrame(draw); }
  function view(name) {
    const r = stage.getBoundingClientRect(), ratio = r.width > 0 ? r.width / r.height : 1;
    const d = Math.max(3.35, 1.25 / (2 * Math.tan(THREE.MathUtils.degToRad(17.5)) * ratio));
    const pos = { front: [0, 1.03, d], back: [0, 1.03, -d], left: [d, 1.03, 0], right: [-d, 1.03, 0] }[name];
    if (!pos) return; areaFocused = false; pending.visible = false; controls.target.set(0, .9, 0); camera.position.set(...pos); controls.update(); render();
  }
  function resolve(mark) {
    if (!mark?.triangle || !mark?.barycentric) return null;
    const p = new THREE.Vector3(), n = new THREE.Vector3();
    mark.triangle.forEach((id, i) => { p.addScaledVector(new THREE.Vector3().fromArray(positions, id * 3), mark.barycentric[i]); n.addScaledVector(new THREE.Vector3().fromBufferAttribute(geometry.attributes.normal, id), mark.barycentric[i]); });
    return { p, n: n.normalize() };
  }
  function setMarks(marks) {
    annotations = marks;
    while (markers.children.length) { const object = markers.children[0]; markers.remove(object); disposeObject(object); }
    marks.forEach((mark, i) => {
      const anchor = resolve(mark); if (!anchor) return;
      const sphere = new THREE.Mesh(new THREE.SphereGeometry(.013, 16, 12), new THREE.MeshStandardMaterial({ color: 0xff6b5b, roughness: .45 }));
      sphere.userData.surfaceAnchor = { ...anchor, offset: .009 };sphere.position.copy(anchor.p).addScaledVector(anchor.n, .009); markers.add(sphere);
      const label = document.createElement('canvas'); label.width = label.height = 64; const c = label.getContext('2d');
      c.fillStyle = '#0a1f44'; c.beginPath(); c.arc(32, 32, 28, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#fffaf3'; c.font = '500 36px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(String(mark.text_index + 1 || i + 1), 32, 34);
      const texture = new THREE.CanvasTexture(label); texture.colorSpace = THREE.SRGBColorSpace;
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: true })); sprite.userData.surfaceAnchor = { ...anchor, offset: .033 };sprite.position.copy(anchor.p).addScaledVector(anchor.n, .033); sprite.scale.set(.044, .044, .044); markers.add(sprite);
    });
    pending.visible = false; render();
  }
  function setMaleModel() {
    const group=new THREE.Group();
    for (const layer of data.clothing) {
      const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.BufferAttribute(layer.positions,3));g.setAttribute('normal',new THREE.BufferAttribute(layer.normals,3));
      const mesh=new THREE.Mesh(g,new THREE.MeshStandardMaterial({color:layer.colour,roughness:.92,side:THREE.DoubleSide}));mesh.castShadow=true;mesh.receiveShadow=true;group.add(mesh);
    }
    clothes=group;scene.add(group);setMarks(annotations);view('front');
  }
  function region(point, normal) {
    const side = point.x >= 0 ? 'left' : 'right', x = Math.abs(point.x); let part;
    if (point.y > 1.55) part = 'head';
    else if (x > .43 && point.y > 1.02 && point.y < 1.22) part = side + '-hand';
    else if (x > .32 && point.y >= 1.14) part = side + '-forearm';
    else if (x > .19 && point.y > 1.28) part = side + '-upper-arm';
    else if (point.y < .16) part = side + '-foot';
    else if (point.y < .53) part = side + '-shin';
    else if (point.y < .97) part = side + '-thigh';
    else if (point.y > 1.2) part = 'chest'; else part = 'abdomen';
    const front = Math.abs(normal.z) > .12 ? normal.z >= 0 : camera.position.z >= 0;
    return (front ? 'front' : 'back') + '-' + part;
  }
  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2(), pointers = new Set(); let down, multi = false;
  function pointerDown(event) { pointers.add(event.pointerId); if (pointers.size > 1) multi = true; down = { x: event.clientX, y: event.clientY, id: event.pointerId }; }
  function pointerUp(event) {
    const pick = pointers.size === 1 && !multi && down?.id === event.pointerId && Math.hypot(event.clientX - down.x, event.clientY - down.y) < 6;
    pointers.delete(event.pointerId); if (!pointers.size) { down = null; multi = false; }
    if (!pick) return;
    const r = canvas.getBoundingClientRect(); pointer.set((event.clientX - r.left) / r.width * 2 - 1, -(event.clientY - r.top) / r.height * 2 + 1);
    camera.updateMatrixWorld();ray.setFromCamera(pointer, camera); const hit = ray.intersectObjects([body, clothes], true)[0]; if (!hit) return;
    if (hit.object !== body) { onBlocked?.('That area is covered. Choose a visible body location.'); return; }
    const normal = bodyNormalForHit({ ...hit, point: body.worldToLocal(hit.point.clone()) }, data);normal.transformDirection(body.matrixWorld);
    const viewNormal = (hit.normal?.clone() || hit.face.normal.clone()).transformDirection(body.matrixWorld);
    const anatomy = locateBodySurface(hit.point, normal);
    const location = anatomy?.region || region(hit.point, normal);
    if (!areaFocused) {
      areaFocused = true; controls.target.copy(hit.point); camera.position.copy(hit.point).addScaledVector(viewNormal, anatomy?.focusDistance || (/head$/.test(location) ? .42 : /hand$|foot$/.test(location) ? .48 : .7)); controls.update();
      onFocus?.({ region: location, anatomy }); render(); return;
    }
    const triangle = [indices[hit.faceIndex * 3], indices[hit.faceIndex * 3 + 1], indices[hit.faceIndex * 3 + 2]];
    const vectors = triangle.map(id => new THREE.Vector3().fromArray(positions, id * 3));
    const bary = THREE.Triangle.getBarycoord(hit.point, ...vectors, new THREE.Vector3());
    focused = { triangle, barycentric: bary.toArray().map(x => Math.min(1, Math.max(0, x))) };
    pending.userData.surfaceAnchor = { p: hit.point.clone(), n: normal.clone(), offset: .009 };pending.position.copy(hit.point).addScaledVector(normal, .009); pending.visible = true;
    onPick({ ...focused, body_type: 'male', model: 'makehuman-hm08-v1', region: location, anatomy }); render();
  }
  function pointerCancel(event) { pointers.delete(event.pointerId); down = null; multi = false; }
  canvas.addEventListener('pointerdown', pointerDown); canvas.addEventListener('pointerup', pointerUp); canvas.addEventListener('pointercancel', pointerCancel);
  controls.addEventListener('change', render); const resize = new ResizeObserver(render); resize.observe(stage);
  setMaleModel();
  return {
    view, setMarks,
    clearSelection() { pending.visible = false; render(); },
    zoom(factor) { const offset = camera.position.clone().sub(controls.target); const d = Math.max(controls.minDistance, Math.min(5, offset.length() * factor)); camera.position.copy(controls.target).add(offset.normalize().multiplyScalar(d)); controls.update(); render(); },
    focus(mark = focused) { const anchor = resolve(mark); if (!anchor) return; controls.target.copy(anchor.p); camera.position.copy(anchor.p).addScaledVector(anchor.n, locateBodySurface(anchor.p, anchor.n)?.focusDistance || (/head$/.test(mark?.region || '') ? .42 : .7)); controls.update(); render(); },
    dispose() { disposed = true; cancelAnimationFrame(frame); resize.disconnect(); controls.dispose(); canvas.removeEventListener('pointerdown', pointerDown); canvas.removeEventListener('pointerup', pointerUp); canvas.removeEventListener('pointercancel', pointerCancel); scene.traverse(disposeObject); renderer.dispose(); renderer.forceContextLoss(); canvas.remove(); },
  };
}
