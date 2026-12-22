import * as THREE from 'three';

const cellSize = 0.05;
const sides = [
  [-1, 0, 0], [1, 0, 0], [0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1],
];

export function createEgg(model, scale, scoopScale = 1) {
  const triangles = [];
  const bounds = new THREE.Box3();
  const color = new THREE.Color();
  model.updateMatrixWorld(true);
  model.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const { position, color: vertexColor } = mesh.geometry.attributes;
    const indices = mesh.geometry.index;
    if (vertexColor) color.fromBufferAttribute(vertexColor, 0);
    if (mesh.material.color) color.multiply(mesh.material.color);
    // Each triangle is stored in plate-local coordinates.
    for (let i = 0; i < (indices?.count ?? position.count); i += 3) {
      const points = [i, i + 1, i + 2].map((index) =>
        new THREE.Vector3().fromBufferAttribute(position, indices ? indices.getX(index) : index)
          .applyMatrix4(mesh.matrixWorld).multiplyScalar(scale));
      points.forEach((point) => bounds.expandByPoint(point));
      triangles.push(points);
    }
  });

  const origin = bounds.min.clone();
  const size = bounds.getSize(new THREE.Vector3()).divideScalar(cellSize).ceil();
  const cells = new Map();
  const key = (x, y, z) => x + size.x * (y + size.y * z);
  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
  const hit = new THREE.Vector3();
  for (let x = 0; x < size.x; x++) {
    for (let z = 0; z < size.z; z++) {
      ray.origin.set(origin.x + (x + 0.5) * cellSize, bounds.max.y + 1, origin.z + (z + 0.5) * cellSize);
      const crossings = triangles.flatMap(([a, b, c]) =>
        ray.intersectTriangle(a, b, c, false, hit) ? [hit.y] : []).sort((a, b) => a - b);
      const faces = crossings.filter((height, i) => i === 0 || height - crossings[i - 1] > 1e-6);
      for (let y = 0; y < size.y; y++) {
        const height = origin.y + (y + 0.5) * cellSize;
        if (faces.filter((face) => face > height).length % 2) cells.set(key(x, y, z), [x, y, z]);
      }
    }
  }
  const original = new Map(cells);
  const swept = new Set();
  const midpoint = bounds.getCenter(new THREE.Vector3());
  const surfaceRay = new THREE.Ray(midpoint, new THREE.Vector3());
  const corners = new Map();
  let revision = 0;

  // A cell can be inside by its center while one of its corners sticks out.
  // Cache the outermost allowed point for each grid corner used by the mesh.
  function fittedCorner(x, y, z) {
    const id = x + (size.x + 1) * (y + (size.y + 1) * z);
    const existing = corners.get(id);
    if (existing) return existing;

    const point = new THREE.Vector3(
      origin.x + x * cellSize, origin.y + y * cellSize, origin.z + z * cellSize,
    );
    surfaceRay.direction.subVectors(point, midpoint);
    const length = surfaceRay.direction.length();
    if (length > 0) {
      surfaceRay.direction.divideScalar(length);
      let depth = length;
      for (const [a, b, c] of triangles) {
        if (surfaceRay.intersectTriangle(a, b, c, false, hit)) {
          depth = Math.min(depth, hit.distanceTo(midpoint));
        }
      }
      if (depth < length) surfaceRay.at(depth, point);
    }
    corners.set(id, point);
    return point;
  }

  function neighborKey(cell, direction) {
    const adjacent = cell.map((value, axis) => value + direction[axis]);
    return adjacent.every((value, axis) => value >= 0 && value < size.getComponent(axis))
      ? key(...adjacent) : -1;
  }

  function geometry(volume, offset = new THREE.Vector3()) {
    const positions = [];
    const colors = [];
    const indices = [];
    const cutColor = color.clone().lerp(new THREE.Color('#fff4b8'), 0.36);
    for (const [x, y, z] of volume.values()) {
      const cell = [x, y, z];
      for (const normal of sides) {
        const neighbor = neighborKey(cell, normal);
        if (volume.has(neighbor)) continue;
        const axis = normal.findIndex(Boolean);
        const u = (axis + 1) % 3;
        const v = (axis + 2) % 3;
        const base = positions.length / 3;
        const faceColor = original.has(neighbor) ? cutColor : color;
        for (const [du, dv] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
          const vertex = [...cell];
          vertex[axis] += normal[axis] > 0 ? 1 : 0;
          vertex[u] += du;
          vertex[v] += dv;
          const point = fittedCorner(...vertex);
          positions.push(point.x - offset.x, point.y - offset.y, point.z - offset.z);
          colors.push(faceColor.r, faceColor.g, faceColor.b);
        }
        if (normal[axis] > 0) indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        else indices.push(base, base + 2, base + 1, base, base + 3, base + 2);
      }
    }
    const mesh = new THREE.BufferGeometry();
    mesh.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    mesh.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    mesh.setIndex(indices);
    mesh.computeVertexNormals();
    return mesh;
  }

  return {
    get revision() { return revision; },
    top: bounds.max.y,
    remainingGeometry: () => geometry(cells),
    sweep(x, y, z, pressedAngle, collect = true, yaw = 0) {
      let hit = false;
      const cos = Math.cos(pressedAngle);
      const sin = Math.sin(pressedAngle);
      const yawCos = Math.cos(yaw);
      const yawSin = Math.sin(yaw);
      const radius = 0.42 * scoopScale;
      const min = new THREE.Vector3(x - radius, y - radius, z - radius).sub(origin).divideScalar(cellSize).floor().max(new THREE.Vector3());
      const max = new THREE.Vector3(x + radius, y + radius, z + radius).sub(origin).divideScalar(cellSize).ceil().min(size);
      for (let ix = min.x; ix < max.x; ix++) {
        for (let iy = min.y; iy < max.y; iy++) {
          for (let iz = min.z; iz < max.z; iz++) {
            const id = key(ix, iy, iz);
            if (!cells.has(id) || swept.has(id)) continue;
            const dx = origin.x + (ix + 0.5) * cellSize - x;
            const dy = origin.y + (iy + 0.5) * cellSize - y;
            const dz = origin.z + (iz + 0.5) * cellSize - z;
            const forward = dx * yawCos - dz * yawSin;
            const sideways = dx * yawSin + dz * yawCos;
            const along = forward * cos + dy * sin;
            const above = -forward * sin + dy * cos;
            if (((along - 0.06) / (0.26 * scoopScale)) ** 2 + ((above - 0.15) / (0.20 * scoopScale)) ** 2 +
                (sideways / (0.25 * scoopScale)) ** 2 < 1) {
              if (!collect) return true;
              swept.add(id);
              hit = true;
            }
          }
        }
      }
      return hit;
    },
    detach() {
      // Keep the largest connected bite when a stroke crosses a previous hole.
      let piece = new Map();
      for (const start of swept) {
        const component = new Map();
        const queue = [start];
        swept.delete(start);
        for (let i = 0; i < queue.length; i++) {
          const id = queue[i];
          const cell = cells.get(id);
          component.set(id, cell);
          for (const dir of sides) {
            const neighbor = neighborKey(cell, dir);
            if (swept.delete(neighbor)) queue.push(neighbor);
          }
        }
        if (component.size > piece.size) piece = component;
      }
      if (!piece.size) return null;
      const center = new THREE.Vector3();
      for (const [x, y, z] of piece.values()) center.add(new THREE.Vector3(x + 0.5, y + 0.5, z + 0.5));
      center.multiplyScalar(cellSize / piece.size).add(origin);
      piece.forEach((_, id) => cells.delete(id));
      revision++;
      function removedSurfaceAt(x, z) {
        const ix = Math.floor((x - origin.x) / cellSize);
        const iz = Math.floor((z - origin.z) / cellSize);
        if (ix < 0 || ix >= size.x || iz < 0 || iz >= size.z) return false;
        for (let iy = size.y - 1; iy >= 0; iy--) {
          const id = key(ix, iy, iz);
          if (original.has(id)) return piece.has(id) || (iy > 0 && piece.has(key(ix, iy - 1, iz)));
        }
        return false;
      }
      return { geometry: geometry(piece, center), grams: piece.size * cellSize ** 3 * 1000, removedSurfaceAt };
    },
    reset() {
      cells.clear();
      original.forEach((cell, id) => cells.set(id, cell));
      swept.clear();
      revision = 0;
    },
  };
}

