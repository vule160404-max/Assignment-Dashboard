import * as T from "three";
import { world } from "./world";
export function mount(
  el: HTMLDivElement,
  selected: () => number,
  choose: (n: number) => void,
  live: () => string[][],
) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-label", "Toàn cảnh 6 phòng ban");
  el.append(canvas);
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-10, 10, 7, -7, 0.1, 100),
    desks = world(scene);
  camera.position.set(3, 21, 22);
  camera.lookAt(0, 0.55, 0);
  const resize = new ResizeObserver(() => {
    if (!el.clientWidth) return;
    const a = el.clientWidth / el.clientHeight,
      h = Math.max(5.6, 10.3 / a);
    camera.top = h;
    camera.bottom = -h;
    camera.left = -h * a;
    camera.right = h * a;
    camera.updateProjectionMatrix();
    renderer.setSize(el.clientWidth, el.clientHeight);
  });
  resize.observe(el);
  canvas.onclick = (e) => {
    const ray = new T.Raycaster();
    ray.setFromCamera(
      new T.Vector2(
        (2 * e.offsetX) / canvas.clientWidth - 1,
        1 - (2 * e.offsetY) / canvas.clientHeight,
      ),
      camera,
    );
    const hit = ray.intersectObjects(scene.children)[0];
    if (hit?.object.parent instanceof T.Group) {
      let o = hit.object;
      while (o.parent !== scene) o = o.parent!;
      choose(o.userData.index);
    }
  };
  let last = 0;
  renderer.setAnimationLoop((t) => {
    if (!el.clientWidth || t - last < 32) return;
    last = t;
    desks.forEach((d, i) => d.update(t / 1000, selected() === i, live()[i]));
    const dest = desks[selected()].room.position;
    camera.zoom += (2.35 - camera.zoom) * 0.1;
    camera.position.lerp(new T.Vector3(3 + dest.x, 21, 22 + dest.z), 0.1);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
  });
  return () => {
    resize.disconnect();
    renderer.setAnimationLoop(null);
    scene.traverse((o) => {
      if (o instanceof T.Mesh) {
        o.geometry.dispose();
        o.material.dispose();
      }
      if (o instanceof T.DirectionalLight) o.shadow.dispose();
    });
    renderer.dispose();
    canvas.remove();
  };
}
