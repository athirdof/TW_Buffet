import * as THREE from 'three';
import { dishYaw, scale } from './buffet-layout.js';

export function createSauceView(game, models, scene, spoon, trayGroups, paperView) {
  function transparency(kind, material) {
    const translucent = kind === 'brown' || kind === 'napa';
    const opacity = translucent ? 0.6 : material.opacity;
    const transparent = translucent || material.transparent;
    return { opacity, transparent, depthWrite: transparent ? false : material.depthWrite };
  }
  const trays = game.trays.filter((tray) => tray.sauce).map((tray) => {
    const model = models[tray.sauce.kind];
    const top = new THREE.Box3().setFromObject(model).max.y * scale;
    const drop = THREE.MathUtils.clamp(top - 0.04, 0, 0.225);
    const surface = new THREE.Group();
    surface.add(model.clone());
    surface.rotation.y = dishYaw;
    surface.traverse((mesh) => {
      if (!mesh.isMesh) return;
      mesh.receiveShadow = true;
      mesh.material = mesh.material.clone();
      Object.assign(mesh.material, transparency(tray.sauce.kind, mesh.material));
    });
    trayGroups.get(tray).add(surface);
    return { tray, surface, drop };
  });

  const materials = Object.fromEntries(Object.entries(models).map(([kind, model]) => {
    const tint = new THREE.Color();
    let alpha = {};
    model.traverse((mesh) => {
      if (!mesh.isMesh) return;
      alpha = transparency(kind, mesh.material);
      const colors = mesh.geometry.getAttribute('color');
      if (colors) tint.fromBufferAttribute(colors, 0);
      if (mesh.material.color) tint.multiply(mesh.material.color);
    });
    return [kind, new THREE.MeshStandardMaterial({ color: tint, roughness: 0.38, side: THREE.DoubleSide, ...alpha })];
  }));
  const defaultMaterial = Object.values(materials)[0];
  const surfaceGeometry = new THREE.CircleGeometry(1, 32);
  const onSpoon = new THREE.Mesh(surfaceGeometry, defaultMaterial);
  onSpoon.position.set(0.006, 0.007, 0);
  onSpoon.rotation.x = -Math.PI / 2;
  spoon.add(onSpoon);

  const stream = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.027, 1, 10), defaultMaterial);
  scene.add(stream);
  const lip = new THREE.Vector3();
  const landing = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const puddles = new Map();

  return function renderSauce() {
    for (const { tray, surface, drop } of trays) {
      const fraction = tray.sauceGrams / tray.sauce.grams;
      const width = scale * THREE.MathUtils.lerp(0.93, 1, fraction);
      surface.position.set(tray.x, -drop * (1 - fraction), tray.z);
      surface.scale.set(width, scale, width);
      surface.visible = !tray.offstage && fraction > 0.001;
    }

    const spoonGrams = game.sauceInSpoon;
    onSpoon.visible = spoonGrams > 0.01;
    if (onSpoon.visible) onSpoon.material = materials[game.sauceKind];
    const fill = Math.min(1, spoonGrams / 12);
    onSpoon.scale.set(0.045 * Math.sqrt(fill), 0.035 * Math.sqrt(fill), 1);
    onSpoon.position.y = 0.004 + 0.0045 * fill;

    for (const [puddle, mesh] of puddles) {
      if (game.saucePuddles.includes(puddle)) continue;
      paperView.remove(mesh);
      puddles.delete(puddle);
    }
    for (const puddle of game.saucePuddles) {
      let mesh = puddles.get(puddle);
      if (!mesh) {
        mesh = new THREE.Mesh(surfaceGeometry, materials[puddle.kind]);
        mesh.rotation.x = -Math.PI / 2;
        mesh.receiveShadow = true;
        paperView.add(mesh);
        puddles.set(puddle, mesh);
      }
      const radius = Math.min(0.67, Math.sqrt(puddle.grams) * 0.086);
      mesh.scale.set(radius, radius * 0.82, 1);
      mesh.position.set(puddle.x, 0.043 + Math.min(0.038, puddle.grams * 0.00018), puddle.z);
    }

    const flow = game.sauceStream;
    stream.visible = Boolean(flow);
    if (flow) {
      stream.material = materials[flow.kind];
      spoon.localToWorld(lip.set(0.043, 0.009, 0));
      landing.set(flow.x, Math.min(flow.y, lip.y - 0.015), flow.z);
      direction.subVectors(lip, landing);
      stream.position.copy(landing).lerp(lip, 0.5);
      stream.scale.y = direction.length();
      stream.quaternion.setFromUnitVectors(up, direction.normalize());
    }
  };
}
