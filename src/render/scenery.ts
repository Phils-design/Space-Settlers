// Shapes for each biome's trees and small plants, and its sky.
// Every shape is built standing on y = 0 and baked into one mesh, so it can be drawn thousands of
// times with thin instances.

import { Color3, Matrix, Mesh, MeshBuilder, Quaternion, Scene, StandardMaterial, Vector3, VertexBuffer } from '@babylonjs/core';
import type { BiomeLook, ClutterStyle, PeakStyle, TreeStyle } from './biomes';

const V = (x: number, y: number, z: number) => new Vector3(x, y, z);

/** Bakes a move, then a turn (yaw around y, then tilt away from the trunk), into a shape's vertices. */
function place(mesh: Mesh, at: Vector3, tilt = 0, yaw = 0, lift = 0) {
  // Lift first so the shape tilts from its base, not its middle.
  const m = Matrix.Translation(0, lift, 0)
    .multiply(Matrix.RotationZ(tilt))
    .multiply(Matrix.RotationY(yaw))
    .multiply(Matrix.Translation(at.x, at.y, at.z));
  mesh.bakeTransformIntoVertices(m);
  return mesh;
}

function merge(name: string, parts: Mesh[]) {
  const m = Mesh.MergeMeshes(parts, true, true)!;
  m.name = name;
  return m;
}

// Thousands of these are drawn at once on a phone, so every shape is kept low on triangles.
const cyl = (scene: Scene, h: number, top: number, bottom: number, tess = 6, caps = true) =>
  MeshBuilder.CreateCylinder('c', { height: h, diameterTop: top, diameterBottom: bottom, tessellation: tess, cap: caps ? Mesh.CAP_ALL : Mesh.NO_CAP }, scene);
const ball = (scene: Scene, d: number, seg = 6) => MeshBuilder.CreateSphere('s', { diameter: d, segments: seg }, scene);
/** A small round blob of 20 faces, for tips and bulbs. */
const gem = (scene: Scene, d: number) => MeshBuilder.CreatePolyhedron('g', { type: 3, size: d / 2 }, scene);
/** A dome: the top half of a ball, closed underneath. */
function dome(scene: Scene, d: number, squash: number, seg = 10) {
  const top = MeshBuilder.CreateSphere('d', { diameter: d, segments: seg, slice: 0.5 }, scene);
  top.scaling.y = squash;
  top.bakeCurrentTransformIntoVertices();
  const under = MeshBuilder.CreateDisc('u', { radius: d / 2, tessellation: seg * 2 }, scene);
  under.rotation.x = -Math.PI / 2;
  under.bakeCurrentTransformIntoVertices();
  return merge('dome', [top, under]);
}
/** A tiny mushroom cap: a low cone. */
const cap = (scene: Scene, d: number, h: number) => cyl(scene, h, 0, d, 6);

/**
 * A tree: a trunk and a canopy. Trees are about 3 units tall and fit in a tile at full size,
 * with canopies that may touch their neighbours'.
 */
export function treeShapes(scene: Scene, style: TreeStyle): { trunk: Mesh; canopy: Mesh } {
  switch (style) {
    case 'puff': {
      const canopy = ball(scene, 1.9);
      canopy.scaling.y = 0.72;
      canopy.bakeCurrentTransformIntoVertices();
      return { trunk: place(cyl(scene, 2.3, 0.14, 0.38), V(0, 1.15, 0)), canopy: place(canopy, V(0, 2.45, 0)) };
    }
    case 'umbrella': {
      // Flat-topped, like an acacia: a slim trunk and two wide tiers.
      const trunk = merge('trunk', [
        place(cyl(scene, 2.7, 0.12, 0.3), V(0, 1.35, 0)),
        place(cyl(scene, 0.9, 0.06, 0.1), V(0, 2.1, 0), 0.7, 0.4, 0.45),
        place(cyl(scene, 0.8, 0.05, 0.09), V(0, 2.3, 0), 0.75, 3.4, 0.4),
      ]);
      const canopy = merge('canopy', [place(cyl(scene, 0.3, 2.3, 1.6, 9), V(0, 2.8, 0)), place(cyl(scene, 0.26, 1.4, 0.9, 8), V(0.1, 3.08, -0.05))]);
      return { trunk, canopy };
    }
    case 'spire': {
      // A conifer of three stacked cones.
      const canopy = merge('canopy', [
        place(cyl(scene, 1.5, 0, 1.7, 7), V(0, 1.4, 0)),
        place(cyl(scene, 1.3, 0, 1.3, 7), V(0, 2.2, 0)),
        place(cyl(scene, 1.15, 0, 0.9, 7), V(0, 2.95, 0)),
      ]);
      return { trunk: place(cyl(scene, 1.3, 0.16, 0.3), V(0, 0.65, 0)), canopy };
    }
    case 'coral': {
      // A pale stalk with coloured branches fanning out, each with a round tip.
      const parts: Mesh[] = [];
      const fork = 1.25;
      for (let k = 0; k < 5; k++) {
        const yaw = (k / 5) * Math.PI * 2 + 0.3;
        const tilt = 0.5 + (k % 2) * 0.22;
        const h = 1.15 + (k % 3) * 0.12;
        parts.push(place(cyl(scene, h, 0.12, 0.2, 5, false), V(0, fork, 0), tilt, yaw, h / 2));
        // Where the branch ends: tilted away from y towards -x before the yaw.
        const tip = new Vector3(-Math.sin(tilt) * h, fork + Math.cos(tilt) * h, 0);
        const end = Vector3.TransformCoordinates(tip, Matrix.RotationY(yaw));
        parts.push(place(gem(scene, 0.36), end));
      }
      parts.push(place(cyl(scene, 1.3, 0.12, 0.2, 5, false), V(0, fork, 0), 0, 0, 0.65), place(gem(scene, 0.42), V(0, fork + 1.3, 0)));
      return { trunk: place(cyl(scene, 1.4, 0.22, 0.36), V(0, 0.7, 0)), canopy: merge('canopy', parts) };
    }
    case 'mushroom': {
      const canopy = merge('canopy', [place(dome(scene, 2.4, 0.62, 5), V(0, 2.0, 0)), place(gem(scene, 0.5), V(0, 2.66, 0))]);
      return { trunk: place(cyl(scene, 2.1, 0.34, 0.56, 8), V(0, 1.05, 0)), canopy };
    }
  }
}

/** A small plant, a few tenths of a unit tall. */
export function clutterShape(scene: Scene, style: ClutterStyle): Mesh {
  const parts: Mesh[] = [];
  switch (style) {
    case 'bulbs':
      parts.push(place(cyl(scene, 0.4, 0.03, 0.04, 3, false), V(0, 0.2, 0)), place(gem(scene, 0.17), V(0, 0.42, 0)));
      parts.push(place(cyl(scene, 0.26, 0.025, 0.035, 3, false), V(0.12, 0, 0.06), 0.3, 2.5, 0.13), place(gem(scene, 0.12), V(0.19, 0.25, 0.1)));
      break;
    case 'grass':
      for (let k = 0; k < 6; k++) {
        const h = 0.38 + (k % 3) * 0.1;
        parts.push(place(cyl(scene, h, 0, 0.07, 3, false), V(Math.cos(k * 2.1) * 0.06, 0, Math.sin(k * 2.1) * 0.06), 0.28 + (k % 2) * 0.2, k * 1.05, h / 2));
      }
      break;
    case 'crystals':
      for (let k = 0; k < 3; k++) {
        const h = 0.5 - k * 0.1;
        parts.push(place(cyl(scene, h, 0, 0.16 - k * 0.02, 4, false), V(Math.cos(k * 2.2) * 0.07, 0, Math.sin(k * 2.2) * 0.07), k ? 0.4 : 0.08, k * 2.2, h / 2));
      }
      break;
    case 'anemones': {
      const base = gem(scene, 0.24);
      base.scaling.y = 0.5;
      base.bakeCurrentTransformIntoVertices();
      parts.push(place(base, V(0, 0.03, 0)));
      for (let k = 0; k < 6; k++) parts.push(place(cyl(scene, 0.2, 0.02, 0.035, 3, false), V(0, 0.07, 0), 0.5, (k / 6) * Math.PI * 2, 0.1));
      parts.push(place(cyl(scene, 0.3, 0.06, 0.08, 6), V(0.16, 0.15, 0.08)));
      break;
    }
    case 'shrooms':
      for (const [x, z, s] of [
        [0, 0, 1],
        [0.13, 0.07, 0.7],
        [-0.08, 0.12, 0.55],
      ]) {
        parts.push(place(cyl(scene, 0.2 * s, 0.035 * s, 0.05 * s, 4, false), V(x, 0.1 * s, z)));
        parts.push(place(cap(scene, 0.22 * s, 0.09 * s), V(x, 0.24 * s, z)));
      }
      break;
  }
  return merge('clutter', parts);
}

/** One mountain on the horizon. `r` is a random number source. */
export function peakShape(scene: Scene, style: PeakStyle, r: () => number): { mesh: Mesh; height: number } {
  switch (style) {
    case 'peaks': {
      const h = 22 + r() * 40;
      return { mesh: MeshBuilder.CreateCylinder('mt', { height: h, diameterTop: r() * 10, diameterBottom: 50 + r() * 50, tessellation: 6 }, scene), height: h };
    }
    case 'mesas': {
      const h = 18 + r() * 22;
      const w = 50 + r() * 60;
      return { mesh: MeshBuilder.CreateCylinder('mt', { height: h, diameterTop: w * (0.7 + r() * 0.15), diameterBottom: w, tessellation: 7 }, scene), height: h };
    }
    case 'spires': {
      const h = 40 + r() * 60;
      return { mesh: MeshBuilder.CreateCylinder('mt', { height: h, diameterTop: 0, diameterBottom: 26 + r() * 30, tessellation: 5 }, scene), height: h };
    }
    case 'domes': {
      const w = 50 + r() * 60;
      const mesh = MeshBuilder.CreateSphere('mt', { diameter: w, segments: 8, slice: 0.5 }, scene);
      mesh.scaling.y = 0.5 + r() * 0.5;
      return { mesh, height: 8 };
    }
  }
}

/** A sky that fades from the horizon colour up to the zenith colour. */
export function skyDome(scene: Scene, look: BiomeLook) {
  const sky = MeshBuilder.CreateSphere('sky', { diameter: 1600, segments: 24, sideOrientation: Mesh.BACKSIDE }, scene);
  const top = Color3.FromHexString(look.sky.top);
  const horizon = Color3.FromHexString(look.sky.horizon);
  const pos = sky.getVerticesData(VertexBuffer.PositionKind)!;
  const cols: number[] = [];
  for (let i = 0; i < pos.length; i += 3) {
    const up = pos[i + 1] / 800;
    // Most of the change happens low down, so the horizon band is narrow and bright.
    const t = Math.min(1, Math.max(0, up / 0.55)) ** 0.7;
    const c = Color3.Lerp(horizon, top, t);
    // Below the horizon (hidden by land and fog) it darkens a little.
    const dim = up < 0 ? 1 + up : 1;
    cols.push(c.r * dim, c.g * dim, c.b * dim, 1);
  }
  sky.setVerticesData(VertexBuffer.ColorKind, cols);
  const m = new StandardMaterial('sky', scene);
  m.diffuseColor = Color3.Black();
  m.specularColor = Color3.Black();
  // White emission times the vertex colour: the colours show as they are, with no lighting.
  m.emissiveColor = Color3.White();
  m.disableLighting = true;
  m.fogEnabled = false;
  m.backFaceCulling = false;
  sky.material = m;
  sky.infiniteDistance = true;
  sky.isPickable = false;
  return sky;
}

/** Flat matrices for thin instances. */
export function pushMatrix(out: number[], pos: Vector3, scale: Vector3, rot: Quaternion) {
  const mat = Matrix.Compose(scale, rot, pos);
  for (let i = 0; i < 16; i++) out.push(mat.m[i]);
}
