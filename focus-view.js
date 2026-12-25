import * as THREE from 'three';

// Render the scene once. Blur at half resolution and composite around the selected tray.
export function createFocusView(renderer) {
  const sharp = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
  sharp.samples = Math.min(2, renderer.capabilities.maxSamples);
  const soft = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  const stage = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const geometry = new THREE.PlaneGeometry(2, 2);
  const vertexShader = `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
  `;
  const gaussian = `
    vec4 blur(sampler2D image, vec2 uv, vec2 direction) {
      vec4 color = texture2D(image, uv) * 0.227027;
      color += texture2D(image, uv + direction * 1.384615) * 0.316216;
      color += texture2D(image, uv - direction * 1.384615) * 0.316216;
      color += texture2D(image, uv + direction * 3.230769) * 0.070270;
      color += texture2D(image, uv - direction * 3.230769) * 0.070270;
      return color;
    }
  `;
  const horizontal = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false,
    uniforms: { image: { value: sharp.texture }, direction: { value: new THREE.Vector2() } },
    vertexShader,
    fragmentShader: `
      uniform sampler2D image;
      uniform vec2 direction;
      varying vec2 vUv;
      ${gaussian}
      void main() { gl_FragColor = blur(image, vUv, direction); }
    `,
  });
  const composite = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: {
      image: { value: sharp.texture }, softImage: { value: soft.texture },
      direction: { value: new THREE.Vector2() }, feather: { value: new THREE.Vector2() },
      focus: { value: new THREE.Vector4() },
      spoon: { value: new THREE.Vector4(-2, -2, -1, -1) },
      aim: { value: new THREE.Vector4(-2, -2, -1, -1) },
    },
    vertexShader,
    fragmentShader: `
      uniform sampler2D image;
      uniform sampler2D softImage;
      uniform vec2 direction;
      uniform vec2 feather;
      uniform vec4 focus;
      uniform vec4 spoon;
      uniform vec4 aim;
      varying vec2 vUv;
      ${gaussian}
      float clearRegion(vec4 bounds) {
        vec2 edge = min(vUv - bounds.xy, bounds.zw - vUv);
        return smoothstep(0.0, feather.x, edge.x) * smoothstep(0.0, feather.y, edge.y);
      }
      void main() {
        float clarity = max(clearRegion(focus), max(clearRegion(spoon), clearRegion(aim)));
        vec4 original = texture2D(image, vUv);
        if (clarity >= 0.999) gl_FragColor = original;
        else gl_FragColor = mix(blur(softImage, vUv, direction), original, clarity);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });
  const quad = new THREE.Mesh(geometry, horizontal);
  quad.frustumCulled = false;
  stage.add(quad);
  const size = new THREE.Vector2();
  const box = new THREE.Box3();
  const point = new THREE.Vector3();

  function projectBounds(object, viewCamera, rectangle, food = false) {
    if (!object?.visible) { rectangle.set(-2, -2, -1, -1); return; }
    box.setFromObject(object);
    if (box.isEmpty()) { rectangle.set(-2, -2, -1, -1); return; }
    // Include food above the rim while keeping adjacent dishes outside the clear region.
    if (food) box.max.y = Math.max(box.max.y, 1.4);
    rectangle.set(Infinity, Infinity, -Infinity, -Infinity);
    for (let i = 0; i < 8; i++) {
      point.set(i & 1 ? box.max.x : box.min.x,
        i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z).project(viewCamera);
      const x = point.x * 0.5 + 0.5, y = point.y * 0.5 + 0.5;
      rectangle.x = Math.min(rectangle.x, x); rectangle.y = Math.min(rectangle.y, y);
      rectangle.z = Math.max(rectangle.z, x); rectangle.w = Math.max(rectangle.w, y);
    }
    const padX = 12 / renderer.domElement.clientWidth;
    const padY = 12 / renderer.domElement.clientHeight;
    rectangle.x -= padX; rectangle.y -= padY; rectangle.z += padX; rectangle.w += padY;
  }

  return {
    render(scene, viewCamera, plate, spoon, aim) {
      if (!plate) { renderer.render(scene, viewCamera); return; }
      renderer.getDrawingBufferSize(size);
      if (sharp.width !== size.x || sharp.height !== size.y) {
        sharp.setSize(size.x, size.y);
        soft.setSize(Math.max(1, Math.ceil(size.x / 2)), Math.max(1, Math.ceil(size.y / 2)));
      }
      const target = renderer.getRenderTarget();
      renderer.setRenderTarget(sharp);
      renderer.render(scene, viewCamera);
      projectBounds(plate, viewCamera, composite.uniforms.focus.value, true);
      projectBounds(spoon, viewCamera, composite.uniforms.spoon.value);
      projectBounds(aim, viewCamera, composite.uniforms.aim.value);
      const ratio = renderer.getPixelRatio();
      horizontal.uniforms.direction.value.set(3 * ratio / size.x, 0);
      composite.uniforms.direction.value.set(0, 3 * ratio / size.y);
      composite.uniforms.feather.value.set(10 * ratio / size.x, 10 * ratio / size.y);
      quad.material = horizontal;
      renderer.setRenderTarget(soft);
      renderer.render(stage, camera);
      quad.material = composite;
      renderer.setRenderTarget(target);
      renderer.render(stage, camera);
    },
  };
}
