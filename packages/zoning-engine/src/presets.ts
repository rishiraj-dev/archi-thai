import { metersToLngLat } from "./geometry";
import type { LngLat, Point2D, PresetSite } from "./types";

function makePlotAround(origin: LngLat, points: Point2D[], rotationDegrees = 0): LngLat[] {
  const radians = rotationDegrees * Math.PI / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return points.map(([x, y]) => metersToLngLat([x * cos - y * sin, x * sin + y * cos], origin));
}

export const PRESET_P3_SITES: PresetSite[] = [
  {
    id: "phaya-thai-transit",
    name: "Phaya Thai Station Trapezoid",
    neighborhood: "Ratchathewi / Phaya Thai",
    subzoneHint: "พ.๓-๑๖ (FAR 8.0, OSR 4.0%)",
    description:
      "Angled arterial trapezoid ~220 m from BTS Phaya Thai. Unlocks the 500 m mass-transit exemption and FAR 8:1 subzone.",
    defaultBuildingType: "CONDO",
    defaultRoadWidthM: 30.0,
    defaultFrontEdgeIndex: 0,
    polygonLngLat: makePlotAround(
      [100.533145, 13.758846],
      [
        [-26, -21],
        [28, -19],
        [24, 23],
        [-21, 20],
      ],
      -25
    ),
  },
  {
    id: "on-nut-u-complex",
    name: "On Nut U-Shaped Multi-Tower Lot",
    neighborhood: "Suan Luang / On Nut",
    subzoneHint: "พ.๓-๓๓ (FAR 7.0, OSR 4.5%)",
    description:
      "U-shaped compound parcel wrapping around an adjacent lot; automatically generates multi-building twin-tower and courtyard pavilion structures.",
    defaultBuildingType: "MIXED_USE",
    defaultRoadWidthM: 30.0,
    defaultFrontEdgeIndex: 0,
    polygonLngLat: makePlotAround(
      [100.596630, 13.710877],
      [
        [-42, -26],
        [42, -26],
        [42, 28],
        [14, 28],
        [14, -4],
        [-14, -4],
        [-14, 28],
        [-42, 28],
      ],
      143.84
    ),
  },
  {
    id: "on-nut-l-shape",
    name: "On Nut L-Shaped Corner Lot",
    neighborhood: "Suan Luang / On Nut",
    subzoneHint: "พ.๓-๓๓ (FAR 7.0, OSR 4.5%)",
    description:
      "Concave L-shaped development parcel ~750 m from the nearest BTS station (beyond 500 m transit radius, so road width directly gates GFA).",
    defaultBuildingType: "CONDO",
    defaultRoadWidthM: 30.0,
    defaultFrontEdgeIndex: 0,
    polygonLngLat: makePlotAround(
      [100.596630, 13.710877],
      [
        [-32, -24],
        [30, -24],
        [30, 4],
        [4, 4],
        [4, 28],
        [-32, 28],
      ],
      143.84
    ),
  },
  {
    id: "saphan-khwai-pentagon",
    name: "Saphan Khwai 5-Sided Plot",
    neighborhood: "Phaya Thai / Phahonyothin",
    subzoneHint: "พ.๓-๗ (FAR 7.0, OSR 4.5%)",
    description:
      "Irregular 5-sided urban commercial parcel near BTS Saphan Khwai, ideal for comparing Office, Condo, and Retail massing.",
    defaultBuildingType: "OFFICE",
    defaultRoadWidthM: 18.0,
    defaultFrontEdgeIndex: 0,
    polygonLngLat: makePlotAround(
      [100.546734, 13.791111],
      [
        [-25, -22],
        [26, -20],
        [30, 10],
        [8, 26],
        [-26, 18],
      ]
    ),
  },
  {
    id: "ratchathewi-soi-lot",
    name: "Ratchathewi Narrow-Soi Parcel",
    neighborhood: "Ratchathewi / Phetchaburi",
    subzoneHint: "พ.๓-๑๘ (FAR 7.0, OSR 4.5%)",
    description:
      "Compact parcel facing a narrower 9 m side soi (> 500 m from transit), showcasing automatic mid-rise step-down below 23 m.",
    defaultBuildingType: "HOTEL",
    defaultRoadWidthM: 9.0,
    defaultFrontEdgeIndex: 0,
    polygonLngLat: makePlotAround(
      [100.525521, 13.754086],
      [
        [-20, -18],
        [21, -16],
        [18, 19],
        [-17, 17],
      ]
    ),
  },
];
