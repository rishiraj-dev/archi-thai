import { Vector2, type UVGenerator } from "three";

/** Use true facade length for diagonal walls and a separate horizontal roof grid. */
export const architecturalUvs: UVGenerator = {
  generateTopUV(_geometry, vertices, a, b, c) {
    return [a, b, c].map((index) => new Vector2(vertices[index * 3], vertices[index * 3 + 1]));
  },
  generateSideWallUV(_geometry, vertices, a, b, c, d) {
    const ax = vertices[a * 3];
    const ay = vertices[a * 3 + 1];
    const dx = vertices[b * 3] - ax;
    const dy = vertices[b * 3 + 1] - ay;
    const length = Math.hypot(dx, dy);
    const phase = (Math.abs(ax * 0.153 + ay * 0.311) % 1) * 2;
    return [a, b, c, d].map((index) => {
      const x = vertices[index * 3] - ax;
      const y = vertices[index * 3 + 1] - ay;
      return new Vector2(phase + (x * dx + y * dy) / Math.max(length, 1e-6), vertices[index * 3 + 2]);
    });
  },
};
