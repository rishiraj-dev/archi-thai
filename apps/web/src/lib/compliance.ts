import { getP3MaxPermittedGfaForAccess, minCeilingAcrossRings, type ConceptDesign, type EvaluationResult } from "@gmach/zoning-engine";
import { text, type Locale } from "./locale";

export function complianceDetails(evaluation: EvaluationResult, design: ConceptDesign, locale: Locale) {
  const t = (en: string, th: string) => text(locale, en, th);
  const { input, regulatory: reg, buildingSpec } = evaluation;
  const site = input.siteContext;
  const number = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 2 });
  const area = (value: number) => `${number(value)} ${t("m²", "ตร.ม.")}`;
  const metres = (value: number) => `${number(value)} ${t("m", "ม.")}`;
  const road = input.roadWidthM;
  const bcaExtraLarge = design.totalGfaSqm > 30000;
  const bcaHigh = bcaExtraLarge || design.totalGfaSqm >= 10000 || design.maxBuildingHeightM >= 23;
  const baseSetback = bcaHigh ? 6 : design.maxBuildingHeightM > 9 ? 3 : 2;
  const setback = Math.max(baseSetback, reg.narrowRoadExtraSetbackM);
  const zoneOSR = design.totalGfaSqm * reg.osrMinPercentOfGfa / 100;
  const buildingOSR = reg.plotAreaSqm * reg.bcaMinOpenSpacePercentOfPlot / 100;
  const access = getP3MaxPermittedGfaForAccess(input.buildingType, road, site.within500mTransit, buildingSpec.sqmPerUnitOrRoom);
  const publicSpace = reg.bonusFar > 0 ? input.publicOpenSpaceSqm ?? 0 : 0;
  const station = site.nearestStationDistanceM === null ? t("Transit distance unavailable.", "ไม่มีข้อมูลระยะทางถึงสถานี") :
    t(`Nearest station: ${site.nearestStationName ?? "BTS/MRT"}, ${metres(site.nearestStationDistanceM)} from the parcel reference point.`,
      `สถานีใกล้ที่สุด: ${site.nearestStationName ?? "BTS/MRT"} ห่างจากจุดอ้างอิงของแปลง ${metres(site.nearestStationDistanceM)}`);
  let critical: { floor: number; headroom: number } | undefined;
  for (const floor of design.floors) {
    const headroom = minCeilingAcrossRings(floor.polygons.map((polygon) => polygon.outer),
      reg.frontEdgeSegmentMeters, road) - floor.elevationTopM;
    if (!critical || headroom < critical.headroom) critical = { floor: floor.floorNumber, headroom };
  }

  return design.checklist.map((item) => {
    const row = (label: string, actual: string, limit: string, explanation: string) => ({
      id: item.checkId, passed: item.passed, citation: item.citation, label, actual, limit, explanation,
    });
    switch (item.checkId) {
      case "LAND_USE_P3":
        return row(t("P.3 land use", "การใช้ประโยชน์ที่ดิน พ.3"),
          `${site.subzoneCodeTh ?? site.detectedZoneCodeTh} · ${t(buildingSpec.labelEn, buildingSpec.labelTh)}`,
          t("Whole parcel within Commercial Zone P.3, with a viable massing.", "แปลงทั้งหมดต้องอยู่ในเขตพาณิชยกรรม พ.3 และมีรูปแบบอาคารที่สร้างได้"),
          design.floorCount ? t("The parcel outline is checked against mapped zone boundaries.", "ตรวจขอบเขตแปลงเทียบกับแนวเขตผังเมือง")
            : t("No usable floor area remains inside the modeled buildable area.", "ไม่มีพื้นที่ชั้นอาคารที่ใช้ได้ภายในขอบเขตที่คำนวณ"));
      case "P3_ACCESS_GATE":
        return row(t("P.3 road and transit", "เงื่อนไขถนนและระบบขนส่ง พ.3"),
          input.buildingType === "HOTEL" ? t(`${design.estimatedUnitsOrRooms} estimated rooms · ${metres(road)} right-of-way`, `ประมาณ ${design.estimatedUnitsOrRooms} ห้อง · เขตทาง ${metres(road)}`)
            : `${area(design.totalGfaSqm)} · ${metres(road)}`,
          site.within500mTransit ? t("Modeled transit exception applies within 500 m.", "ใช้ข้อยกเว้นตามแบบจำลองสำหรับระยะไม่เกิน 500 ม. จากสถานี") :
            input.buildingType === "HOTEL" ? (road >= 16 ? t("At least 16 m for more than 80 rooms.", "เขตทางอย่างน้อย 16 ม. สำหรับโรงแรมเกิน 80 ห้อง") : t("At most 80 rooms.", "ไม่เกิน 80 ห้อง"))
            : Number.isFinite(access.maxGfaByP3GateSqm) ? t(`GFA cap for this width: ${area(access.maxGfaByP3GateSqm)}.`, `พื้นที่อาคารรวมสูงสุดตามความกว้างเขตทาง: ${area(access.maxGfaByP3GateSqm)}`)
              : t("No additional P.3 access-related GFA cap at this width.", "ไม่มีเพดานพื้นที่อาคารรวมเพิ่มเติมจากเงื่อนไขเขตทาง พ.3"),
          station);
      case "BCA_ROAD_GATE":
        return row(t("Public road width and frontage", "ความกว้างถนนสาธารณะและด้านติดถนน"),
          t(`${metres(road)} right-of-way · ${metres(reg.frontageLengthM)} frontage`, `เขตทาง ${metres(road)} · ด้านติดถนน ${metres(reg.frontageLengthM)}`),
          bcaExtraLarge ? t("Road ≥18 m and frontage ≥12 m.", "เขตทาง ≥18 ม. และด้านติดถนน ≥12 ม.") :
            bcaHigh ? t("Road ≥10 m.", "เขตทาง ≥10 ม.") : t("No additional modeled width threshold below 23 m and 10,000 m².", "ไม่มีเกณฑ์ความกว้างเพิ่มเติมในแบบจำลองเมื่อสูงต่ำกว่า 23 ม. และพื้นที่อาคารรวมต่ำกว่า 10,000 ตร.ม."),
          bcaExtraLarge ? t("Triggered by GFA over 30,000 m².", "ใช้เมื่อพื้นที่อาคารรวมเกิน 30,000 ตร.ม.") :
            t("The high-rise or extra-large threshold applies at 23 m height or 10,000 m² GFA.", "เข้าเกณฑ์อาคารสูงหรือขนาดใหญ่พิเศษเมื่อสูงถึง 23 ม. หรือมีพื้นที่อาคารรวมถึง 10,000 ตร.ม."));
      case "FAR_LIMIT":
        return row(t("Floor area ratio (FAR)", "อัตราส่วนพื้นที่อาคารรวมต่อพื้นที่ดิน (FAR)"),
          `${number(design.achievedFar)} : 1 · ${area(design.totalGfaSqm)}`,
          `≤ ${number(reg.effectiveFar)} : 1 · ${area(reg.maxAllowableGfaSqm)}`,
          t(`Base FAR ${number(reg.baseFar)}. GFA = sum of floor areas. `, `FAR พื้นฐาน ${number(reg.baseFar)} พื้นที่อาคารรวมเท่ากับผลรวมพื้นที่ทุกชั้น `) +
          (publicSpace > 0 ? t(`Section 53 bonus adds ${number(reg.bonusFar)} FAR and assumes ${area(publicSpace)} of public open space. The proposal has ${area(design.openSpaceSqm)} of open space.`,
            `โบนัสตามมาตรา 53 เพิ่ม FAR ${number(reg.bonusFar)} โดยใช้พื้นที่เปิดโล่งสาธารณะ ${area(publicSpace)} แบบมีพื้นที่เปิดโล่ง ${area(design.openSpaceSqm)}`)
            : t("No Section 53 bonus applied.", "ไม่ใช้โบนัสตามมาตรา 53")));
      case "OPEN_SPACE_OSR":
        return row(t("Open space", "พื้นที่ว่าง"), `${area(design.openSpaceSqm)} · ${number(design.achievedOsrPercentOfGfa)}% ${t("of GFA", "ของพื้นที่อาคารรวม")}`,
          `≥ ${area(design.requiredOpenSpaceSqm)}`,
          t(`Use the larger of ${number(reg.osrMinPercentOfGfa)}% of GFA (${area(zoneOSR)}) and ${number(reg.bcaMinOpenSpacePercentOfPlot)}% of the parcel (${area(buildingOSR)}).`,
            `ใช้ค่าสูงกว่าระหว่าง ${number(reg.osrMinPercentOfGfa)}% ของพื้นที่อาคารรวม (${area(zoneOSR)}) และ ${number(reg.bcaMinOpenSpacePercentOfPlot)}% ของพื้นที่แปลง (${area(buildingOSR)})`));
      case "PERMEABLE_GREEN":
        return row(t("Permeable planted area", "พื้นที่ปลูกต้นไม้ที่น้ำซึมผ่านได้"), area(design.permeableGreenSqm),
          `≥ ${area(design.requiredPermeableGreenSqm)}`,
          t(`${number(reg.permeableGreenMinPercentOfOsr)}% of required zoning open space (${area(zoneOSR)}). The model counts the planted ground area.`,
            `${number(reg.permeableGreenMinPercentOfOsr)}% ของพื้นที่ว่างตามผังเมือง (${area(zoneOSR)}) แบบจำลองนับพื้นที่ปลูกต้นไม้ระดับพื้นดิน`));
      case "SETBACK_PERIMETER":
        return row(t("Boundary and fire setbacks", "ระยะร่นจากแนวเขตและเพื่อป้องกันอัคคีภัย"),
          metres(design.appliedSetbackM), `≥ ${metres(setback)}`,
          t(`Height/size tier: ${metres(baseSetback)}. Additional modeled narrow-road front constraint: ${metres(reg.narrowRoadExtraSetbackM)}.`,
            `เกณฑ์ตามความสูงและขนาดอาคาร: ${metres(baseSetback)} เกณฑ์ด้านหน้าสำหรับถนนแคบตามแบบจำลอง: ${metres(reg.narrowRoadExtraSetbackM)}`));
      case "HEIGHT_PLANE_2X":
        return row(t("Road-based height plane", "ระนาบจำกัดความสูงจากถนน"),
          critical ? t(`Floor ${critical.floor} governs. Clearance: ${metres(critical.headroom)}.`, `ชั้น ${critical.floor} เป็นชั้นควบคุม ระยะเผื่อ: ${metres(critical.headroom)}`)
            : t("No floors to measure.", "ไม่มีชั้นอาคารให้วัด"),
          t("Height at each corner ≤ 2 × (right-of-way + distance from the frontage line).", "ความสูงแต่ละมุม ≤ 2 × (ความกว้างเขตทาง + ระยะจากแนวด้านติดถนน)"),
          t(`Tallest modeled floor: ${metres(design.maxBuildingHeightM)}. The check uses a 0.15 m geometric tolerance.`,
            `ชั้นสูงสุดในแบบจำลอง: ${metres(design.maxBuildingHeightM)} การตรวจใช้ค่าคลาดเคลื่อนทางเรขาคณิต 0.15 ม.`));
      default:
        return row(item.label, item.actualText, item.requirementText, "");
    }
  });
}
