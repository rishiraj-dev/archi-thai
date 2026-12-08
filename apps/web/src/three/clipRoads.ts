import { ShapeUtils, Vector2 } from "three";
import { subtractPolygons2D, type Point2D } from "@gmach/zoning-engine";

function bounds(points: Point2D[]) {
  const x = points.map((point) => point[0]);
  const y = points.map((point) => point[1]);
  return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
}

export function clipRoadTriangles(
  mesh: { positions: number[]; normals: number[]; uvs: number[]; indices: number[] },
  plot: Point2D[],
): number[] {
  if (plot.length < 3) return mesh.indices;
  const { positions, normals, uvs, indices } = mesh;
  const [west, south, east, north] = bounds(plot);
  const result: number[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const ids = indices.slice(i, i + 3);
    const points = ids.map((id): Point2D => [positions[id * 3], -positions[id * 3 + 2]]);
    const [x0, y0, x1, y1] = bounds(points);
    if (x0 >= east || x1 <= west || y0 >= north || y1 <= south) {
      result.push(...ids);
      continue;
    }

    const [[ax, ay], [bx, by], [cx, cy]] = points;
    const det = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(det) < 1e-8) continue;
    const remaining = subtractPolygons2D([points], [{ outer: plot, holes: [] }]);
    for (const polygon of remaining) {
      const ring = polygon.outer.map(([x, y]) => new Vector2(x, y));
      const holes = polygon.holes.map((hole) => hole.map(([x, y]) => new Vector2(x, y)));
      const triangles = ShapeUtils.triangulateShape(ring, holes);
      const vertices = [ring, ...holes].flat();
      const offset = positions.length / 3;
      const z = positions[ids[0] * 3 + 1];
      for (const { x, y } of vertices) {
        const a = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / det;
        const b = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / det;
        const c = 1 - a - b;
        positions.push(x, z, -y);
        normals.push(0, 1, 0);
        for (let axis = 0; axis <= 1; axis++) {
          uvs.push(a * uvs[ids[0] * 2 + axis] + b * uvs[ids[1] * 2 + axis] + c * uvs[ids[2] * 2 + axis]);
        }
      }
      for (const triangle of triangles) result.push(...triangle.map((index) => offset + index));
    }
  }
  return result;
}
