import {
  BoxGeometry,
  ConeGeometry,
  CylinderGeometry,
  MeshStandardMaterial,
  SphereGeometry,
} from "three";

export const ball = new SphereGeometry(1, 24, 16);
export const box = new BoxGeometry(1, 1, 1);
export const cone = new ConeGeometry(1, 1, 20);
export const trunk = new CylinderGeometry(1, 1, 1, 10);
export const cloud = new MeshStandardMaterial({
  color: "#ffffff",
  emissive: "#dce9ff",
  emissiveIntensity: 0.55,
  roughness: 1,
});
export const matte = new MeshStandardMaterial({ roughness: 0.85 });
