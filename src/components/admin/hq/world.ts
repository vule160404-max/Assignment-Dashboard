import * as T from "three";
import { part, staff } from "./character";
import { rooms } from "./state";
export function world(scene: T.Scene) {
  const ink = 0x21364b,
    oak = 0xe6b781,
    white = 0xf3f5ef;
  const light = new T.DirectionalLight(0xffedcf, 2.35);
  light.position.set(-7, 14, 6);
  light.castShadow = true;
  Object.assign(light.shadow.camera, {
    left: -14,
    right: 14,
    top: 14,
    bottom: -14,
  });
  light.shadow.mapSize.set(1536, 1536);
  light.shadow.bias = -0.0004;
  scene.add(light, new T.HemisphereLight(0xecffff, 0xf2d7c2, 1.85));
  part(scene, ink, 0, -0.29, 0, 18.5, 0.5, 11, 0.18);
  part(scene, 0xb8c7ce, 0, -0.05, 0, 18.4, 0.11, 10.9);
  return rooms.map(({ x, z, color }, i) => {
    const room = new T.Group();
    scene.add(room);
    room.position.set(x, 0, z);
    room.userData.index = i;
    part(room, white, 0, 0.05, 0, 5.76, 0.09, 4.82, 0.04);
    const band = part(room, color, 0, 0.15, 2.32, 5.7, 0.13, 0.15);
    part(room, 0xd2dce0, 0, 0.12, 0, 4.3, 0.04, 2.75, 0.02);
    part(room, ink, 0, 0.73, -2.3, 5.7, 1.32, 0.12);
    part(room, color, 0, 1.36, -2.2, 5.7, 0.1, 0.12);
    for (let k = 0; k < 7; k++)
      part(
        room,
        i === 2 ? [0xed9967, 0xfce7ac, 0xe86252][k % 3] : color,
        -1.2 + 0.38 * k,
        0.35 + 0.055 * ((k + i) % 6),
        -2.19,
        0.27,
        0.2 + 0.11 * ((k + i) % 6),
        0.05,
      );
    for (const side of [-1, 1]) {
      const glass = part(
        room,
        0x8cc6dc,
        side * 2.78,
        0.76,
        -0.62,
        0.045,
        1.38,
        3.33,
      );
      Object.assign(glass.material, {
        transparent: true,
        opacity: 0.22,
        depthWrite: false,
      });
      glass.castShadow = false;
      part(room, ink, side * 2.78, 1.45, -0.62, 0.06, 0.05, 3.33);
      part(room, ink, side * 2.78, 0.78, 1.03, 0.06, 1.4, 0.06);
    }
    part(room, white, 2.3, 0.4, 1.59, 0.49, 0.54, 0.49, 0.08);
    for (let j = -2; j <= 2; j++)
      part(
        room,
        j % 2 ? 0x32876c : 0x569e63,
        2.3 + j * 0.1,
        0.89,
        1.59,
        0.19,
        0.76,
        0.3,
        -1,
      ).rotation.z = -j * 0.39;
    const root = room;
    const workers = Array.from({ length: i === 1 ? 10 : 2 }, (_, idx) => {
      const room = new T.Group();
      const s = idx % 2 ? 1 : -1;
      if (i === 1) {
        room.scale.setScalar(0.41);
        room.position.set(
          ((idx % 5) - 2) * 1.02 - s * 0.41,
          idx < 5 ? 0.49 : 0.1,
          idx < 5 ? -0.95 : 0.86,
        );
      }
      root.add(room);
      part(room, oak, s, 0.76, 0.54, 1.96, 0.13, 0.88, 0.04);
      for (const k of [-1, 1])
        part(room, ink, s + k * 0.84, 0.45, 0.54, 0.07, 0.62, 0.74);
      part(room, ink, s, 1, 0.74, 0.07, 0.38, 0.08);
      part(room, ink, s, 1.29, 0.74, 1.01, 0.59, 0.09, 0.045);
      part(room, color, s, 1.29, 0.795, 0.21, 0.06, 0.02);
      part(room, ink, s, 0.84, 0.27, 0.73, 0.025, 0.24);
      part(room, white, s + 0.66, 0.94, 0.48, 0.18, 0.23, 0.18, 0.05);
      return staff(room, s, 2 * i + (s + 1) / 2, s > 0 ? color : ink);
    });
    return {
      room,
      update(t: number, active: boolean, statuses: string[] = []) {
        workers.forEach((fn, j) => fn(t, statuses[j]));
        band.material.emissive.setHex(active ? color : 0);
        band.material.emissiveIntensity = 0.65 + 0.35 * Math.sin(t * 3);
        room.position.y += ((active ? 0.24 : 0) - room.position.y) * 0.13;
      },
    };
  });
}
