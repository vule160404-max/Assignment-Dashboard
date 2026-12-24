import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
export function part(
  parent: T.Object3D,
  c: number,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  r = 0,
) {
  const g =
    r < 0
      ? new T.SphereGeometry(0.5, 14, 10)
      : r
        ? new RoundedBoxGeometry(w, h, d, 2, r)
        : new T.BoxGeometry(1, 1, 1);
  const m = new T.Mesh(
    g,
    new T.MeshStandardMaterial({ color: c, roughness: 0.68 }),
  );
  if (r <= 0) m.scale.set(w, h, d);
  m.position.set(x, y, z);
  parent.add(m);
  m.castShadow = m.receiveShadow = true;
  return m;
}
export function staff(room: T.Group, x: number, i: number, c: number) {
  const skin = [0xb57954, 0xf1ba90, 0xd49570][i % 3],
    ink = 0x22334a;
  const body = new T.Group();
  room.add(body);
  body.position.set(x, 0.61, -0.48);
  part(body, c, 0, 0.3, 0, 0.56, 0.68, 0.36, 0.13);
  const head = new T.Group();
  body.add(head);
  head.position.y = 0.67;
  part(head, skin, 0, 0.17, 0, 0.43, 0.5, 0.43, -1);
  part(head, ink, 0, 0.32, -0.04, 0.46, 0.3, 0.47, -1);
  if (i % 2) part(head, ink, 0, 0.15, -0.24, 0.31, 0.4, 0.21, -1);
  part(room, ink, x, 0.53, -0.5, 0.66, 0.16, 0.65, 0.07);
  part(room, ink, x, 0.3, -0.51, 0.09, 0.55, 0.09);
  part(room, ink, x, 0.9, -0.81, 0.64, 0.81, 0.13, 0.06);
  const hands = [-1, 1].map((s) => {
    part(head, ink, s * 0.09, 0.18, 0.202, 0.034, 0.045, 0.024, -1);
    part(body, ink, s * 0.15, 0, 0.19, 0.22, 0.2, 0.62, 0.08);
    part(body, ink, s * 0.15, -0.27, 0.41, 0.21, 0.51, 0.21, 0.06);
    part(body, 0xe6e9ec, s * 0.15, -0.48, 0.49, 0.23, 0.16, 0.4, 0.06);
    const arm = new T.Group();
    body.add(arm);
    arm.position.set(0.29 * s, 0.47, 0);
    part(arm, c, 0, -0.13, 0.09, 0.17, 0.4, 0.18, 0.07).rotation.x = -0.53;
    const wrist = new T.Group();
    arm.add(wrist);
    wrist.position.set(0, -0.27, 0.18);
    part(wrist, skin, 0, 0, 0.22, 0.14, 0.14, 0.51, 0.06);
    part(wrist, skin, 0, 0, 0.49, 0.16, 0.1, 0.17, -1);
    return wrist;
  });
  return (t: number) => {
    const a = t + i * 2;
    body.rotation.x = 0.055 + 0.025 * Math.sin(a * 2);
    head.rotation.y = 0.23 * Math.sin(a * 1.8);
    head.rotation.x = 0.14 + 0.08 * Math.cos(a);
    hands.forEach(
      (w, j) => (w.rotation.x = 0.05 * Math.sin(13 * a + j * 3) - 0.09),
    );
  };
}
