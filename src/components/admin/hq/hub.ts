import { createContext } from "react";
export const wings = [
  { id: 0, x: 13, z: -3.6 },
  { id: 3, x: 21, z: -3.6 },
  { id: 2, x: 13, z: 0.4 },
  { id: 5, x: 21, z: 0.4 },
  { id: 4, x: 13, z: 4.4 },
];
export const Hub = createContext<null | {
  room: number;
  select: (id: number) => void;
  tasks: string[][];
  panel: React.ReactNode;
}>(null);
