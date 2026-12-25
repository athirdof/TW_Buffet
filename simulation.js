import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { createEgg } from './egg.js';
import { scale, dishYaw, ingredients, stations, reserveTrays, paperDish, spoonRest, trayToWorld, worldToTray } from './buffet-layout.js';

export const step = 1 / 90;
const pose = (x, y, z, angle = 0, yaw = 0) => ({ x, y, z, angle, yaw });
const spoonCollisionGroup = 0x0002ffff;
const scoopDepthOffset = 0.015;
const releasedFoodCollisionGroup = 0x0004fffd;
const firstStation = 4;
const napaServingGrams = 42;
const scoopCell = 0.16;
const scoopWidth = 6;
const scoopDepth = 4;
const scoopLayers = 3;
const servingSpots = [[0, 0], [-0.35, 0], [0.35, 0], [0, -0.29], [0, 0.29]];
const surfaceSamples = [[0, 0], [-0.24, 0], [0.24, 0], [0, -0.24], [0, 0.24]];
const downward = { x: 0, y: -1, z: 0 };

function scoopBowlCollider() {
  const segments = 16;
  const vertices = [0.025, -0.074, 0];
  const indices = [];
  // Four rings approximate the inside of the visible spoon at physics scale.
  const rings = [[0.30, -0.062], [0.58, -0.025], [0.82, 0.028], [1, 0.096]];
  for (const [ring, [radius, height]] of rings.entries()) {
    for (let segment = 0; segment < segments; segment++) {
      const angle = segment * Math.PI * 2 / segments;
      vertices.push(0.025 + 0.56 * radius * Math.cos(angle), height, 0.45 * radius * Math.sin(angle));
      const current = 1 + ring * segments + segment;
      const next = 1 + ring * segments + (segment + 1) % segments;
      if (ring === 0) indices.push(0, next, current);
      else indices.push(current - segments, next, current, current - segments, next - segments, next);
    }
  }
  return RAPIER.ColliderDesc.trimesh(new Float32Array(vertices), new Uint32Array(indices))
    .setFriction(0.4).setCollisionGroups(spoonCollisionGroup);
}
const pourAngle = THREE.MathUtils.degToRad(-86);
const releaseAngle = THREE.MathUtils.degToRad(-72);

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function arrangeNapaClumps(tray) {
  tray.napaClumps?.forEach((clump, index) => {
    const spot = tray.napa[index];
    clump.x = spot.x * 0.96 + (Math.random() - 0.5) * 0.31;
    clump.z = spot.z * 0.90 + (Math.random() - 0.5) * 0.32;
    clump.yaw = spot.yaw + (Math.random() - 0.5) * 1.55;
    clump.rise = 0.020 + Math.random() * 0.042;
    clump.removed = false;
  });
}

function napaSprinklePose(tray, slot) {
  const x = (slot % 8 - 3.5) * 0.46 + (Math.random() - 0.5) * 0.22;
  const z = (Math.floor(slot / 8) - 2.5) * 0.42 + (Math.random() - 0.5) * 0.18;
  let rise = 0.026;
  for (const clump of tray.napaClumps) {
    const distance = Math.hypot(x - clump.x, z - clump.z);
    rise = Math.max(rise, clump.rise + 0.13 - distance * 0.19);
  }
  return {
    position: { ...trayToWorld(tray, x, z), y: tray.egg.top + rise },
    rotation: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.random() * Math.PI * 2),
  };
}

// Include mesh coordinates so re-exported GLBs invalidate affected piles.
function geometryKey(model) {
  let hash = 2166136261;
  model.updateMatrixWorld(true);
  model.traverse(mesh => {
    if (!mesh.isMesh) return;
    const position = mesh.geometry.attributes.position;
    for (const value of [...mesh.matrixWorld.elements, ...position.array]) {
      hash = Math.imul(hash ^ Math.round(value * 1e6), 16777619);
    }
  });
  return hash >>> 0;
}

export function createBuffet(assets, layouts = {}) {
  const trays = [...stations, ...reserveTrays].map((station) => ({
    ...station,
    weightMultiplier: station.sauce || station.egg ? 1.25 : 1,
    physicalScoop: station.physicalScoop ?? Boolean(station.sauce),
    simplifiedSpoon: station.simplifiedSpoon ?? Boolean(station.sauce),
    egg: station.cutModel ? createEgg(assets[station.cutModel], scale, 1.6) :
      station.egg ? createEgg(assets.egg, scale) : null,
    napaClumps: station.napa ? shuffle(station.napa.map(({ variant }) => ({ variant }))) : undefined,
    sauceGrams: station.sauce?.grams ?? 0,
    mixed: new Set(station.mix).size > 1 || Boolean(station.sauce),
    mainTier: ingredients[station.mix?.[0]]?.mainTier,
  }));
  trays.forEach(arrangeNapaClumps);
  const portions = [];
  const cutPieces = [];
  const saucePuddles = [];
  let sauceInSpoon = 0;
  let sauceStream = null;
  let selected = firstStation;
  let targetX = 0;
  let targetZ = 0;
  let scoopSteps = 0;
  const scoopAngle = () => scoopSteps * Math.PI / 12;
  let servingSpot = { x: paperDish.x, z: paperDish.z, height: 0 };
  let manualPlacement = null;
  const pourHeading = () => manualPlacement?.yaw ?? dishYaw + scoopAngle();
  let scoopEmpty = false;
  let stackHeight = 0;
  let releaseDelay = 0;
  let pourReleased = false;
  let pourReleaseCount = 0;
  let scoopContacted = false;
  let scoopContactCount = 0;
  const scoopFoodHandles = new Set();
  let servingId = 0;
  const fadeDuration = 0.25;
  let fadeElapsed = 0;

  const world = new RAPIER.World({ x: 0, y: -98.1, z: 0 });
  world.timestep = step;
  world.lengthUnit = scale;
  world.numSolverIterations = 8;

  function meshColliders(model, body, groups = 0xffffffff) {
    const colliders = [];
    model.updateMatrixWorld(true);
    model.traverse((mesh) => {
      if (!mesh.isMesh) return;
      const source = mesh.geometry.attributes.position;
      const vertices = new Float32Array(source.count * 3);
      const point = new THREE.Vector3();
      for (let i = 0; i < source.count; i++) {
        point.fromBufferAttribute(source, i).applyMatrix4(mesh.matrixWorld).multiplyScalar(scale);
        point.toArray(vertices, i * 3);
      }
      const indices = mesh.geometry.index
        ? Uint32Array.from(mesh.geometry.index.array)
        : Uint32Array.from({ length: source.count }, (_, i) => i);
      colliders.push(world.createCollider(RAPIER.ColliderDesc.trimesh(vertices, indices).setFriction(0.4)
        .setCollisionGroups(groups), body));
    });
    return colliders;
  }

  const table = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(0, -0.07, 0));
  world.createCollider(RAPIER.ColliderDesc.cuboid(14, 0.05, 8).setFriction(0.6), table);
  const dishRotation = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), dishYaw);
  const makeDishBody = ({ x, z }) => world.createRigidBody(
    RAPIER.RigidBodyDesc.fixed().setTranslation(x, 0, z).setRotation(dishRotation));
  for (const tray of trays) {
    meshColliders(assets.plate, makeDishBody(tray));
  }
  const paperBody = makeDishBody(paperDish);
  meshColliders(assets.dish, paperBody);

  const spoon = world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
  const spoonShell = meshColliders(assets.spoon, spoon, spoonCollisionGroup);
  const spoonBowl = world.createCollider(scoopBowlCollider(), spoon);
  spoonBowl.setCollisionGroups(0);

  const foodDimensions = {};
  const foodColliders = Object.fromEntries(Object.entries(ingredients).map(([name, ingredient]) => {
    const { shape, size, center, mainTier } = ingredient;
    let mesh;
    assets[name].traverse((object) => { if (object.isMesh) mesh = object; });
    // Instancing and collision shapes both use raw geometry, including GLB node scale.
    if (mesh.scale.x !== 1 || mesh.scale.y !== 1 || mesh.scale.z !== 1) {
      mesh.geometry = mesh.geometry.clone().scale(mesh.scale.x, mesh.scale.y, mesh.scale.z);
      mesh.scale.setScalar(1);
    }
    mesh.geometry.computeBoundingBox();
    foodDimensions[name] = mesh.geometry.boundingBox.getSize(new THREE.Vector3()).multiplyScalar(scale);
    if (center) {
      mesh.geometry.computeBoundingBox();
      const origin = mesh.geometry.boundingBox.getCenter(new THREE.Vector3());
      mesh.geometry = mesh.geometry.clone().translate(-origin.x, -origin.y, -origin.z);
    }
    const args = shape === 'convexHull'
      ? [Float32Array.from(mesh.geometry.attributes.position.array, (coordinate) => coordinate * scale)]
      : size;
    const collider = RAPIER.ColliderDesc[shape](...args).setFriction(0.4).setRestitution(0.05);
    if (mainTier) collider.setCollisionGroups(releasedFoodCollisionGroup);
    return [name, collider];
  }));

  const smallPile = { columns: 14, rows: 6, layers: 4, spacing: [0.159, 0.167, 0.17] };
  function addPortion(tray, ingredient, position, rotation) {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y, position.z)
      .setRotation(rotation).setLinearDamping(0.15).setAngularDamping(0.45));
    const collider = world.createCollider(foodColliders[ingredient], body);
    // The scoop query picks up portions without the moving shell shoving the pile.
    if (tray.noSpoonContacts) collider.setCollisionGroups(releasedFoodCollisionGroup);
    const portion = { ingredient, grams: ingredients[ingredient].grams * tray.weightMultiplier, body, collider, tray };
    tray.portions.push(portion);
    portions.push(portion);
    return portion;
  }

  function fill(tray) {
    if (!tray.mix) return;
    const { columns, rows, layers, spacing: [dx, dz, dy], count = columns * rows * layers } = tray.pile ?? smallPile;
    const perLayer = columns * rows;
    const { mixed } = tray;
    const mixedLayers = mixed ? Array.from({ length: layers }, (_, layer) => {
      const start = layer * perLayer;
      const length = Math.min(perLayer, count - start);
      return shuffle(Array.from({ length }, (_, i) => tray.mix[(start + i) % tray.mix.length]));
    }) : [];
    const rotation = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const tilt = new THREE.Euler(0, 0, 0, 'YXZ');
    const stacked = Boolean(tray.mainTier);
    const scattered = mixed || stacked;
    const leafy = tray.pile?.leafy;
    const irregular = tray.pile?.irregular;
    const jitter = leafy || irregular ? 0.85 : 0.30;
    for (let i = 0; i < count; i++) {
      const row = Math.floor(i / columns) % rows;
      const layer = Math.floor(i / perLayer);
      const ingredient = mixed ? mixedLayers[layer][i % perLayer] : tray.mix[0];
      const jitterX = scattered ? (Math.random() - 0.5) * dx * jitter : 0;
      const jitterZ = scattered ? (Math.random() - 0.5) * dz * jitter : Math.sin(i * 12.9) * 0.012;
      const span = leafy ? 0.93 - layer * 0.065 : stacked ? 1 - layer * 0.27 : 1;
      const { x, z } = trayToWorld(tray,
        (i % columns - (columns - 1) / 2) * dx * span + (layer % 2) * 0.04 + jitterX,
        (row - (rows - 1) / 2) * dz * span + jitterZ);
      if (stacked) {
        const yaw = dishYaw + (Math.random() < 0.5 ? Math.PI : 0) + (Math.random() - 0.5) * 0.6;
        rotation.setFromEuler(tilt.set((Math.random() - 0.5) * 0.25, yaw, (Math.random() - 0.5) * 0.25));
      } else if (leafy || irregular) {
        rotation.setFromEuler(tilt.set((Math.random() - 0.5) * 0.85, Math.random() * Math.PI * 2,
          (Math.random() - 0.5) * 0.85));
      } else if (mixed) {
        rotation.setFromAxisAngle(up, Math.random() * Math.PI * 2);
      } else {
        rotation.copy(dishRotation);
      }
      const rise = leafy || irregular ? Math.random() * 0.12 : (i % 3) * 0.013;
      addPortion(tray, ingredient, { x, y: 0.29 + layer * dy + rise, z }, rotation);
    }
  }
  trays.forEach((tray) => { tray.portions = []; fill(tray); });
  for (const tray of trays) {
    for (const [x, z] of tray.garnish?.spots ?? []) {
      park(addPortion(tray, tray.garnish.ingredient,
        { ...trayToWorld(tray, x, z), y: tray.egg.top + 0.069 }, dishRotation));
    }
    if (tray.napaClumps) {
      const toppings = shuffle(Array.from({ length: 48 }, (_, i) => i < 24 ? 'carrot' : 'shiitake'));
      toppings.forEach((ingredient, slot) => {
        const { position, rotation } = napaSprinklePose(tray, slot);
        const portion = addPortion(tray, ingredient, position, rotation);
        portion.sprinkleSlot = slot;
        park(portion);
      });
    }
  }

  const rest = pose(spoonRest.x, spoonRest.y, spoonRest.z, 0, spoonRest.yaw);
  let current = rest;
  let previewYaw = null;
  const rotation = new THREE.Quaternion();
  const angles = new THREE.Euler(0, 0, 0, 'YXZ');
  const spoonPosition = new THREE.Vector3();
  const eggOffset = new THREE.Vector3(0.07, 0.23, 0);
  let phase = 'scoop';
  let motion = [];
  let elapsed = 0;
  let carried = null;
  let nextClump = null;
  const heldPortions = [];
  const scoopCells = new Uint8Array(scoopWidth * scoopDepth * scoopLayers);
  const ingredientsWithoutSpace = new Set();
  const settling = [];

  function applyPose(immediate = false) {
    rotation.setFromEuler(angles.set(0, current.yaw, current.angle));
    if (immediate) {
      spoon.setTranslation(current, true);
      spoon.setRotation(rotation, true);
    }
    spoon.setNextKinematicTranslation(current);
    spoon.setNextKinematicRotation(rotation);
  }

  function park(portion) {
    if (portion.tray.physicalScoop || portion.tray.mainTier) {
      portion.collider.setCollisionGroups(0);
      portion.body.setBodyType(RAPIER.RigidBodyType.Fixed, false);
    }
    portion.body.sleep();
    portion.body.setEnabled(false);
    portion.parked = true;
  }

  function scoopCoordinates(x, z, inverse = false) {
    const angle = scoopAngle() * (inverse ? -1 : 1);
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    return { x: x * cos - z * sin, z: x * sin + z * cos };
  }

  function scoopPath() {
    const target = scoopCoordinates(targetX, targetZ);
    if (scoopSteps % 6 !== 0) {
      const direction = scoopCoordinates(1, 0, true);
      let start = -0.96;
      let end = 0.90;
      for (const [position, velocity, halfSize] of [[targetX, direction.x, 1.49], [targetZ, direction.z, 1.22]]) {
        if (Math.abs(velocity) < 1e-6) continue;
        const a = (-halfSize - position) / velocity;
        const b = (halfSize - position) / velocity;
        start = Math.max(start, Math.min(a, b));
        end = Math.min(end, Math.max(a, b));
      }
      return { start: target.x + start, end: target.x + end, target };
    }
    const across = Math.abs(scoopSteps) % 12 === 6;
    const distance = across ? 1.40 : 1.86;
    const start = across ? THREE.MathUtils.clamp(target.x - 0.72, -1.01, -0.10)
      : THREE.MathUtils.clamp(target.x - 0.96, -1.37, 0.06);
    return { start, end: start + distance, target };
  }

  function activate(tray, { start, end, target }) {
    tray.scoopSettleChecks = 0;
    const reach = ingredients[tray.mix[0]].scoop?.reach ?? 0.245;
    const radius = reach + 0.22;
    for (const portion of tray.portions) {
      if (portion.held || portion.served) continue;
      if (tray.mixed) {
        const { x, y, z } = portion.body.translation();
        const local = worldToTray(tray, x, z);
        // Include the layers above the scoop and some neighboring pieces so the
        // edge of the cut can refill. Leave the rest of the tray parked.
        const lane = scoopCoordinates(local.x, local.z);
        const closestX = THREE.MathUtils.clamp(lane.x, start, end + 0.42);
        if (Math.hypot(lane.x - closestX, lane.z - target.z) > radius) {
          if (!portion.parked && y > 0 && y < 0.68 &&
              Math.abs(local.x) < 1.92 && Math.abs(local.z) < 1.42) park(portion);
          continue;
        }
      }
      if (portion.parked) {
        portion.body.setEnabled(true);
        if (tray.physicalScoop || tray.mainTier) {
          portion.body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
          portion.collider.setCollisionGroups(tray.mainTier ? releasedFoodCollisionGroup : 0xffffffff);
        }
        portion.parked = false;
      }
    }
  }

  // Any portions that left their original tray stay in the physics world.
  const activeTrays = new Set();
  let idleCheck = 0;
  function parkInactiveTrays() {
    for (const tray of activeTrays) {
      if (tray.physicalScoop || tray.mainTier) {
        if (!tray.scoopSettleChecks || --tray.scoopSettleChecks > 0) continue;
        // Keep the pile's contacts intact while it settles, then park it together.
        const airborne = tray.portions.some(portion => !portion.parked && !portion.held && !portion.served &&
          portion.body.translation().y > 0.68 && !portion.body.isSleeping());
        if (airborne && !tray.mainTier) {
          tray.scoopSettleChecks = 1;
          continue;
        }
        for (const portion of tray.portions) {
          if (!portion.parked && !portion.held && !portion.served) park(portion);
        }
        activeTrays.delete(tray);
        continue;
      }
      if (tray === trays[selected] && (!tray.mixed || phase === 'scoop')) continue;
      let waiting = false;
      for (const portion of tray.portions) {
        if (portion.parked || portion.held || portion.served) continue;
        const position = portion.body.translation();
        const local = worldToTray(tray, position.x, position.z);
        if (Math.abs(local.x) >= 1.9 || Math.abs(local.z) >= 1.4 || position.y <= 0) continue;
        if (position.y <= 0.68 || (position.y <= 0.98 && portion.body.isSleeping())) park(portion);
        else waiting = true;
      }
      if (!waiting) activeTrays.delete(tray);
    }
  }

  applyPose(true);
  const plateKey = geometryKey(assets.plate);
  const ingredientKeys = {};
  for (const tray of trays) {
    if (!tray.mix) continue;
    const shapes = tray.mix.map(name => {
      ingredientKeys[name] ??= geometryKey(assets[name]);
      const { shape, size } = ingredients[name];
      return [name, shape, size, ingredientKeys[name]];
    });
    tray.layoutKey = JSON.stringify([scale, plateKey, tray.pile ?? smallPile, shapes]);
    const saved = layouts[tray.name];
    if (saved?.key !== tray.layoutKey || !saved.variants.length) continue;
    tray.layouts = saved.variants;
    for (const portion of tray.portions) park(portion);
  }

  if (trays.some(tray => tray.mix && !tray.layouts)) {
    world.numSolverIterations = 4;
    world.timestep = 1 / 120;
    // Reserve trays sit beyond the table. Catch thin pieces that tunnel through the plate.
    const support = world.createCollider(RAPIER.ColliderDesc.cuboid(100, 0.1, 9).setTranslation(85, -0.1, 0));
    // Return loose leaves that slid over the rim before saving the settled pile.
    for (let i = 0; i < 80; i++) world.step();
    for (const tray of trays) {
      if (tray.layouts || !tray.mix) continue;
      for (const { body } of tray.portions) {
        const position = body.translation();
        const local = worldToTray(tray, position.x, position.z);
        if (position.y > 0 && Math.abs(local.x) < 1.85 && Math.abs(local.z) < 1.35) continue;
        body.setTranslation({ x: tray.x + Math.random() * 1.6 - 0.8, y: 0.48 + Math.random() * 0.25,
          z: tray.z + Math.random() * 2.4 - 1.2 }, true);
        body.setLinvel({ x: 0, y: 0, z: 0 }, true);
        body.setAngvel({ x: 0, y: 0, z: 0 }, true);
      }
    }
    for (let i = 0; i < 35; i++) world.step();
    world.removeCollider(support, false);
  }
  function chooseLayout(tray) {
    const variants = tray.layouts;
    const layout = variants[Math.floor(Math.random() * variants.length)];
    const indexByType = {};
    for (const portion of tray.portions) {
      const name = portion.ingredient;
      const index = indexByType[name] ?? 0;
      const [x, y, z, qx, qy, qz, qw] = layout[name][index];
      indexByType[name] = index + 1;
      portion.initial = { offset: { x, y, z }, rotation: new THREE.Quaternion(qx, qy, qz, qw).normalize() };
    }
  }

  for (const tray of trays) {
    if (tray.layouts) chooseLayout(tray);
  }
  world.timestep = step;
  world.numSolverIterations = 5;
  for (const portion of portions) {
    if (portion.tray.layouts) {
      restorePortion(portion);
      continue;
    }
    const { body } = portion;
    park(portion);
    const position = body.translation();
    portion.initial = { offset: { x: position.x - portion.tray.x, y: position.y, z: position.z - portion.tray.z },
      rotation: body.rotation() };
  }

  function restorePortion(portion) {
    const { body, tray, initial: { offset, rotation } } = portion;
    const placement = portion.sprinkleSlot === undefined ? {
      position: { x: tray.x + offset.x, y: offset.y, z: tray.z + offset.z }, rotation,
    } : napaSprinklePose(tray, portion.sprinkleSlot);
    body.setTranslation(placement.position, true);
    body.setRotation(placement.rotation, true);
    body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    park(portion);
  }

  function returnEscapedFood() {
    for (const tray of activeTrays) {
      if (!tray.physicalScoop) continue;
      for (const portion of tray.portions) {
        if (portion.parked || portion.held || portion.served) continue;
        const { x, y, z } = portion.body.translation();
        const local = worldToTray(tray, x, z);
        if (y < -0.1 || Math.abs(local.x) > 1.98 || Math.abs(local.z) > 1.48) restorePortion(portion);
      }
    }
  }

  function select(index, x = trays[index].x, z = trays[index].z) {
    selected = index;
    scoopEmpty = false;
    previewYaw = dishYaw + scoopAngle();
    const tray = trays[index];
    const local = worldToTray(tray, x, z);
    targetX = THREE.MathUtils.clamp(local.x, -1.20, 1.20);
    const reach = tray.egg || tray.pile ? 0.90 : 0.64;
    targetZ = THREE.MathUtils.clamp(local.z, -reach, reach);
    return { ...trayToWorld(tray, targetX, targetZ), y: (tray.egg?.top ?? 0.42) + 0.06 };
  }

  function trayFood(portion, tray) {
    if (portion.held || portion.served) return null;
    const position = portion.body.translation();
    const local = worldToTray(tray, position.x, position.z);
    return position.y > 0 && position.y < 1.02 && Math.abs(local.x) < 1.97 && Math.abs(local.z) < 1.48
      ? local : null;
  }

  function alignScoop(tray) {
    const reach = ingredients[tray.mix[0]].scoop?.reach ?? 0.245;
    const { start, end, target } = scoopPath();
    let nearest;
    let distance = Infinity;
    for (const portion of tray.portions) {
      const local = trayFood(portion, tray);
      if (!local) continue;
      const lane = scoopCoordinates(local.x, local.z);
      if (!scoopEmpty && lane.x >= start + 0.21 && lane.x <= end + 0.36 && Math.abs(lane.z - target.z) <= reach) return true;
      const gap = Math.hypot(local.x - targetX, local.z - targetZ);
      if (gap < distance) {
        nearest = local;
        distance = gap;
      }
    }
    if (!nearest) return false;
    const aim = scoopCoordinates(nearest.x, nearest.z);
    const adjusted = scoopCoordinates(aim.x - 0.25, aim.z, true);
    targetX = THREE.MathUtils.clamp(adjusted.x, -1.20, 1.20);
    targetZ = THREE.MathUtils.clamp(adjusted.z, -1.18, 1.18);
    return true;
  }

  function alignEggCut(egg) {
    const cutY = Math.max(0.055, egg.top - 0.34);
    const hasBite = (x, z) => egg.sweep(x, cutY, z, -0.10, false, scoopAngle());
    if (hasBite(targetX, targetZ)) return true;
    let best;
    for (let x = -1.50; x <= 1.51; x += 0.30) {
      for (let z = -1.05; z <= 1.06; z += 0.30) {
        const distance = Math.hypot(x - targetX, z - targetZ);
        if ((!best || distance < best.distance) && hasBite(x, z)) best = { x, z, distance };
      }
    }
    if (!best) return false;
    targetX = best.x;
    targetZ = best.z;
    return true;
  }

  function alignNapaCut(tray) {
    nextClump = null;
    let best = Infinity;
    for (const clump of tray.napaClumps) {
      if (clump.removed) continue;
      const distance = Math.hypot(clump.x - targetX, clump.z - targetZ);
      if (distance < best) {
        nextClump = clump;
        best = distance;
      }
    }
    if (!nextClump) return false;
    targetX = nextClump.x;
    targetZ = nextClump.z;
    return true;
  }

  function measureServingSpot(x, z) {
    const originY = Math.max(3.5, stackHeight + 1.8);
    const spot = { x, z, height: 0 };
    for (const [sx, sz] of surfaceSamples) {
      const ray = new RAPIER.Ray({ x: x + sx, y: originY, z: z + sz }, downward);
      const hit = world.castRay(ray, originY, true, undefined, releasedFoodCollisionGroup, undefined, spoon);
      if (hit) spot.height = Math.max(spot.height, originY - hit.timeOfImpact);
    }
    return spot;
  }

  function chooseServingSpot() {
    let best;
    for (const [dx, dz] of servingSpots) {
      const spot = measureServingSpot(paperDish.x + dx, paperDish.z + dz);
      if (!best || spot.height < best.height) best = spot;
    }
    return best;
  }

  function aimAtPaper(ray) {
    if (phase !== 'pour' || motion.length) return false;
    const hit = world.castRay(new RAPIER.Ray(ray.origin, ray.direction), 100, true,
      undefined, releasedFoodCollisionGroup, undefined, spoon, (collider) => {
        const body = collider.parent();
        return body && (body.handle === paperBody.handle || inDish(body.translation()));
      });
    if (!hit) return false;
    const position = ray.at(hit.timeOfImpact, new THREE.Vector3());
    manualPlacement = {
      x: THREE.MathUtils.clamp(position.x, paperDish.x - 0.66, paperDish.x + 0.66),
      z: THREE.MathUtils.clamp(position.z, paperDish.z - 0.53, paperDish.z + 0.53),
      yaw: pourHeading(),
    };
    servingSpot = measureServingSpot(manualPlacement.x, manualPlacement.z);
    return true;
  }

  function rotatePlacement(direction) {
    if (phase !== 'pour' || motion.length) return;
    manualPlacement ??= { x: servingSpot.x, z: servingSpot.z, yaw: pourHeading() };
    manualPlacement.yaw = THREE.MathUtils.euclideanModulo(manualPlacement.yaw + direction * Math.PI / 12 + Math.PI,
      Math.PI * 2) - Math.PI;
    previewYaw = manualPlacement.yaw;
  }

  function rotateScoop(direction) {
    if (phase !== 'scoop' || motion.length) return;
    scoopSteps = THREE.MathUtils.euclideanModulo(scoopSteps + direction + 12, 24) - 12;
    previewYaw = dishYaw + scoopAngle();
  }

  function yawDelta(from, to) {
    return THREE.MathUtils.euclideanModulo(to - from + Math.PI, Math.PI * 2) - Math.PI;
  }

  function turnPreview() {
    const gap = yawDelta(current.yaw, previewYaw);
    const finished = Math.abs(gap) < 0.004;
    current = { ...current, yaw: current.yaw + gap * (finished ? 1 : Math.min(1, step * 16)) };
    applyPose();
    if (finished) previewYaw = null;
  }

  function action() {
    if (motion.length) return;
    const tray = trays[selected];
    if (phase === 'scoop') {
      scoopContacted = false;
      scoopFoodHandles.clear();
      for (const portion of tray.portions) {
        if (!portion.served && !portion.held) scoopFoodHandles.add(portion.collider.handle);
      }
      scoopCells.fill(0);
      ingredientsWithoutSpace.clear();
      if (tray.empty) return;
      const cutReady = !tray.egg || (tray.napaClumps ? alignNapaCut(tray) : alignEggCut(tray.egg));
      if ((tray.mix && !alignScoop(tray) && !tray.sauceGrams) || !cutReady) {
        scoopEmpty = true;
        return;
      }
      scoopEmpty = false;
    } else {
      servingSpot = manualPlacement ? measureServingSpot(manualPlacement.x, manualPlacement.z) : chooseServingSpot();
      releaseDelay = 0;
      pourReleased = false;
      servingId++;
      fadeElapsed = 0;
    }
    const path = scoopPath();
    const scoopYaw = dishYaw + scoopAngle();
    const atTray = (distance, height, angle = 0) => {
      const local = scoopCoordinates(distance, path.target.z, true);
      const { x, z } = trayToWorld(tray, local.x, local.z);
      return pose(x, height, z, angle, scoopYaw);
    };
    const { start: startX, end: endX } = path;
    if (phase === 'scoop' && tray.mix) {
      parkInactiveTrays();
      activate(tray, path);
      activeTrays.add(tray);
    }
    const scoopContacts = phase === 'scoop' ? spoonCollisionGroup : 0;
    spoonBowl.setCollisionGroups(tray.simplifiedSpoon ? scoopContacts : 0);
    for (const collider of spoonShell) collider.setCollisionGroups(tray.simplifiedSpoon ? 0 : scoopContacts);
    const pourHeight = Math.max(0.64, servingSpot.height + 0.54);
    const travelHeight = Math.max(1.63, pourHeight + 0.38, stackHeight + 0.55);
    const pourYaw = pourHeading();
    const pourX = servingSpot.x - Math.cos(pourYaw) * 0.18;
    const pourZ = servingSpot.z + Math.sin(pourYaw) * 0.18;
    const stageLift = [0.27, pose(current.x, travelHeight, current.z, current.angle, current.yaw)];
    const pourHold = Math.max(0.66, heldPortions.length * 0.072 + (carried ? 0.14 : 0));
    const sequence = {
      scoop: [
        stageLift,
        [0.66, atTray(startX, travelHeight)],
        [0.57, atTray(startX, 0.035, -0.26)],
        [1.02, atTray(endX, 0.025, -0.23), 'sweep'],
        [0.61, atTray(endX + 0.06, travelHeight, 0.12)],
      ],
      pour: [
        [0.91, pose(pourX, travelHeight, pourZ, 0.12, pourYaw)],
        [0.27, pose(pourX, pourHeight + 0.12, pourZ, 0.12, pourYaw)],
        [0.56, pose(pourX, pourHeight, pourZ, pourAngle, pourYaw), 'release'],
        [pourHold, pose(pourX, pourHeight, pourZ, pourAngle, pourYaw), 'release'],
      ],
    };
    if (tray.physicalScoop) {
      sequence.scoop = [
        stageLift,
        [0.66, atTray(startX, travelHeight)],
        [0.64, atTray(startX, 0.035 - scoopDepthOffset, -0.24)],
        [1.13, atTray(endX - 0.12, 0.032 - scoopDepthOffset, -0.22)],
        [0.35, atTray(endX, 0.16, 0.11)],
        [0.54, atTray(endX, 0.61, 0.08)],
        [0.25, atTray(endX, 0.61, 0.08), 'collectPhysicalScoop'],
        [0.40, atTray(endX, travelHeight, 0.12)],
      ];
    }
    if (tray.egg) {
      const cutY = Math.max(0.055, tray.egg.top - 0.34);
      sequence.scoop = [
        stageLift,
        [0.66, atTray(path.target.x - 0.12, travelHeight)],
        [0.54, atTray(path.target.x - 0.12, cutY, -0.24)],
        [0.61, atTray(path.target.x + 0.13, cutY, 0.04), 'cut'],
        [0.61, atTray(path.target.x + 0.22, travelHeight, 0.12)],
      ];
    }
    previewYaw = null;
    motion = sequence[phase].map(([duration, target, task], i, frames) => ({
      duration, target, task, start: i ? frames[i - 1][1] : current,
    }));
    elapsed = 0;
  }

  function locateCarried(piece) {
    piece.position.copy(eggOffset).applyQuaternion(rotation).add(spoonPosition.set(current.x, current.y, current.z));
    piece.rotation.copy(rotation);
  }

  const inverse = new THREE.Quaternion();
  const foodPosition = new THREE.Vector3();

  function notifyScoopContact() {
    if (scoopContacted || phase !== 'scoop' || !motion.length) return;
    scoopContacted = true;
    scoopContactCount++;
  }

  function carryPortion(portion, start, offset, packedYaw = null) {
    notifyScoopContact();
    portion.held = true;
    // Suppress contacts while carried without removing the collider's mass.
    portion.collider.setCollisionGroups(0);
    portion.body.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    if (portion.parked) {
      portion.body.setEnabled(true);
      portion.parked = false;
    }
    heldPortions.push({ portion, offset, packedYaw, start: start.clone(), progress: 0,
      startRotation: portion.tray.mainTier ? new THREE.Quaternion().copy(portion.body.rotation()) : null });
  }

  function collectPhysicalScoop(tray) {
    spoonPosition.set(current.x, current.y, current.z);
    inverse.copy(rotation).invert();
    const candidates = new Map();
    const supported = new Set();
    for (const portion of tray.portions) {
      if (portion.parked || portion.held || portion.served) continue;
      foodPosition.copy(portion.body.translation()).sub(spoonPosition).applyQuaternion(inverse);
      const { x, y, z } = foodPosition;
      if (y < -0.10) continue;
      candidates.set(portion.collider.handle, portion);
      if (y <= 0.33 && ((x - 0.05) / 0.51) ** 2 + (z / 0.405) ** 2 <= 1) supported.add(portion);
    }
    // Follow the resting pile upwards before disabling any of its contacts.
    function addSupportedFood(collider, minY) {
      world.contactPairsWith(collider, other => {
        const portion = candidates.get(other.handle);
        if (!portion || supported.has(portion) || portion.body.translation().y < minY) return;
        world.contactPair(collider, other, manifold => {
          for (let i = 0; i < manifold.numContacts(); i++) {
            if (manifold.contactDist(i) <= 0.01) {
              supported.add(portion);
              break;
            }
          }
        });
      });
    }
    const colliders = tray.simplifiedSpoon ? [spoonBowl] : spoonShell;
    for (const collider of colliders) addSupportedFood(collider, current.y);
    for (const portion of supported) addSupportedFood(portion.collider, portion.body.translation().y);
    for (const portion of supported) {
      foodPosition.copy(portion.body.translation()).sub(spoonPosition).applyQuaternion(inverse);
      const relativeRotation = new THREE.Quaternion().copy(portion.body.rotation()).premultiply(inverse);
      carryPortion(portion, foodPosition, foodPosition.clone());
      heldPortions.at(-1).relativeRotation = relativeRotation;
    }
    for (const collider of colliders) collider.setCollisionGroups(0);
    tray.scoopSettleChecks = 2;
  }

  function findScoopSpace(ingredient) {
    const size = foodDimensions[ingredient];
    const turned = size.z > size.x;
    const width = THREE.MathUtils.clamp(Math.ceil(Math.max(size.x, size.z) / scoopCell), 1, scoopWidth);
    const depth = THREE.MathUtils.clamp(Math.ceil(Math.min(size.x, size.z) / scoopCell), 1, scoopDepth);
    const layers = THREE.MathUtils.clamp(Math.ceil(size.y / scoopCell), 1, scoopLayers);
    const floret = ingredients[ingredient].floretPacking;
    const footprint = [];
    for (let dy = 0; dy < layers; dy++) {
      for (let dz = 0; dz < depth; dz++) {
        for (let dx = 0; dx < width; dx++) {
          const x = (dx + 0.5) / width;
          const y = (dy + 0.5) / layers - 0.5;
          const z = (dz + 0.5) / depth - 0.5;
          const crown = ((x - 0.68) / 0.42) ** 2 + (y / 0.51) ** 2 + (z / 0.54) ** 2 <= 1;
          const stem = x <= 0.66 && Math.abs(y) <= 0.20 && Math.abs(z) <= 0.20;
          if (!floret || crown || stem) footprint.push([dx, dy, dz]);
        }
      }
    }
    for (let y = 0; y <= scoopLayers - layers; y++) {
      for (let z = 0; z <= scoopDepth - depth; z++) {
        for (let x = 0; x <= scoopWidth - width; x++) {
          for (const flip of floret ? [true, false] : [false]) {
            const cells = footprint.map(([dx, dy, dz]) => x + (flip ? width - 1 - dx : dx) +
              scoopWidth * (z + (flip ? depth - 1 - dz : dz) + scoopDepth * (y + dy)));
            if (cells.some((cell) => scoopCells[cell])) continue;
            cells.forEach((cell) => { scoopCells[cell] = 1; });
            return {
              offset: new THREE.Vector3(0.04 + (x + width / 2 - scoopWidth / 2) * scoopCell,
                0.05 + (y + layers / 2) * scoopCell, (z + depth / 2 - scoopDepth / 2) * scoopCell),
              yaw: (turned ? Math.PI / 2 : 0) + (flip ? Math.PI : 0),
            };
          }
        }
      }
    }
    return null;
  }

  function collectGarnish(tray, cut) {
    spoonPosition.set(current.x, current.y, current.z);
    inverse.copy(rotation).invert();
    for (const portion of tray.portions) {
      if (!portion.parked) continue;
      const position = portion.body.translation();
      const { x, z } = worldToTray(tray, position.x, position.z);
      if (!cut.removedSurfaceAt(x, z)) continue;
      foodPosition.copy(position).sub(spoonPosition).applyQuaternion(inverse);
      const offset = new THREE.Vector3(THREE.MathUtils.clamp(foodPosition.x, -0.16, 0.28),
        0.44, THREE.MathUtils.clamp(foodPosition.z, -0.19, 0.19));
      carryPortion(portion, foodPosition, offset);
    }
  }

  function gatherPortions(tray, progress) {
    const profile = ingredients[tray.mix?.[0]]?.scoop;
    if ((tray.mainTier && heldPortions.length) || (!tray.mainTier && scoopCells.every(Boolean))) return;
    spoonPosition.set(current.x, current.y, current.z);
    inverse.copy(rotation).invert();
    for (const portion of tray.portions) {
      if (portion.parked || portion.held || portion.served) continue;
      if (ingredientsWithoutSpace.has(portion.ingredient)) continue;
      if (profile?.first && !heldPortions.length && progress < 0.85 && portion.ingredient !== profile.first) continue;
      foodPosition.copy(portion.body.translation()).sub(spoonPosition).applyQuaternion(inverse);
      const reach = profile?.reach ?? 0.245;
      const large = Boolean(profile);
      const maxHeight = profile?.maxHeight ?? (large ? 0.45 : 0.31);
      if (foodPosition.x < (large ? 0.06 : 0.23) || foodPosition.x > reach + 0.22 ||
          foodPosition.y < -0.035 || foodPosition.y > maxHeight || Math.abs(foodPosition.z) > reach) continue;
      if (tray.mainTier) {
        carryPortion(portion, foodPosition, new THREE.Vector3(...profile.offset));
        return;
      }
      const space = findScoopSpace(portion.ingredient);
      if (!space) {
        ingredientsWithoutSpace.add(portion.ingredient);
        continue;
      }
      carryPortion(portion, foodPosition, space.offset, space.yaw);
    }
  }

  const holdingRotation = new THREE.Quaternion();
  const vertical = new THREE.Vector3(0, 1, 0);
  const placementTurn = new THREE.Quaternion();
  function moveHeldPortions() {
    for (const item of heldPortions) {
      item.progress = Math.min(1, item.progress + step * 11);
      foodPosition.copy(item.start).lerp(item.offset, item.progress).applyQuaternion(rotation)
        .add(spoonPosition.set(current.x, current.y, current.z));
      item.portion.body.setNextKinematicTranslation(foodPosition);
      if (item.relativeRotation) {
        item.portion.body.setNextKinematicRotation(holdingRotation.copy(rotation).multiply(item.relativeRotation));
      } else if (item.packedYaw !== null) {
        holdingRotation.setFromAxisAngle(vertical, current.yaw + item.packedYaw);
        item.portion.body.setNextKinematicRotation(holdingRotation);
      } else if (item.startRotation) {
        const turn = manualPlacement ? current.yaw - (dishYaw + scoopAngle()) : 0;
        holdingRotation.copy(item.startRotation).premultiply(placementTurn.setFromAxisAngle(vertical, turn));
        item.portion.body.setNextKinematicRotation(holdingRotation);
      }
    }
  }

  function clearLandingPosition(position, orientation, shape) {
    const width = manualPlacement ? 0.73 : 0.59;
    const depth = manualPlacement ? 0.60 : 0.48;
    const x = THREE.MathUtils.clamp(position.x, paperDish.x - width, paperDish.x + width);
    const z = THREE.MathUtils.clamp(position.z, paperDish.z - depth, paperDish.z + depth);
    const startY = Math.max(3.5, position.y + 0.3, stackHeight + 1.8);
    const hit = world.castShape({ x, y: startY, z }, orientation, downward, shape, 0, startY, true,
      undefined, releasedFoodCollisionGroup, undefined, spoon);
    const base = hit ? startY - hit.time_of_impact : 0;
    return { x, y: THREE.MathUtils.clamp(position.y, base + 0.035, base + 0.10), z };
  }

  function beginSettling(body, collider, isMain = false) {
    body.setLinearDamping(2.8);
    body.setAngularDamping(5.0);
    body.setLinvel({ x: 0, y: -0.10, z: 0 }, true);
    body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    stackHeight = Math.max(stackHeight, body.translation().y + 0.4);
    settling.push({ body, collider, isMain, quiet: 0, age: 0 });
  }

  function stabilizeStack() {
    for (let i = settling.length - 1; i >= 0; i--) {
      const item = settling[i];
      const { body, collider } = item;
      item.age += step;
      const position = body.translation();
      if (!inDish(position)) {
        if (item.age > 0.6) settling.splice(i, 1);
        continue;
      }
      const linear = body.linvel();
      const angular = body.angvel();
      const slow = Math.hypot(linear.x, linear.y, linear.z) < 0.36 &&
        Math.hypot(angular.x, angular.y, angular.z) < 1.6;
      let supported = false;
      if (slow || item.isMain) {
        world.contactPairsWith(collider, (other) => {
          const support = other.parent();
          if (supported || !support?.isFixed() || support.translation().y > position.y + 0.05) return;
          world.contactPair(collider, other, (manifold) => {
            if (manifold.numSolverContacts() > 0 && (!item.isMain || Math.abs(manifold.normal().y) > 0.4)) {
              supported = true;
            }
          });
        });
      }
      item.quiet = supported ? item.quiet + step : 0;
      if (supported && (item.isMain || item.quiet >= 0.13)) {
        // An established layer becomes a solid support for subsequent drops.
        body.setBodyType(RAPIER.RigidBodyType.Fixed, true);
        stackHeight = Math.max(stackHeight, position.y + 0.4);
        settling.splice(i, 1);
      }
    }
  }

  function releasePortion() {
    const item = heldPortions.shift();
    if (!item) return;
    const { portion } = item;
    const { body, collider } = portion;
    const position = body.translation();
    const orientation = new THREE.Quaternion().copy(body.rotation());
    if (manualPlacement) {
      placementTurn.setFromAxisAngle(vertical, manualPlacement.yaw);
      const spread = item.startRotation ? foodPosition.set(0, 0, 0) :
        foodPosition.set((item.offset.x - 0.04) * 0.7, 0, item.offset.z * 0.7).applyQuaternion(placementTurn);
      position.x = servingSpot.x + spread.x;
      position.z = servingSpot.z + spread.z;
      if (!item.startRotation && item.packedYaw === null && !item.relativeRotation) orientation.premultiply(placementTurn);
    }
    const landing = clearLandingPosition(position, orientation, collider.shape);
    portion.held = false;
    portion.served = true;
    portion.servingId = servingId;
    body.setTranslation(landing, true);
    body.setRotation(orientation, true);
    body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    body.enableCcd(true);
    collider.setCollisionGroups(releasedFoodCollisionGroup);
    body.recomputeMassPropertiesFromColliders();
    beginSettling(body, collider, Boolean(ingredients[portion.ingredient].mainTier));
  }

  function releaseEgg() {
    if (!carried) return;
    const piece = carried;
    locateCarried(piece);
    if (manualPlacement) {
      piece.position.x = servingSpot.x;
      piece.position.z = servingSpot.z;
      piece.rotation.setFromAxisAngle(vertical, manualPlacement.yaw);
    }
    const collider = piece.napaClump ? RAPIER.ColliderDesc.cuboid(0.36, 0.10, 0.35)
      : RAPIER.ColliderDesc.convexHull(piece.geometry.attributes.position.array);
    if (!collider) return;
    const { x, y, z } = clearLandingPosition(piece.position, piece.rotation, collider.shape);
    piece.servingId = servingId;
    piece.body = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(x, y, z).setRotation(piece.rotation).setCcdEnabled(true));
    // Prevent a piece resting against the scoop shell from being launched on release.
    const solid = world.createCollider(collider.setFriction(0.55).setRestitution(0.02)
      .setCollisionGroups(releasedFoodCollisionGroup), piece.body);
    beginSettling(piece.body, solid);
    carried = null;
  }

  function pourSauce() {
    if (sauceInSpoon <= 0) return;
    const grams = Math.min(sauceInSpoon, 100 * step);
    const { x, z, height } = servingSpot;
    const kind = trays[selected].sauce.kind;
    let puddle = saucePuddles.find((entry) => entry.servingId === servingId && entry.x === x && entry.z === z && entry.tray === trays[selected]);
    if (!puddle) {
      puddle = { x, z, kind, servingId, tray: trays[selected], grams: 0 };
      saucePuddles.push(puddle);
    }
    sauceInSpoon -= grams;
    puddle.grams += grams;
    sauceStream = { x, y: Math.max(0.045, height), z, kind };
  }

  function tick() {
    sauceStream = null;
    if (motion.length) {
      const { duration, target, start, task } = motion[0];
      elapsed += step;
      const t = Math.min(elapsed / duration, 1);
      const weight = t * t * (3 - 2 * t);
      const lerp = (key) => THREE.MathUtils.lerp(start[key], target[key], weight);
      current = pose(lerp('x'), lerp('y'), lerp('z'), lerp('angle'), start.yaw + yawDelta(start.yaw, target.yaw) * weight);
      applyPose();
      const tray = trays[selected];
      if (task === 'sweep') gatherPortions(tray, t);
      if (task === 'cut') {
        const local = worldToTray(tray, current.x, current.z);
        if (tray.egg.sweep(local.x, current.y, local.z, current.angle, true, scoopAngle())) notifyScoopContact();
      }
      if (task === 'release' && current.angle <= releaseAngle) {
        // Notify the view once, exactly when food first starts leaving the spoon.
        if (!pourReleased && (carried || heldPortions.length || sauceInSpoon > 0)) {
          pourReleased = true;
          pourReleaseCount++;
        }
        releaseDelay = Math.max(0, releaseDelay - step);
        if (carried) {
          releaseEgg();
          releaseDelay = 0.13;
        }
        if (releaseDelay === 0 && heldPortions.length) {
          releasePortion();
          releaseDelay = 0.065;
        }
        pourSauce();
        if (!heldPortions.length && !carried && !sauceInSpoon && !sauceStream) {
          fadeElapsed += step;
        }
      }
      // Keep the final pour pose until the last portion has left and the fade finishes.
      const fading = phase === 'pour' && motion.length === 1 && fadeElapsed < fadeDuration;
      if (t === 1 && !fading) {
        if (task === 'collectPhysicalScoop') collectPhysicalScoop(tray);
        if (task === 'sweep' && tray.mainTier) tray.scoopSettleChecks = 2;
        if ((task === 'sweep' || task === 'collectPhysicalScoop') && tray.sauceGrams > 0) {
          notifyScoopContact();
          sauceInSpoon = Math.min(tray.sauceGrams, tray.sauce.perScoop);
          tray.sauceGrams -= sauceInSpoon;
        }
        if (task === 'cut') {
          const cut = tray.egg.detach();
          if (cut) {
            collectGarnish(tray, cut);
            const napaClump = tray.napaClumps ? nextClump : null;
            if (napaClump) napaClump.removed = true;
            carried = { tray, geometry: cut.geometry, grams: (napaClump ? napaServingGrams : cut.grams) * tray.weightMultiplier, position: new THREE.Vector3(),
              rotation: new THREE.Quaternion(), body: null, napaClump };
            cutPieces.push(carried);
          }
        }
        motion.shift();
        elapsed = 0;
        if (!motion.length) {
          if (phase === 'pour') {
            current = { ...rest, yaw: current.yaw };
            applyPose(true);
            phase = 'scoop';
            manualPlacement = null;
            servingSpot = chooseServingSpot();
          } else if (heldPortions.length || carried || sauceInSpoon > 0) {
            phase = 'pour';
            servingSpot = chooseServingSpot();
            previewYaw = pourHeading();
          } else {
            scoopEmpty = true;
          }
        }
      }
    } else if (previewYaw !== null) turnPreview();
    if (carried) locateCarried(carried);
    moveHeldPortions();
    world.step();
    // Physical scooping starts sounding at first food contact, not at later pickup.
    if (phase === 'scoop' && motion.length && !scoopContacted && trays[selected].physicalScoop) {
      const colliders = trays[selected].simplifiedSpoon ? [spoonBowl] : spoonShell;
      for (const collider of colliders) {
        if (scoopContacted) break;
        world.contactPairsWith(collider, other => {
          if (scoopContacted || !scoopFoodHandles.has(other.handle)) return;
          world.contactPair(collider, other, manifold => {
            for (let i = 0; i < manifold.numContacts(); i++) {
              if (manifold.contactDist(i) <= 0.01) { notifyScoopContact(); break; }
            }
          });
        });
      }
    }
    returnEscapedFood();
    if (settling.length) stabilizeStack();
    if (++idleCheck >= 30) {
      parkInactiveTrays();
      idleCheck = 0;
    }
  }

  function inDish(position) {
    const { x, z } = worldToTray(paperDish, position.x, position.z);
    return (x / 1.05) ** 2 + (z / 1.25) ** 2 < 1 && position.y > 0;
  }

  function nextMenu() {
    const sides = trays.filter((tray) => !tray.empty && !tray.mainTier && !tray.offstage);
    const positions = shuffle(sides.map(({ x, z }) => ({ x, z })));
    if (sides.every((tray, i) => tray.x === positions[i].x && tray.z === positions[i].z)) {
      positions.push(positions.shift());
    }
    sides.forEach((tray, i) => Object.assign(tray, positions[i]));

    const groups = new Set(trays.filter((tray) => tray.offstage).map((tray) => tray.rotationGroup ?? tray.mainTier));
    for (const group of groups) {
      const members = trays.filter((tray) => (tray.rotationGroup ?? tray.mainTier) === group);
      const shown = shuffle(members.filter((tray) => !tray.offstage));
      const reserves = shuffle(members.filter((tray) => tray.offstage));
      const swaps = group === 2 ? Math.min(shown.length, reserves.length) : 1;
      for (let i = 0; i < swaps; i++) {
        const outgoing = shown[i];
        const incoming = reserves[i];
        const reserve = { x: incoming.x, z: incoming.z };
        Object.assign(incoming, { x: outgoing.x, z: outgoing.z, offstage: false });
        Object.assign(outgoing, { ...reserve, offstage: true });
      }
    }
    for (const tray of trays) {
      if (tray.layouts && !tray.offstage) chooseLayout(tray);
    }
    game.reset();
  }

  const game = {
    trays, portions, cutPieces, saucePuddles, spoon, action, tick, select, nextMenu, aimAtPaper, rotatePlacement, rotateScoop,
    get scoopAim() {
      const tray = trays[selected];
      return { ...trayToWorld(tray, targetX, targetZ), height: tray.egg?.top ?? 0.42, yaw: dishYaw + scoopAngle() };
    },
    get selected() { return selected; },
    get phase() { return phase; },
    get moving() { return motion.length > 0; },
    get pourReleaseCount() { return pourReleaseCount; },
    get scoopContactCount() { return scoopContactCount; },
    get spoonOpacity() {
      if (!motion.length) return phase === 'pour' ? 1 : 0;
      if (phase === 'scoop') return 1;
      return 1 - THREE.MathUtils.smoothstep(fadeElapsed, 0, fadeDuration);
    },
    get stackHeight() { return stackHeight; },
    get scoopEmpty() { return scoopEmpty; },
    get sauceInSpoon() { return sauceInSpoon; },
    get sauceKind() { return trays[selected].sauce?.kind; },
    get sauceStream() { return sauceStream; },
    get placement() { return { ...servingSpot, yaw: pourHeading(), manual: Boolean(manualPlacement) }; },
    checkout() {
      const servings = new Set(saucePuddles.map(puddle => puddle.servingId));
      const dishes = new Map();
      function recordDish(name, order) {
        dishes.set(name, Math.min(dishes.get(name) ?? Infinity, order));
      }
      for (const puddle of saucePuddles) recordDish(puddle.tray.name, puddle.servingId);
      let sideGrams = saucePuddles.reduce((sum, puddle) => sum + puddle.grams * puddle.tray.weightMultiplier, 0);
      let starchGrams = 0;
      let vegetableGrams = 0;
      let proteinFoodGrams = 0;
      let mainGrams = 0;
      let mainCount = 0;
      let secondMainCount = 0;
      for (const portion of portions) {
        if (portion.parked || portion.held || !inDish(portion.body.translation())) continue;
        recordDish(portion.tray.name, portion.servingId);
        servings.add(portion.servingId);
        const { mainTier, file } = ingredients[portion.ingredient];
        const category = file.split('/')[0];
        if (category === 'Carb') starchGrams += portion.grams;
        if (category === 'Veg') vegetableGrams += portion.grams;
        if (['Meat', 'Fish', 'Egg'].includes(category)) proteinFoodGrams += portion.grams;
        if (mainTier) {
          if (mainTier === 2) secondMainCount++;
          else mainCount++;
          mainGrams += portion.grams;
        } else {
          sideGrams += portion.grams;
        }
      }
      for (const piece of cutPieces) {
        if (!piece.body || !inDish(piece.body.translation())) continue;
        recordDish(piece.tray.name, piece.servingId);
        servings.add(piece.servingId);
        sideGrams += piece.grams;
        if (piece.napaClump) vegetableGrams += piece.grams;
        else proteinFoodGrams += piece.grams;
      }
      return { servingCount: servings.size, dishes: [...dishes].sort((a, b) => a[1] - b[1]).map(([name]) => name), totalGrams: sideGrams + mainGrams, sideGrams, mainCount, secondMainCount, vegetableGrams, proteinFoodGrams, starchGrams };
    },
    reset() {
      servingId = 0;
      scoopSteps = 0;
      previewYaw = null;
      motion = [];
      phase = 'scoop';
      stackHeight = 0;
      settling.length = 0;
      servingSpot = { x: paperDish.x, z: paperDish.z, height: 0 };
      manualPlacement = null;
      current = rest;
      carried = null;
      nextClump = null;
      sauceInSpoon = 0;
      sauceStream = null;
      saucePuddles.length = 0;
      heldPortions.length = 0;
      activeTrays.clear();
      idleCheck = 0;
      select(firstStation);
      applyPose(true);
      for (const tray of trays) {
        tray.egg?.reset();
        arrangeNapaClumps(tray);
        tray.sauceGrams = tray.sauce?.grams ?? 0;
      }
      for (const piece of cutPieces) {
        if (piece.body) world.removeRigidBody(piece.body);
        piece.geometry.dispose();
      }
      cutPieces.length = 0;
      portions.forEach((portion) => {
        const { body, collider } = portion;
        portion.held = false;
        portion.served = false;
        body.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
        body.setLinearDamping(0.15);
        body.setAngularDamping(0.45);
        body.enableCcd(false);
        collider.setCollisionGroups(portion.tray.mainTier || portion.tray.noSpoonContacts
          ? releasedFoodCollisionGroup : 0xffffffff);
        restorePortion(portion);
      });
      world.step();
    },
  };
  return game;
}
