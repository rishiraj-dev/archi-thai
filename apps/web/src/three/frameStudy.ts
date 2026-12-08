import { LngLat, MercatorCoordinate, type Map } from "maplibre-gl";
import { Matrix4, Vector4 } from "three";
import {
  maxHeightAtPointMeters, metersToLngLat, type EvaluationResult, type Point2D,
} from "@gmach/zoning-engine";

export function frameStudy(
  map: Map,
  evaluation: EvaluationResult,
  designIndex: number,
  options: { envelope: boolean; concept: boolean; presenting: boolean; bearing?: number; fullOrbit?: boolean },
) {
  const { regulatory, input, designs } = evaluation;
  const center = new LngLat(...regulatory.originLngLat);
  const origin = MercatorCoordinate.fromLngLat(center);
  const scale = origin.meterInMercatorCoordinateUnits();
  const reference = MercatorCoordinate.fromLngLat(metersToLngLat([100, 100], regulatory.originLngLat));
  const eastScale = (reference.x - origin.x) / 100;
  const northScale = (origin.y - reference.y) / 100;
  const points: Vector4[] = [];
  const include = ([east, north]: Point2D, height: number) =>
    points.push(new Vector4(origin.x + east * eastScale, origin.y - north * northScale, height * scale, 1));

  regulatory.plotPolygonMeters.forEach((point) => include(point, 0));
  const design = designs[designIndex] ?? designs[0];
  if (options.concept) {
    const topFloorNum = design.floors.length;
    for (const floor of design.floors) {
      const extraHeadroom =
        floor.floorNumber === topFloorNum || floor.hasGreenTerraceRoof ? 2.5 : 0;
      for (const polygon of floor.polygons) {
        polygon.outer.forEach((point) => include(point, floor.elevationTopM + extraHeadroom));
      }
    }
  }
  if (options.envelope) {
    for (const tier of regulatory.envelopeTiers) {
      for (const ring of tier.footprintsMeters) {
        ring.forEach((point) => include(point, Math.min(tier.elevationMaxM,
          maxHeightAtPointMeters(point, regulatory.frontEdgeSegmentMeters, input.roadWidthM))));
      }
    }
  }

  const transform = map.transform.clone();
  const { width, height } = transform;
  const compact = width < 620;
  const pitch = height < 480 ? 50 : 56;
  const bearing = options.bearing ?? -29;
  const padding = {
    top: Math.round(height * (options.presenting && compact ? 0.46 : 0.31)),
    bottom: 0, left: 0, right: 0,
  };
  const safeTop = options.presenting && compact ? Math.min(158, height * 0.38) : 54;
  const safeBottom = 64;
  const safeSides = Math.min(72, width * 0.10);
  transform.setCenter(center);
  transform.setPitch(pitch);
  const bearings = options.fullOrbit ? Array.from({ length: 12 }, (_, index) => bearing + index * 30) : [bearing];
  transform.setPadding(padding);

  let lower = Math.max(map.getMinZoom(), 4);
  let upper = Math.min(map.getMaxZoom(), 19.8);
  const matrix = new Matrix4();
  const pixel = new Vector4();
  for (let i = 0; i < 14; i++) {
    const zoom = (lower + upper) / 2;
    transform.setZoom(zoom);
    const fits = bearings.every((angle) => {
      transform.setBearing(angle);
      matrix.fromArray(transform.getProjectionDataForCustomLayer(false).mainMatrix);
      return points.every((point) => {
        pixel.copy(point).applyMatrix4(matrix);
        if (pixel.w <= 0) return false;
        const x = (pixel.x / pixel.w + 1) * width / 2;
        const y = (1 - pixel.y / pixel.w) * height / 2;
        const depth = pixel.z / pixel.w;
        return depth >= -1 && depth <= 1 && x >= safeSides && x <= width - safeSides &&
          y >= safeTop && y <= height - safeBottom;
      });
    });
    if (fits) lower = zoom;
    else upper = zoom;
  }

  return { center, pitch, bearing, padding, zoom: lower };
}
