import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import RAPIER from '@dimforge/rapier3d-compat';
import { scale, dishYaw, ingredients, paperDish, trayToWorld } from './buffet-layout.js';
import { createBuffet, step } from './simulation.js';
import { createSauceView } from './sauce-view.js';

const view = document.querySelector('#view');
const labels = document.querySelector('#tray-labels');
const status = document.querySelector('#status');
const balance = document.querySelector('#balance');
const weight = document.querySelector('#weight');
const weigh = document.querySelector('#weigh');
const overview = document.querySelector('#overview');
const rotateLeft = document.querySelector('#rotate-left');
const rotateRight = document.querySelector('#rotate-right');
const riceDialog = document.querySelector('#rice-dialog');
const riceOverlay = document.querySelector('#rice-overlay');
function closeRiceMenu() {
  riceOverlay.hidden = riceDialog.hidden = true;
  document.querySelector('#get-rice').focus();
}
const noRice = { name: '不加飯', price: 0 };
const riceOptions = [
  { name: '小碗白飯', model: 'Side_Rice', price: 15 },
  { name: '大碗白飯', model: 'Side_Rice_L', price: 20 },
  { name: '小碗紫米飯', model: 'Side_RiceBlack', price: 20 },
  { name: '大碗紫米飯', model: 'Side_RiceBlack_L', price: 25 },

];
const pricePer100Grams = 25;
const pricePerMain = 60;
const pricePerSecondMain = 20;
const actions = Object.fromEntries(['scoop', 'pour'].map((id) => [id, document.getElementById(id)]));

async function start() {
  const loader = new GLTFLoader();
  const files = { plate: 'Tableware/Plate', dish: 'Tableware/Dish', spoon: 'Tableware/Spoon', egg: 'Egg/Food_SteamedEgg',
    tray: 'Tableware/Tray',
    soupWithBowl: 'Tableware/Side_SoupLiquid',
    sauceYellow: 'Liquid/Stew_LiquidYellow', sauceBrown: 'Liquid/Stew_LiquidBrown', sauceRed: 'Liquid/Stew_LiquidRed',
    sauceWhite: 'Liquid/Stew_LiquidWhite', napaCore: 'Veg/Stew_LiquidNapaCabbage', sauceLuffa: 'Veg/Stew_LiquidLuffa',
    napa01: 'Veg/Stew_NapaCabbage01', napa02: 'Veg/Stew_NapaCabbage02', napa03: 'Veg/Stew_NapaCabbage03' };
  for (const [key, ingredient] of Object.entries(ingredients)) files[key] = ingredient.file;
  for (const { model } of riceOptions) {
    if (model) files[model] = 'Tableware/' + model;
  }
  const [entries, layouts] = await Promise.all([
    Promise.all(Object.entries(files).map(async ([key, file]) => [key, (await loader.loadAsync('./Models/' + file + '.glb')).scene])),
    import('./pile-layouts.js').then(module => module.default).catch(error => {
      console.warn('預存排列載入失敗，改用即時堆疊。', error);
      return {};
    }),
    RAPIER.init(),
  ]);
  const assets = Object.fromEntries(entries);
  const game = createBuffet(assets, layouts);
  game.nextMenu();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#d8d9c7');
  const buffetView = new THREE.Group();
  const paperView = new THREE.Group();
  scene.add(buffetView, paperView);
  const trayGroups = new Map(game.trays.map((tray) => [tray, new THREE.Group()]));
  buffetView.add(...trayGroups.values());
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false;
  view.prepend(renderer.domElement);

  const camera = new THREE.OrthographicCamera(-10, 10, 5, -5, 0.1, 75);
  camera.position.set(0, 23, 13.88);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const pourCamera = camera.clone();
  const trayCamera = camera.clone();
  let focusedTray = null;
  let settled = false;
  let reviewing = false;
  const selectedDishes = document.querySelector('#selected-dishes');
  const extras = document.querySelector('#extras');
  const getRice = document.querySelector('#get-rice');
  const getSoup = document.querySelector('#get-soup');
  let chosenRice = noRice;
  let wantsSoup = false;
  const resume = document.querySelector('#resume');
  const results = document.querySelector('#results');
  const titleScreen = document.querySelector('#title-screen');
  const controls = document.querySelector('.controls');
  const guidePage = document.querySelector('#guide-page');
  document.querySelector('#open-guide').addEventListener('click', () => {
    titleScreen.hidden = true;
    guidePage.hidden = false;
    document.querySelector('#close-guide').focus();
  });
  document.querySelector('#close-guide').addEventListener('click', () => {
    guidePage.hidden = true;
    titleScreen.hidden = false;
    document.querySelector('#open-guide').focus();
  });
  let atTitle = true;
  controls.hidden = true;
  document.querySelector('#leave-game').addEventListener('click', () => {
    nextRound.click();
    atTitle = true;
    controls.hidden = true;
    titleScreen.hidden = false;
    view.classList.add('title-mode');
    document.querySelector('#start-game').focus();
  });
  document.querySelector('#start-game').addEventListener('click', () => {
    if (matchMedia('(pointer: coarse)').matches && !document.fullscreenElement && view.requestFullscreen) {
      view.requestFullscreen().then(() => {
        if (screen.orientation?.lock) return screen.orientation.lock('landscape');
      }).catch(() => {});
    }
    atTitle = false;
    controls.hidden = false;
    titleScreen.hidden = true;
    view.classList.remove('title-mode');
  });
  const nextRound = document.querySelector('#next-round');
  const showPaper = () => settled || reviewing || game.phase === 'pour';
  function activeCamera() {
    return showPaper() ? pourCamera : focusedTray ? trayCamera : camera;
  }

  scene.add(new THREE.HemisphereLight('#fff9e9', '#9aa485', 2.1));
  const key = new THREE.DirectionalLight('#fff5dc', 2.4);
  key.position.set(-6, 13, 6);
  key.castShadow = true;
  Object.assign(key.shadow.camera, { left: -11, right: 11, top: 8, bottom: -8, near: 0.1, far: 37 });
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.normalBias = 0.023;
  scene.add(key);

  function addModel(model, x = 0, z = 0, yaw = 0) {
    const holder = new THREE.Group();
    holder.position.set(x, 0, z);
    holder.rotation.y = yaw;
    holder.scale.setScalar(scale);
    model.traverse((mesh) => {
      if (mesh.isMesh) {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
    });
    holder.add(model);
    scene.add(holder);
    return holder;
  }

  const table = new THREE.Mesh(new THREE.PlaneGeometry(40, 36), new THREE.MeshStandardMaterial({ color: '#c9b78e', roughness: 0.92 }));
  table.rotation.x = -Math.PI / 2;
  table.position.y = -0.022;
  table.receiveShadow = true;
  scene.add(table);

  const counterMaterial = new THREE.MeshStandardMaterial({ color: '#987e59', roughness: 0.90 });
  const counter = new THREE.Mesh(new THREE.PlaneGeometry(17.51, 9.02), counterMaterial);
  counter.rotation.x = -Math.PI / 2;
  counter.position.set(1.745, -0.015, -0.96);
  counter.receiveShadow = true;
  buffetView.add(counter);

  // Anchor the tray floor to the paper dish's physics plane.
  const meal = new THREE.Group();
  const dishOffset = 0.84;
  meal.position.set(paperDish.x + dishOffset, 0, paperDish.z);
  paperView.add(meal);
  const trayBase = addModel(assets.tray, 0, 0, dishYaw);
  trayBase.position.y = -new THREE.Box3().setFromObject(trayBase).min.y;
  const rice = new THREE.Group();
  for (const { model } of riceOptions) {
    if (!model) continue;
    const bowl = addModel(assets[model], 1.07, -0.69);
    bowl.name = model;
    bowl.position.y = -new THREE.Box3().setFromObject(bowl).min.y;
    bowl.visible = false;
    rice.add(bowl);
  }
  const soup = new THREE.Group();
  soup.visible = false;
  const broth = new THREE.Mesh(new THREE.CircleGeometry(0.42, 12),
    new THREE.MeshStandardMaterial({ color: '#d4ae56', transparent: true, opacity: 0.6, depthWrite: false }));
  broth.rotation.x = -Math.PI / 2;
  broth.position.y = 0.187;
  soup.add(addModel(assets.soupWithBowl), broth);
  soup.position.set(1.07, -new THREE.Box3().setFromObject(soup).min.y, 0.69);
  meal.add(trayBase, addModel(assets.dish, -dishOffset, 0, dishYaw), rice, soup);
  const steamCanvas = document.createElement('canvas');
  steamCanvas.width = steamCanvas.height = 128;
  const mist = steamCanvas.getContext('2d');
  const gradient = mist.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'white');
  gradient.addColorStop(0.45, 'rgba(255,255,255,0.45)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  mist.fillStyle = gradient;
  mist.fillRect(0, 0, 128, 128);
  const steamTexture = new THREE.CanvasTexture(steamCanvas);
  const steam = Array.from({ length: 9 }, () => {
    const puff = new THREE.Sprite(new THREE.SpriteMaterial({
      map: steamTexture, transparent: true, depthWrite: false,
    }));
    puff.renderOrder = 1;
    soup.add(puff);
    return puff;
  });

  function updateSteam(seconds) {
    steam.forEach((puff, index) => {
      const lane = index % 3 - 1;
      const age = (seconds / (2.8 + lane * 0.25) + index / steam.length) % 1;
      const curl = Math.sin(seconds * 1.8 + age * 5 + lane * 2);
      puff.position.set(lane * 0.2 + curl * (0.03 + age * 0.08),
        broth.position.y + 0.06 + age * 1.12, -0.04 - age * 0.18 + lane * 0.05);
      puff.scale.set(0.12 + age * 0.28, 0.33 + age * 0.35, 1);
      puff.material.rotation = curl * 0.24;
      puff.material.opacity = 0.34 * Math.sin(Math.PI * age);
    });
  }
  const spoon = addModel(assets.spoon);
  // The spoon moves between shadow-map updates and can cross its own old shadow.
  const spoonMeshes = [];
  spoon.traverse((object) => {
    if (!object.isMesh) return;
    object.receiveShadow = false;
    object.material = object.material.clone();
    object.material.transparent = true;
    spoonMeshes.push(object);
  });
  const renderSauce = createSauceView(game,
    { yellow: assets.sauceYellow, brown: assets.sauceBrown, red: assets.sauceRed, white: assets.sauceWhite, luffa: assets.sauceLuffa, napa: assets.napaCore },
    scene, spoon, trayGroups, paperView);
  const eggMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 });

  function makeNapaClump(variant, onTray = false) {
    const group = new THREE.Group();
    const leaves = assets[variant].clone();
    const center = new THREE.Box3().setFromObject(leaves).getCenter(new THREE.Vector3());
    const spread = onTray ? 1.30 : 1;
    leaves.scale.set(scale * 0.58 * spread, scale * 0.58, scale * 0.58 * spread);
    leaves.position.copy(center).multiply(leaves.scale).negate();
    group.add(leaves);
    if (onTray) {
      for (const [x, z, yaw] of [[0.25, 0.25, 0.84], [-0.24, -0.23, -0.60]]) {
        const lowerLeaves = assets[variant].clone();
        lowerLeaves.scale.set(scale * 0.59, scale * 0.47, scale * 0.59);
        lowerLeaves.rotation.y = yaw;
        lowerLeaves.position.copy(center).multiply(lowerLeaves.scale).negate().applyEuler(lowerLeaves.rotation);
        lowerLeaves.position.add(new THREE.Vector3(x, -0.045, z));
        group.add(lowerLeaves);
      }
    }
    group.traverse((mesh) => {
      if (mesh.isMesh) { mesh.castShadow = true; mesh.receiveShadow = true; }
    });
    scene.add(group);
    return group;
  }

  const trayViews = game.trays.map((tray, index) => {
    const plate = addModel(assets.plate.clone(), tray.x, tray.z, dishYaw);
    const trayGroup = trayGroups.get(tray);
    trayGroup.add(plate);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tray-label';
    button.setAttribute('aria-label', tray.name);
    button.addEventListener('click', () => selectTray(index));
    labels.append(button);

    if (!tray.egg) return { plate, button };
    const whole = addModel(assets[tray.cutModel ?? 'egg'].clone(), tray.x, tray.z, dishYaw);
    const cut = new THREE.Mesh(new THREE.BufferGeometry(), eggMaterial);
    cut.position.set(tray.x, 0, tray.z);
    cut.rotation.y = dishYaw;
    cut.castShadow = true;
    cut.receiveShadow = true;
    trayGroup.add(whole, cut);
    const clumps = tray.napaClumps?.map((clump) => ({ clump, group: makeNapaClump(clump.variant, true) }));
    for (const { group } of clumps ?? []) trayGroup.add(group);
    return { plate, button, whole, cut, clumps, revision: 0 };
  });

  const pieceMeshes = new Map();

  function renderEggs() {
    for (const [i, entry] of trayViews.entries()) {
      if (!entry.whole) continue;
      const tray = game.trays[i];
      const egg = tray.egg;
      if (entry.revision !== egg.revision) {
        entry.revision = egg.revision;
        entry.cut.geometry.dispose();
        entry.cut.geometry = entry.revision ? egg.remainingGeometry() : new THREE.BufferGeometry();
      }
      entry.whole.visible = !tray.offstage && entry.revision === 0;
      entry.cut.visible = !tray.offstage && entry.revision > 0;
      for (const { clump, group } of entry.clumps ?? []) {
        const { x, z } = trayToWorld(tray, clump.x, clump.z);
        group.position.set(x, egg.top + clump.rise, z);
        group.rotation.y = dishYaw + clump.yaw;
        group.visible = !tray.offstage && !clump.removed;
      }
    }
    for (const [piece, mesh] of pieceMeshes) {
      if (!game.cutPieces.includes(piece)) {
        scene.remove(mesh);
        pieceMeshes.delete(piece);
      }
    }
    for (const piece of game.cutPieces) {
      let mesh = pieceMeshes.get(piece);
      if (!mesh) {
        mesh = piece.napaClump ? makeNapaClump(piece.napaClump.variant) : new THREE.Mesh(piece.geometry, eggMaterial);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        scene.add(mesh);
        pieceMeshes.set(piece, mesh);
      }
      mesh.position.copy(piece.body ? piece.body.translation() : piece.position);
      mesh.quaternion.copy(piece.body ? piece.body.rotation() : piece.rotation);
      mesh.visible = !piece.body || showPaper();
    }
  }

  const batches = Object.keys(ingredients).map((ingredient) => {
    const portions = game.portions.filter((portion) => portion.ingredient === ingredient);
    let model;
    assets[ingredient].traverse((object) => { if (object.isMesh) model = object; });
    const mesh = new THREE.InstancedMesh(model.geometry, model.material, portions.length);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);
    return { mesh, portions, sleeping: new Uint8Array(portions.length), slots: new Int32Array(portions.length).fill(-1) };
  });
  const instancePose = new THREE.Object3D();
  instancePose.scale.setScalar(scale);

  const dropAim = new THREE.Group();
  const dropMaterial = new THREE.MeshBasicMaterial({ color: '#674527', side: THREE.DoubleSide, depthTest: false });
  const dropRing = new THREE.Mesh(new THREE.RingGeometry(0.17, 0.22, 32), dropMaterial);
  dropRing.rotation.x = -Math.PI / 2;
  const dropArrow = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.15, 12), dropMaterial);
  dropArrow.rotation.z = -Math.PI / 2;
  dropArrow.position.x = 0.28;
  for (const indicator of [dropRing, dropArrow]) {
    indicator.renderOrder = 4;
    dropAim.add(indicator);
  }
  scene.add(dropAim);

  // Share the spoon geometry and pivot, but keep preview materials independent.
  const spoonIcon = assets.spoon.clone();
  spoonIcon.scale.multiplyScalar(scale * 0.72);
  spoonIcon.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.material = mesh.material.clone();
    mesh.castShadow = mesh.receiveShadow = false;
    mesh.renderOrder = 5;
    mesh.onBeforeRender = renderer => renderer.clearDepth();
  });
  dropAim.add(spoonIcon);

  function updateDropAim() {
    const scooping = game.phase === 'scoop';
    spoonIcon.visible = scooping;
    dropRing.visible = dropArrow.visible = !scooping;
    dropAim.scale.setScalar(1);
    dropAim.visible = !reviewing && !game.moving && (!scooping || Boolean(focusedTray && !focusedTray.empty));
    rotateLeft.hidden = rotateRight.hidden = !dropAim.visible;
    if (!dropAim.visible) return;
    const { x, z, height, yaw, manual } = scooping ? game.scoopAim : game.placement;
    dropAim.position.set(x, height + 0.045, z);
    dropAim.rotation.y = yaw;
    dropMaterial.color.set(scooping || manual ? '#167c60' : '#674527');
  }

  let previousMoving;
  let refreshInstances = true;

  const panHints = document.querySelector('#pan-hints');
  const directions = [
    ['.pan-left', 'x', -1], ['.pan-right', 'x', 1],
    ['.pan-up', 'z', -1], ['.pan-down', 'z', 1],
  ];
  for (const [selector, axis, direction] of directions) {
    panHints.querySelector(selector).addEventListener('click', () => moveToNeighbor(axis, direction));
  }

  function adjacentTray(axis, direction) {
    const cross = axis === 'x' ? 'z' : 'x';
    let nearest = Infinity;
    let target = -1;
    game.trays.forEach((tray, index) => {
      if (tray.offstage || Math.abs(tray[cross] - focusedTray[cross]) > 0.01) return;
      const gap = (tray[axis] - focusedTray[axis]) * direction;
      if (gap > 0 && gap < nearest) {
        nearest = gap;
        target = index;
      }
    });
    return target;
  }

  function updateControls() {
    if (settled) return;
    previousMoving = game.moving;
    const tray = game.trays[game.selected];
    const canSelect = !reviewing && game.phase === 'scoop' && !game.moving;
    overview.hidden = !focusedTray || !canSelect;
    overview.disabled = !canSelect;
    if (focusedTray && canSelect) {
      for (const [selector, axis, direction] of directions) {
        panHints.querySelector(selector).disabled = adjacentTray(axis, direction) < 0;
      }
    }
    trayViews.forEach(({ button }, index) => {
      button.disabled = !canSelect;
      button.setAttribute('aria-pressed', String(index === game.selected));
    });
    for (const [id, button] of Object.entries(actions)) {
      const active = !reviewing && id === game.phase && !game.moving && !tray.empty && Boolean(focusedTray);
      button.hidden = !active;
      button.disabled = !active;
      button.classList.toggle('action', active);
    }
    updateDropAim();
    resume.hidden = weigh.hidden = weigh.disabled = !reviewing;
    extras.hidden = selectedDishes.hidden = !reviewing;
    if (reviewing) {
      const { dishes } = game.checkout();
      const list = document.createElement('ul');
      for (const name of dishes) {
        const item = document.createElement('li');
        item.textContent = name;
        list.append(item);
      }
      const title = document.createElement('strong');
      title.textContent = '已選菜色：';
      selectedDishes.replaceChildren(title, list);
      if (!dishes.length) selectedDishes.textContent = '紙盤目前是空的';
      status.textContent = '可選飯或免費附湯，按「算錢」結帳。';
      return;
    }
    const scoopStatus = !focusedTray ? '點菜盤進入近景。'
      : tray.empty ? '這格目前空置。'
      : game.scoopEmpty ? '這一勺沒舀到。可以再舀一次，或點另一個位置。'
      : '點選下勺位置，或滑動切換菜盤。';
    const waiting = { scoop: scoopStatus, pour: '點紙盤或菜堆指定落點，或直接倒入。' };
    const running = { scoop: '正在舀菜…', pour: '正在倒入紙盤…' };
    status.textContent = (game.moving ? running : waiting)[game.phase];
  }

  function selectTray(index, x, z) {
    if (settled || game.phase !== 'scoop' || game.moving) return;
    game.select(index, x, z);
    focusedTray = game.trays[index];
    frameTray(view.clientWidth / view.clientHeight);
    updateDropAim();
    updateControls();
  }

  resume.addEventListener('click', () => {
    reviewing = false;
    swipe = slide = null;
    updateControls();
  });
  overview.addEventListener('click', () => {
    focusedTray = null;
    updateControls();
  });
  for (const id of ['scoop', 'pour']) {
    actions[id].addEventListener('click', () => { game.action(); updateControls(); });
  }
  function updateExtras() {
    for (const bowl of rice.children) bowl.visible = bowl.name === chosenRice.model;
    getRice.textContent = chosenRice.model ? chosenRice.name : '取飯';
    getSoup.textContent = wantsSoup ? '已取湯' : '取湯';
    getSoup.setAttribute('aria-pressed', String(wantsSoup));
    soup.visible = wantsSoup;
    shadowDirty = true;
  }

  function resetExtras() {
    chosenRice = noRice;
    wantsSoup = false;
    updateExtras();
  }

  weigh.addEventListener('click', () => finishRound(chosenRice));
  const ricePreviews = [];
  function renderRicePreviews() {
    // Render the four GLBs once, sharing one small WebGL context across all buttons.
    const preview = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    preview.setSize(320, 200);
    const stage = new THREE.Scene();
    const light = new THREE.DirectionalLight('#fff6e4', 2);
    light.position.set(-3, 5, 4);
    stage.add(light, new THREE.HemisphereLight('#ffffff', '#b8ab98', 1.65));
    const camera = new THREE.OrthographicCamera(-0.72, 0.72, 0.45, -0.45, 0.1, 10);
    camera.position.set(0, 2.3, 3.6);
    camera.lookAt(0, 0.22, 0);
    for (const { model, canvas } of ricePreviews) {
      const bowl = rice.getObjectByName(model).clone();
      bowl.position.set(0, 0, 0);
      bowl.visible = true;
      stage.add(bowl);
      preview.render(stage, camera);
      canvas.getContext('2d').drawImage(preview.domElement, 0, 0);
      stage.remove(bowl);
    }
    preview.dispose();
  }

  getRice.addEventListener('click', () => {
    if (!riceDialog.dataset.ready) {
      renderRicePreviews();
      riceDialog.dataset.ready = 'true';
    }
    for (const { model, canvas } of ricePreviews) {
      canvas.parentElement.setAttribute('aria-pressed', String(model === chosenRice.model));
    }
    riceOverlay.hidden = riceDialog.hidden = false;
    document.querySelector('#rice-options button').focus();
  });
  getSoup.addEventListener('click', () => {
    wantsSoup = !wantsSoup;
    updateExtras();
    status.textContent = wantsSoup ? '免費附湯已放上托盤。' : '已取消附湯。';
  });
  riceOverlay.addEventListener('click', event => {
    if (event.target === riceOverlay) closeRiceMenu();
  });
  riceOverlay.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.stopPropagation(); closeRiceMenu(); }
    if (event.key === 'Tab') {
      const buttons = [...riceDialog.querySelectorAll('button')];
      const first = buttons[0], last = buttons.at(-1);
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    }
  });
  document.querySelector('#rice-cancel').addEventListener('click', () => closeRiceMenu());
  for (const option of [...riceOptions, noRice]) {
    const button = document.createElement('button');
    button.type = 'button';
    if (option.model) {
      const canvas = document.createElement('canvas');
      canvas.width = 320;
      canvas.height = 200;
      canvas.setAttribute('aria-hidden', 'true');
      ricePreviews.push({ model: option.model, canvas });
      button.append(canvas);
    }
    button.append(option.model ? option.name + '　NT$' + option.price : option.name);
    button.addEventListener('click', () => {
      closeRiceMenu();
      chosenRice = option;
      updateExtras();
      status.textContent = option.model ? option.name + '　NT$' + option.price : '已選擇不加飯。';
    });
    document.querySelector('#rice-options').append(button);
  }

  function showBalance(vegetableGrams, proteinFoodGrams) {
    const groups = [
      { label: '蔬菜', grams: vegetableGrams, goal: 100, suggestion: '青花菜或菠菜' },
      { label: '豆魚蛋肉類', grams: proteinFoodGrams, goal: 80, suggestion: '豆腐、魚或蛋' },
    ];
    const rows = document.querySelector('#food-groups');
    rows.replaceChildren();
    for (const { label, grams, goal } of groups) {
      const row = document.createElement('div');
      const meter = document.createElement('progress');
      meter.max = goal;
      meter.value = Math.min(grams, goal);
      meter.setAttribute('aria-label', label + '遊戲目標');
      row.append(label + '　' + grams.toFixed(1) + ' / ' + goal + ' 克', meter);
      rows.append(row);
    }
    balance.hidden = false;
  }

  function finishRound(option) {

    const { dishes, totalGrams, sideGrams, mainCount, secondMainCount, vegetableGrams, proteinFoodGrams, starchGrams } = game.checkout();
    showBalance(vegetableGrams, proteinFoodGrams);
    const sidePrice = Math.round(sideGrams * pricePer100Grams + 1e-9) / 100;
    const mainPrice = mainCount * pricePerMain;
    const secondMainPrice = secondMainCount * pricePerSecondMain;
    weight.hidden = false;
    weight.textContent = '菜總重量 ' + totalGrams.toFixed(1) + ' 克　配菜 NT$' + sidePrice.toFixed(2) +
      '　主菜 ' + mainCount + ' 份 NT$' + mainPrice.toFixed(2) +
      '　第 2 主菜 ' + secondMainCount + ' 份 NT$' + secondMainPrice.toFixed(2) +
      '　' + option.name + ' NT$' + option.price.toFixed(2) +
      (wantsSoup ? '　附湯 免費' : '') +
      '　總價 NT$' + (sidePrice + mainPrice + secondMainPrice + option.price).toFixed(2);
    const totalPrice = sidePrice + mainPrice + secondMainPrice + option.price;
    document.querySelector('#total-price').textContent = '總價 NT('　').filter(Boolean).map(text => {
      const row = document.createElement('p');
      row.textContent = text;
      return row;
    }));
    document.querySelector('#result-advice').textContent = '謝謝光臨!';
    results.hidden = controls.hidden = false;
    controls.hidden = true;
    nextRound.hidden = false;
    settled = true;
    framePaper(view.clientWidth / view.clientHeight);
    extras.hidden = true;
    updateExtras();
    reviewing = false;
    selectedDishes.hidden = resume.hidden = true;
    selectedDishes.textContent = '';
    overview.hidden = weigh.hidden = true;
    actions.scoop.hidden = actions.pour.hidden = true;
    rotateLeft.hidden = rotateRight.hidden = true;
    swipe = slide = null;
    dropAim.visible = false;
    for (const button of document.querySelectorAll('.buttons button')) button.hidden = button !== nextRound;
    status.textContent = '本局結算';
    nextRound.focus();
  }
  nextRound.addEventListener('click', () => {
    settled = false;
    framePaper(view.clientWidth / view.clientHeight);
    reviewing = false;
    swipe = slide = null;
    results.hidden = true;
    controls.hidden = false;
    resetExtras();
    balance.hidden = nextRound.hidden = weight.hidden = true;
    weight.textContent = '';
    weigh.hidden = false;
    game.nextMenu();
    refreshInstances = true;
    positionTrays();
    focusedTray = null;
    updateTrayVisibility();
    updateControls();
    status.textContent = '下一輪菜色已更換。';
  });
  updateControls();

  function turn(direction) {
    if (game.phase === 'scoop') game.rotateScoop(direction);
    else game.rotatePlacement(direction);
    updateDropAim();
  }
  function bindRotation(button, direction) {
    let timer;
    function stop() {
      clearTimeout(timer);
    }
    function repeat() {
      if (button.hidden || settled || game.moving) return;
      turn(direction);
      timer = setTimeout(repeat, 140);
    }
    button.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      button.setPointerCapture(event.pointerId);
      turn(direction);
      timer = setTimeout(repeat, 420);
    });
    button.addEventListener('lostpointercapture', stop);
    window.addEventListener('blur', stop);
    button.addEventListener('click', event => {
      if (event.detail === 0 && !button.hidden) turn(direction);
    });
  }
  bindRotation(rotateLeft, 1);
  bindRotation(rotateRight, -1);
  window.addEventListener('keydown', (event) => {
    if (atTitle || settled || !riceOverlay.hidden || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'Space') {
      if (event.target === weigh || extras.contains(event.target)) return;
      if (reviewing) { event.preventDefault(); resume.click(); return; }
      event.preventDefault();
      actions[game.phase].click();
    }
    else if (event.code === 'KeyQ' && !rotateLeft.hidden) rotateLeft.click();
    else if (event.code === 'KeyE' && !rotateRight.hidden) rotateRight.click();
  });

  const raycaster = new THREE.Raycaster();
  const canvas = renderer.domElement;
  let swipe = null;
  let slide = null;
  const counterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  canvas.addEventListener('pointerleave', () => {
    if (!focusedTray && !showPaper()) dropAim.visible = false;
  });
  function previewSpoon(event) {
    if (!focusedTray && !showPaper() && !game.moving && event.pointerType !== 'touch') aimAtPoint(event, true);
  }
  canvas.addEventListener('pointerenter', previewSpoon);
  canvas.addEventListener('pointermove', previewSpoon);
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (event) => {
    if (settled || reviewing || game.moving || !event.isPrimary || event.button !== 0) return;
    if (focusedTray && game.phase === 'scoop') {
      canvas.setPointerCapture(event.pointerId);
      swipe = { id: event.pointerId, x: event.clientX, y: event.clientY, tray: focusedTray };
    } else aimAtPoint(event);
  });
  canvas.addEventListener('pointercancel', () => { swipe = null; });
  canvas.addEventListener('lostpointercapture', event => {
    if (swipe?.id === event.pointerId) swipe = null;
  });
  canvas.addEventListener('pointerup', event => {
    if (swipe?.id !== event.pointerId) return;
    const start = swipe;
    swipe = null;
    if (game.moving || game.phase !== 'scoop' || start.tray !== focusedTray) return;
    const dx = start.x - event.clientX;
    const dy = start.y - event.clientY;
    const distance = Math.hypot(dx, dy);
    if (distance < 10) return aimAtPoint(event);
    if (distance < 36) return;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const axis = horizontal ? 'x' : 'z';
    const direction = Math.sign(horizontal ? dx : dy);
    moveToNeighbor(axis, direction);
  });

  function moveToNeighbor(axis, direction) {
    if (!focusedTray || game.moving || showPaper()) return;
    const target = adjacentTray(axis, direction);
    if (target < 0) return;
    const from = trayCamera.position.clone();
    selectTray(target);
    slide = { from, to: trayCamera.position.clone(), start: performance.now(), tray: focusedTray };
  }

  function aimAtPoint(event, preview = false) {
    const bounds = renderer.domElement.getBoundingClientRect();
    raycaster.setFromCamera({
      x: (event.clientX - bounds.left) / bounds.width * 2 - 1,
      y: 1 - (event.clientY - bounds.top) / bounds.height * 2,
    }, activeCamera());
    if (preview) {
      raycaster.ray.intersectPlane(counterPlane, dropAim.position);
      dropAim.rotation.y = game.scoopAim.yaw;
      dropAim.scale.setScalar(1.35);
      dropAim.visible = true;
      return;
    }
    if (game.phase === 'pour') {
      if (game.aimAtPaper(raycaster.ray)) {
        updateDropAim();
        status.textContent = '已指定落點。可轉方向，或按空白鍵倒下。';
      }
      return;
    }
    let nearest;
    let trayIndex = -1;
    trayViews.forEach(({ plate, whole, cut }, index) => {
      const tray = game.trays[index];
      if (tray.offstage || (focusedTray && tray !== focusedTray)) return;
      const surfaces = whole ? [plate, whole.visible ? whole : cut] : [plate];
      const hit = raycaster.intersectObjects(surfaces)[0];
      if (hit && (!nearest || hit.distance < nearest.distance)) {
        nearest = hit;
        trayIndex = index;
      }
    });
    if (nearest) selectTray(trayIndex, nearest.point.x, nearest.point.z);
  }

  // Center the projected plate edges, including the raised rims in the tilted view.
  const buffetBounds = new THREE.Box3();
  const vertex = new THREE.Vector3();
  for (const [index, { plate }] of trayViews.entries()) {
    if (game.trays[index].offstage) continue;
    plate.updateMatrixWorld(true);
    plate.traverse(mesh => {
      if (!mesh.isMesh) return;
      const positions = mesh.geometry.attributes.position;
      for (let i = 0; i < positions.count; i++) {
        vertex.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
        buffetBounds.expandByPoint(vertex);
      }
    });
  }
  const buffetCenter = buffetBounds.getCenter(new THREE.Vector3());
  camera.translateX(buffetCenter.x);
  camera.translateY(buffetCenter.y);
  camera.updateMatrixWorld();

  function positionTrays() {
    trayViews.forEach(({ button, plate, whole, cut }, index) => {
      const tray = game.trays[index];
      plate.visible = !tray.offstage;
      button.hidden = Boolean(tray.offstage);
      plate.position.set(tray.x, 0, tray.z);
      whole?.position.set(tray.x, 0, tray.z);
      cut?.position.set(tray.x, 0, tray.z);
      const point = new THREE.Vector3(tray.x, 1.02, tray.z - 1.76).project(camera);
      button.style.left = ((point.x + 1) * 50) + '%';
      button.style.top = ((1 - point.y) * 50) + '%';
    });
  }

  let framingHeight = 0;
  const trayFrustum = new THREE.Frustum();
  const trayBounds = new THREE.Box3();
  function updateTrayVisibility() {
    if (focusedTray) {
      trayFrustum.setFromProjectionMatrix(
        new THREE.Matrix4().multiplyMatrices(trayCamera.projectionMatrix, trayCamera.matrixWorldInverse)
      );
    }
    for (const [tray, group] of trayGroups) {
      // Include partial plates and their food at the edges of the close-up.
      trayBounds.min.set(tray.x - 1.75, 0, tray.z - 2.26);
      trayBounds.max.set(tray.x + 1.75, 1.2, tray.z + 2.26);
      group.visible = !tray.offstage && (!focusedTray || trayFrustum.intersectsBox(trayBounds));
    }
  }
  function frameTray(aspect) {
    if (!focusedTray) return;
    slide = null;
    const { x, z } = focusedTray;
    const halfHeight = Math.max(2.4, 2.2 / aspect);
    Object.assign(trayCamera, { left: -halfHeight * aspect, right: halfHeight * aspect, top: halfHeight, bottom: -halfHeight });
    trayCamera.position.set(x, 23, z + 14);
    trayCamera.lookAt(x, 0.48, z);
    trayCamera.updateProjectionMatrix();
    trayCamera.updateMatrixWorld();
  }
  function framePaper(aspect) {
    const rise = framingHeight * 0.45;
    const halfHeight = settled
      ? Math.max(2.65, 3.35 / 0.46 / aspect, framingHeight * 0.54 + 2.1)
      : Math.max(2.15, 3.05 / aspect, framingHeight * 0.54 + 1.7);
    Object.assign(pourCamera, { left: -halfHeight * aspect, right: halfHeight * aspect, top: halfHeight, bottom: -halfHeight });
    pourCamera.position.set(meal.position.x, 23 + rise, meal.position.z + 14);
    pourCamera.lookAt(meal.position.x, rise, meal.position.z);
    pourCamera.updateProjectionMatrix();
    pourCamera.updateMatrixWorld();
  }

  function resize() {
    const width = view.clientWidth;
    const height = view.clientHeight;
    const aspect = width / height;
    const halfHeight = Math.max(5.95, 9.25 / aspect);
    Object.assign(camera, { left: -halfHeight * aspect, right: halfHeight * aspect, top: halfHeight, bottom: -halfHeight });
    camera.updateProjectionMatrix();
    framePaper(aspect);
    frameTray(aspect);
    updateTrayVisibility();
    renderer.setSize(width, height, false);
    positionTrays();
  }
  new ResizeObserver(resize).observe(view);
  resize();

  let previousTime;
  let lastShadowTime = -Infinity;
  let shadowDirty = true;
  let pending = 0;
  let wasPouring;
  let renderedFocus;
  const transition = document.createElement('canvas');
  transition.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  const snapshot = transition.getContext('2d');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  document.querySelector('#start-game').disabled = false;
  renderer.setAnimationLoop((time) => {
    pending = settled || atTitle || matchMedia('(pointer: coarse) and (orientation: portrait)').matches ? 0 : pending + Math.min(0.05, (time - (previousTime ?? time)) / 1000);
    previousTime = time;
    while (pending >= step) {
      const phaseBeforeTick = game.phase;
      game.tick();
      if (phaseBeforeTick === 'pour' && game.phase === 'scoop') reviewing = true;
      pending -= step;
    }
    const pouring = showPaper();
    panHints.hidden = pouring || !focusedTray || game.moving;
    const viewChanged = pouring !== wasPouring || focusedTray !== renderedFocus;
    if (viewChanged) transition.remove();
    if (pouring && !reviewing && !settled && wasPouring === false && !reducedMotion.matches && snapshot) {
      // Redraw the last scoop pose before replacing the visible meshes.
      renderer.render(scene, trayCamera);
      transition.width = canvas.width;
      transition.height = canvas.height;
      snapshot.drawImage(canvas, 0, 0);
      view.append(transition);
      transition.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 220, easing: 'ease-in-out', fill: 'forwards',
      }).onfinish = () => transition.remove();
    }
    spoon.position.copy(game.spoon.translation());
    spoon.quaternion.copy(game.spoon.rotation());
    const requiredHeight = Math.ceil(game.stackHeight);
    if (requiredHeight !== framingHeight && !game.moving) {
      framingHeight = requiredHeight;
      framePaper(view.clientWidth / view.clientHeight);
    }
    const opacity = game.spoonOpacity;
    spoon.visible = !settled && opacity > 0;
    for (const mesh of spoonMeshes) {
      mesh.material.opacity = opacity;
      mesh.castShadow = opacity === 1;
    }
    if (slide) {
      const t = game.moving || slide.tray !== focusedTray ? 1 :
        THREE.MathUtils.clamp((time - slide.start) / 240, 0, 1);
      trayCamera.position.lerpVectors(slide.from, slide.to, t * t * (3 - 2 * t));
      trayCamera.updateMatrixWorld();
      updateTrayVisibility();
      if (t === 1) slide = null;
    }
    if (viewChanged) {
      labels.hidden = pouring || Boolean(focusedTray);

      updateTrayVisibility();
      buffetView.visible = !pouring;
      paperView.visible = pouring;
      wasPouring = pouring;
      renderedFocus = focusedTray;
      shadowDirty = true;
    }
    shadowDirty ||= game.moving || refreshInstances || previousMoving !== game.moving;
    for (const { mesh, portions, sleeping, slots } of batches) {
      let changed = false;
      let count = 0;
      portions.forEach(({ body, parked, served, held, tray }, index) => {
        if (!(held || (pouring ? served : !served && trayGroups.get(tray).visible))) {
          slots[index] = -1;
          return;
        }
        const slot = count++;
        const needsUpload = refreshInstances || slots[index] !== slot;
        slots[index] = slot;
        if (!needsUpload && parked && sleeping[index]) return;
        const asleep = body.isSleeping() || body.isFixed();
        if (!needsUpload && asleep && sleeping[index]) return;
        sleeping[index] = asleep;
        instancePose.position.copy(body.translation());
        instancePose.quaternion.copy(body.rotation());
        instancePose.updateMatrix();
        mesh.setMatrixAt(slot, instancePose.matrix);
        changed = true;
      });
      mesh.count = count;
      mesh.visible = count > 0;
      if (changed) {
        mesh.instanceMatrix.needsUpdate = true;
        shadowDirty = true;
      }
    }
    refreshInstances = false;
    renderEggs();
    renderSauce();
    shadowDirty ||= game.cutPieces.some(({ body }) => body && !body.isSleeping());
    // Moving food and its shadow must use the same pose in the paper close-up.
    if (shadowDirty && (pouring || viewChanged || time - lastShadowTime >= 1000 / 30)) {
      renderer.shadowMap.needsUpdate = true;
      shadowDirty = false;
      lastShadowTime = time;
    }
    updateControls();
    if (paperView.visible && soup.visible) updateSteam(time / 1000);
    renderer.render(scene, activeCamera());
  });
}

start().catch((error) => {
  console.error(error);
  status.textContent = '場景載入失敗。請確認模型檔案和瀏覽器的 WebGL 支援，再重新整理。';
});
 + totalPrice.toFixed(2);
    weight.replaceChildren(...weight.textContent.split('　').filter(text => text && !text.startsWith('總價')).map(text => {
      const row = document.createElement('p');
      row.textContent = text;
      return row;
    }));
    document.querySelector('#result-advice').textContent = '謝謝光臨!';
    results.hidden = controls.hidden = false;
    controls.hidden = true;
    nextRound.hidden = false;
    settled = true;
    framePaper(view.clientWidth / view.clientHeight);
    extras.hidden = true;
    updateExtras();
    reviewing = false;
    selectedDishes.hidden = resume.hidden = true;
    selectedDishes.textContent = '';
    overview.hidden = weigh.hidden = true;
    actions.scoop.hidden = actions.pour.hidden = true;
    rotateLeft.hidden = rotateRight.hidden = true;
    swipe = slide = null;
    dropAim.visible = false;
    for (const button of document.querySelectorAll('.buttons button')) button.hidden = button !== nextRound;
    status.textContent = '本局結算';
    nextRound.focus();
  }
  nextRound.addEventListener('click', () => {
    settled = false;
    framePaper(view.clientWidth / view.clientHeight);
    reviewing = false;
    swipe = slide = null;
    results.hidden = true;
    controls.hidden = false;
    resetExtras();
    balance.hidden = nextRound.hidden = weight.hidden = true;
    weight.textContent = '';
    weigh.hidden = false;
    game.nextMenu();
    refreshInstances = true;
    positionTrays();
    focusedTray = null;
    updateTrayVisibility();
    updateControls();
    status.textContent = '下一輪菜色已更換。';
  });
  updateControls();

  function turn(direction) {
    if (game.phase === 'scoop') game.rotateScoop(direction);
    else game.rotatePlacement(direction);
    updateDropAim();
  }
  function bindRotation(button, direction) {
    let timer;
    function stop() {
      clearTimeout(timer);
    }
    function repeat() {
      if (button.hidden || settled || game.moving) return;
      turn(direction);
      timer = setTimeout(repeat, 140);
    }
    button.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      button.setPointerCapture(event.pointerId);
      turn(direction);
      timer = setTimeout(repeat, 420);
    });
    button.addEventListener('lostpointercapture', stop);
    window.addEventListener('blur', stop);
    button.addEventListener('click', event => {
      if (event.detail === 0 && !button.hidden) turn(direction);
    });
  }
  bindRotation(rotateLeft, 1);
  bindRotation(rotateRight, -1);
  window.addEventListener('keydown', (event) => {
    if (atTitle || settled || !riceOverlay.hidden || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.code === 'Space') {
      if (event.target === weigh || extras.contains(event.target)) return;
      if (reviewing) { event.preventDefault(); resume.click(); return; }
      event.preventDefault();
      actions[game.phase].click();
    }
    else if (event.code === 'KeyQ' && !rotateLeft.hidden) rotateLeft.click();
    else if (event.code === 'KeyE' && !rotateRight.hidden) rotateRight.click();
  });

  const raycaster = new THREE.Raycaster();
  const canvas = renderer.domElement;
  let swipe = null;
  let slide = null;
  const counterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  canvas.addEventListener('pointerleave', () => {
    if (!focusedTray && !showPaper()) dropAim.visible = false;
  });
  function previewSpoon(event) {
    if (!focusedTray && !showPaper() && !game.moving && event.pointerType !== 'touch') aimAtPoint(event, true);
  }
  canvas.addEventListener('pointerenter', previewSpoon);
  canvas.addEventListener('pointermove', previewSpoon);
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', (event) => {
    if (settled || reviewing || game.moving || !event.isPrimary || event.button !== 0) return;
    if (focusedTray && game.phase === 'scoop') {
      canvas.setPointerCapture(event.pointerId);
      swipe = { id: event.pointerId, x: event.clientX, y: event.clientY, tray: focusedTray };
    } else aimAtPoint(event);
  });
  canvas.addEventListener('pointercancel', () => { swipe = null; });
  canvas.addEventListener('lostpointercapture', event => {
    if (swipe?.id === event.pointerId) swipe = null;
  });
  canvas.addEventListener('pointerup', event => {
    if (swipe?.id !== event.pointerId) return;
    const start = swipe;
    swipe = null;
    if (game.moving || game.phase !== 'scoop' || start.tray !== focusedTray) return;
    const dx = start.x - event.clientX;
    const dy = start.y - event.clientY;
    const distance = Math.hypot(dx, dy);
    if (distance < 10) return aimAtPoint(event);
    if (distance < 36) return;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const axis = horizontal ? 'x' : 'z';
    const direction = Math.sign(horizontal ? dx : dy);
    moveToNeighbor(axis, direction);
  });

  function moveToNeighbor(axis, direction) {
    if (!focusedTray || game.moving || showPaper()) return;
    const target = adjacentTray(axis, direction);
    if (target < 0) return;
    const from = trayCamera.position.clone();
    selectTray(target);
    slide = { from, to: trayCamera.position.clone(), start: performance.now(), tray: focusedTray };
  }

  function aimAtPoint(event, preview = false) {
    const bounds = renderer.domElement.getBoundingClientRect();
    raycaster.setFromCamera({
      x: (event.clientX - bounds.left) / bounds.width * 2 - 1,
      y: 1 - (event.clientY - bounds.top) / bounds.height * 2,
    }, activeCamera());
    if (preview) {
      raycaster.ray.intersectPlane(counterPlane, dropAim.position);
      dropAim.rotation.y = game.scoopAim.yaw;
      dropAim.scale.setScalar(1.35);
      dropAim.visible = true;
      return;
    }
    if (game.phase === 'pour') {
      if (game.aimAtPaper(raycaster.ray)) {
        updateDropAim();
        status.textContent = '已指定落點。可轉方向，或按空白鍵倒下。';
      }
      return;
    }
    let nearest;
    let trayIndex = -1;
    trayViews.forEach(({ plate, whole, cut }, index) => {
      const tray = game.trays[index];
      if (tray.offstage || (focusedTray && tray !== focusedTray)) return;
      const surfaces = whole ? [plate, whole.visible ? whole : cut] : [plate];
      const hit = raycaster.intersectObjects(surfaces)[0];
      if (hit && (!nearest || hit.distance < nearest.distance)) {
        nearest = hit;
        trayIndex = index;
      }
    });
    if (nearest) selectTray(trayIndex, nearest.point.x, nearest.point.z);
  }

  // Center the projected plate edges, including the raised rims in the tilted view.
  const buffetBounds = new THREE.Box3();
  const vertex = new THREE.Vector3();
  for (const [index, { plate }] of trayViews.entries()) {
    if (game.trays[index].offstage) continue;
    plate.updateMatrixWorld(true);
    plate.traverse(mesh => {
      if (!mesh.isMesh) return;
      const positions = mesh.geometry.attributes.position;
      for (let i = 0; i < positions.count; i++) {
        vertex.fromBufferAttribute(positions, i).applyMatrix4(mesh.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
        buffetBounds.expandByPoint(vertex);
      }
    });
  }
  const buffetCenter = buffetBounds.getCenter(new THREE.Vector3());
  camera.translateX(buffetCenter.x);
  camera.translateY(buffetCenter.y);
  camera.updateMatrixWorld();

  function positionTrays() {
    trayViews.forEach(({ button, plate, whole, cut }, index) => {
      const tray = game.trays[index];
      plate.visible = !tray.offstage;
      button.hidden = Boolean(tray.offstage);
      plate.position.set(tray.x, 0, tray.z);
      whole?.position.set(tray.x, 0, tray.z);
      cut?.position.set(tray.x, 0, tray.z);
      const point = new THREE.Vector3(tray.x, 1.02, tray.z - 1.76).project(camera);
      button.style.left = ((point.x + 1) * 50) + '%';
      button.style.top = ((1 - point.y) * 50) + '%';
    });
  }

  let framingHeight = 0;
  const trayFrustum = new THREE.Frustum();
  const trayBounds = new THREE.Box3();
  function updateTrayVisibility() {
    if (focusedTray) {
      trayFrustum.setFromProjectionMatrix(
        new THREE.Matrix4().multiplyMatrices(trayCamera.projectionMatrix, trayCamera.matrixWorldInverse)
      );
    }
    for (const [tray, group] of trayGroups) {
      // Include partial plates and their food at the edges of the close-up.
      trayBounds.min.set(tray.x - 1.75, 0, tray.z - 2.26);
      trayBounds.max.set(tray.x + 1.75, 1.2, tray.z + 2.26);
      group.visible = !tray.offstage && (!focusedTray || trayFrustum.intersectsBox(trayBounds));
    }
  }
  function frameTray(aspect) {
    if (!focusedTray) return;
    slide = null;
    const { x, z } = focusedTray;
    const halfHeight = Math.max(2.4, 2.2 / aspect);
    Object.assign(trayCamera, { left: -halfHeight * aspect, right: halfHeight * aspect, top: halfHeight, bottom: -halfHeight });
    trayCamera.position.set(x, 23, z + 14);
    trayCamera.lookAt(x, 0.48, z);
    trayCamera.updateProjectionMatrix();
    trayCamera.updateMatrixWorld();
  }
  function framePaper(aspect) {
    const rise = framingHeight * 0.45;
    const halfHeight = settled
      ? Math.max(2.65, 3.35 / 0.46 / aspect, framingHeight * 0.54 + 2.1)
      : Math.max(2.15, 3.05 / aspect, framingHeight * 0.54 + 1.7);
    Object.assign(pourCamera, { left: -halfHeight * aspect, right: halfHeight * aspect, top: halfHeight, bottom: -halfHeight });
    pourCamera.position.set(meal.position.x, 23 + rise, meal.position.z + 14);
    pourCamera.lookAt(meal.position.x, rise, meal.position.z);
    pourCamera.updateProjectionMatrix();
    pourCamera.updateMatrixWorld();
  }

  function resize() {
    const width = view.clientWidth;
    const height = view.clientHeight;
    const aspect = width / height;
    const halfHeight = Math.max(5.95, 9.25 / aspect);
    Object.assign(camera, { left: -halfHeight * aspect, right: halfHeight * aspect, top: halfHeight, bottom: -halfHeight });
    camera.updateProjectionMatrix();
    framePaper(aspect);
    frameTray(aspect);
    updateTrayVisibility();
    renderer.setSize(width, height, false);
    positionTrays();
  }
  new ResizeObserver(resize).observe(view);
  resize();

  let previousTime;
  let lastShadowTime = -Infinity;
  let shadowDirty = true;
  let pending = 0;
  let wasPouring;
  let renderedFocus;
  const transition = document.createElement('canvas');
  transition.style.cssText = 'position:absolute;inset:0;pointer-events:none';
  const snapshot = transition.getContext('2d');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  document.querySelector('#start-game').disabled = false;
  renderer.setAnimationLoop((time) => {
    pending = settled || atTitle || matchMedia('(pointer: coarse) and (orientation: portrait)').matches ? 0 : pending + Math.min(0.05, (time - (previousTime ?? time)) / 1000);
    previousTime = time;
    while (pending >= step) {
      const phaseBeforeTick = game.phase;
      game.tick();
      if (phaseBeforeTick === 'pour' && game.phase === 'scoop') reviewing = true;
      pending -= step;
    }
    const pouring = showPaper();
    panHints.hidden = pouring || !focusedTray || game.moving;
    const viewChanged = pouring !== wasPouring || focusedTray !== renderedFocus;
    if (viewChanged) transition.remove();
    if (pouring && !reviewing && !settled && wasPouring === false && !reducedMotion.matches && snapshot) {
      // Redraw the last scoop pose before replacing the visible meshes.
      renderer.render(scene, trayCamera);
      transition.width = canvas.width;
      transition.height = canvas.height;
      snapshot.drawImage(canvas, 0, 0);
      view.append(transition);
      transition.animate([{ opacity: 1 }, { opacity: 0 }], {
        duration: 220, easing: 'ease-in-out', fill: 'forwards',
      }).onfinish = () => transition.remove();
    }
    spoon.position.copy(game.spoon.translation());
    spoon.quaternion.copy(game.spoon.rotation());
    const requiredHeight = Math.ceil(game.stackHeight);
    if (requiredHeight !== framingHeight && !game.moving) {
      framingHeight = requiredHeight;
      framePaper(view.clientWidth / view.clientHeight);
    }
    const opacity = game.spoonOpacity;
    spoon.visible = !settled && opacity > 0;
    for (const mesh of spoonMeshes) {
      mesh.material.opacity = opacity;
      mesh.castShadow = opacity === 1;
    }
    if (slide) {
      const t = game.moving || slide.tray !== focusedTray ? 1 :
        THREE.MathUtils.clamp((time - slide.start) / 240, 0, 1);
      trayCamera.position.lerpVectors(slide.from, slide.to, t * t * (3 - 2 * t));
      trayCamera.updateMatrixWorld();
      updateTrayVisibility();
      if (t === 1) slide = null;
    }
    if (viewChanged) {
      labels.hidden = pouring || Boolean(focusedTray);

      updateTrayVisibility();
      buffetView.visible = !pouring;
      paperView.visible = pouring;
      wasPouring = pouring;
      renderedFocus = focusedTray;
      shadowDirty = true;
    }
    shadowDirty ||= game.moving || refreshInstances || previousMoving !== game.moving;
    for (const { mesh, portions, sleeping, slots } of batches) {
      let changed = false;
      let count = 0;
      portions.forEach(({ body, parked, served, held, tray }, index) => {
        if (!(held || (pouring ? served : !served && trayGroups.get(tray).visible))) {
          slots[index] = -1;
          return;
        }
        const slot = count++;
        const needsUpload = refreshInstances || slots[index] !== slot;
        slots[index] = slot;
        if (!needsUpload && parked && sleeping[index]) return;
        const asleep = body.isSleeping() || body.isFixed();
        if (!needsUpload && asleep && sleeping[index]) return;
        sleeping[index] = asleep;
        instancePose.position.copy(body.translation());
        instancePose.quaternion.copy(body.rotation());
        instancePose.updateMatrix();
        mesh.setMatrixAt(slot, instancePose.matrix);
        changed = true;
      });
      mesh.count = count;
      mesh.visible = count > 0;
      if (changed) {
        mesh.instanceMatrix.needsUpdate = true;
        shadowDirty = true;
      }
    }
    refreshInstances = false;
    renderEggs();
    renderSauce();
    shadowDirty ||= game.cutPieces.some(({ body }) => body && !body.isSleeping());
    // Moving food and its shadow must use the same pose in the paper close-up.
    if (shadowDirty && (pouring || viewChanged || time - lastShadowTime >= 1000 / 30)) {
      renderer.shadowMap.needsUpdate = true;
      shadowDirty = false;
      lastShadowTime = time;
    }
    updateControls();
    if (paperView.visible && soup.visible) updateSteam(time / 1000);
    renderer.render(scene, activeCamera());
  });
}

start().catch((error) => {
  console.error(error);
  status.textContent = '場景載入失敗。請確認模型檔案和瀏覽器的 WebGL 支援，再重新整理。';
});
