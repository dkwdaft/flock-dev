export const AXIS_THICKNESS = 0.04;
export const AXIS_COLOUR = '#333333';
export const AXIS_TITLES = ['BOTH', 'NAME', 'UNIT', 'CUSTOM', 'NONE'];

const EPSILON = 1e-9;

const FACES = [
  {
    normal: [1, 0, 0],
    corners: [
      [1, 0, 1],
      [1, 0, 0],
      [1, 1, 0],
      [1, 1, 1],
    ],
  },
  {
    normal: [-1, 0, 0],
    corners: [
      [0, 0, 0],
      [0, 0, 1],
      [0, 1, 1],
      [0, 1, 0],
    ],
  },
  {
    normal: [0, 1, 0],
    corners: [
      [0, 1, 1],
      [1, 1, 1],
      [1, 1, 0],
      [0, 1, 0],
    ],
  },
  {
    normal: [0, -1, 0],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
    ],
  },
  {
    normal: [0, 0, 1],
    corners: [
      [1, 0, 1],
      [0, 0, 1],
      [0, 1, 1],
      [1, 1, 1],
    ],
  },
  {
    normal: [0, 0, -1],
    corners: [
      [0, 0, 0],
      [1, 0, 0],
      [1, 1, 0],
      [0, 1, 0],
    ],
  },
];

export const drawnLines = (lines) =>
  lines.filter(([x1, y1, x2, y2]) => Math.abs(x2 - x1) > EPSILON || Math.abs(y2 - y1) > EPSILON);

export function axisGeometry(lines, { thickness = AXIS_THICKNESS, z = 0 } = {}) {
  const positions = [];
  const normals = [];
  const indices = [];
  const half = thickness / 2;
  for (const [x1, y1, x2, y2] of lines) {
    const low = [Math.min(x1, x2) - half, Math.min(y1, y2) - half, z - half];
    const high = [Math.max(x1, x2) + half, Math.max(y1, y2) + half, z + half];
    for (const face of FACES) {
      const base = positions.length / 3;
      for (const corner of face.corners) {
        positions.push(...corner.map((pick, axis) => (pick ? high[axis] : low[axis])));
        normals.push(...face.normal);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  return { positions, normals, indices };
}
