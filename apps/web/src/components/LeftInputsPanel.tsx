"use client";

import { useState } from "react";
import * as turf from "@turf/turf";
import {
  ArrowRight,
  Brush,
  ChevronDown,
  LocateFixed,
  MousePointer2,
  Route,
  TrainFront,
  Undo2,
  Wand2,
  X,
} from "lucide-react";
import { ALL_BUILDING_TYPES, PRESET_P3_SITES, type LngLat } from "@gmach/zoning-engine";
import { localMessage, presetName, useLanguage } from "@/lib/locale";
import {
  getAnalysisBlockReason,
  getSiteBlockReason,
  useStudioStore,
} from "@/store/useStudioStore";
import { StudioSelect, useDismissPopover } from "./StudioSelect";

export function formatArea(value: number, digits = 0) {
  return value.toLocaleString("en-US", { maximumFractionDigits: digits });
}

function LocatePlot() {
  const { locale, t } = useLanguage();
  const stations = useStudioStore((s) => s.stationsGeoJson);
  const locateSite = useStudioStore((s) => s.locateSite);
  const [search, setSearch] = useState("");
  const [listOpen, setListOpen] = useState(false);
  const [error, setError] = useState(false);
  const boxRef = useDismissPopover(listOpen, () => setListOpen(false));

  const term = search.trim().toLowerCase();
  const matches =
    term.length > 1
      ? (stations?.features ?? [])
          .filter((station) =>
            [
              station.properties?.name,
              station.properties?.name_en,
              station.properties?.name_th,
            ].some((label) => typeof label === "string" && label.toLowerCase().includes(term))
          )
          .slice(0, 6)
      : [];

  function goToCoordinate() {
    const parts = search.trim().split(/[,\s]+/);
    const [lat, lng] = parts.map(Number);
    if (
      parts.length !== 2 ||
      !(lat >= 13.4 && lat <= 14.2 && lng >= 100.2 && lng <= 101)
    ) {
      setError(true);
      return;
    }
    setError(false);
    setListOpen(false);
    locateSite([lng, lat]);
  }

  return (
    <details className="group studio-section py-3">
      <summary className="studio-label flex list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
        <span>{t("Find a location", "ค้นหาตำแหน่ง")}</span>
        <ChevronDown
          size={15}
          className="text-[var(--muted)] transition-transform duration-150 group-open:rotate-180"
        />
      </summary>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          goToCoordinate();
        }}
        className="mt-3"
      >
        <label className="sr-only" htmlFor="locate-site">
          {t("BTS or MRT station, or coordinates", "สถานี BTS หรือ MRT หรือพิกัด")}
        </label>
        <div ref={boxRef} className="relative">
          <div className="flex gap-1.5">
            <div className="relative flex-1">
              <input
                id="locate-site"
                className="studio-field w-full pr-7"
                placeholder={t(
                  "Station or latitude, longitude",
                  "สถานี หรือละติจูด, ลองจิจูด"
                )}
                value={search}
                onFocus={() => setListOpen(true)}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setError(false);
                  setListOpen(true);
                }}
              />
              {search && (
                <button
                  type="button"
                  aria-label={t("Clear search", "ล้างคำค้นหา")}
                  onClick={() => {
                    setSearch("");
                    setError(false);
                  }}
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-[var(--muted)] hover:bg-black/5 hover:text-[var(--ink)]"
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <button
              className="studio-button px-2.5"
              type="submit"
              title={t("Go to coordinates", "ไปยังพิกัด")}
              aria-label={t("Go to coordinates", "ไปยังพิกัด")}
            >
              <LocateFixed size={15} />
            </button>
          </div>

          {listOpen && matches.length > 0 && (
            <ul className="studio-popover studio-scroll absolute top-full right-0 left-0 z-40 mt-1.5 max-h-52 overflow-y-auto p-1">
              {matches.map((item, index) => {
                const name = String(
                  (locale === "th"
                    ? item.properties?.name_th
                    : item.properties?.name_en) ??
                    item.properties?.name ??
                    item.properties?.name_en ??
                    ""
                );
                return (
                  <li key={index}>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium hover:bg-[var(--mint)] hover:text-[var(--green)]"
                      onClick={() => {
                        setSearch(name);
                        setListOpen(false);
                        setError(false);
                        locateSite(item.geometry.coordinates as LngLat);
                      }}
                    >
                      <TrainFront size={13} className="shrink-0 text-[var(--green)]" />
                      <span className="truncate">{name}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {error && (
          <p className="studio-note mt-2" role="alert">
            {t(
              "Choose a station or enter Bangkok coordinates, for example 13.7586, 100.5330.",
              "เลือกสถานีหรือกรอกพิกัดในกรุงเทพฯ เช่น 13.7586, 100.5330"
            )}
          </p>
        )}
      </form>
    </details>
  );
}

function SitePanel() {
  const { locale, t } = useLanguage();
  const state = useStudioStore();
  const blocked = getSiteBlockReason(state);
  const drawing = state.toolMode === "DRAW_PLOT";
  const { regulatory } = state.evaluation;
  const site = state.siteContext;

  const shortTypeLabel: Record<string, string> = {
    CONDO: t("Condo", "คอนโด"),
    OFFICE: t("Office", "สำนักงาน"),
    MIXED_USE: t("Mixed", "ผสมผสาน"),
    HOTEL: t("Hotel", "โรงแรม"),
    COMMERCIAL: t("Retail", "ค้าปลีก"),
  };

  const presetOptions = [
    ...(state.activePresetId === null
      ? [{ value: "custom", label: t("Custom parcel", "แปลงที่กำหนดเอง"), meta: t("Drawn", "วาดเอง") }]
      : []),
    ...PRESET_P3_SITES.map((preset) => ({
      value: preset.id,
      label: presetName(preset.id, preset.name, locale),
      meta: shortTypeLabel[preset.defaultBuildingType] ?? preset.defaultBuildingType,
    })),
  ];

  return (
    <>
      <h1 className="studio-title">{t("Choose the site", "เลือกที่ตั้งโครงการ")}</h1>
      <p className="studio-muted mt-2">
        {t(
          "Draw a parcel in Bangkok Commercial Zone P.3 or explore a worked example.",
          "วาดแปลงในเขตพาณิชยกรรม พ.3 ของกรุงเทพฯ หรือเปิดแปลงตัวอย่าง"
        )}
      </p>
      {!drawing && (
        <>
          <section className="studio-section">
            <label className="studio-label block" htmlFor="example-parcel">
              {t("Example parcels", "แปลงตัวอย่าง")}
            </label>
            <StudioSelect
              id="example-parcel"
              ariaLabel={t("Example parcels", "แปลงตัวอย่าง")}
              value={state.activePresetId ?? "custom"}
              options={presetOptions}
              onChange={(val) => {
                if (val !== "custom") state.selectPresetSite(val, false);
              }}
              className="mt-2"
            />
          </section>
          <LocatePlot />
        </>
      )}
      <section className="studio-section">
        <div className="flex items-center justify-between gap-2">
          <h2 className="studio-label">{t("Parcel outline", "ขอบเขตแปลง")}</h2>
          <span className="studio-kicker">
            {drawing ? state.draftPolygonLngLat.length : state.plotPolygonLngLat.length}{" "}
            {t("corners", "จุดมุม")}
          </span>
        </div>
        <p className="studio-muted mt-2">
          {drawing
            ? t(
                "Place each corner on the map, then click the first point or finish below.",
                "วางจุดมุมบนแผนที่ แล้วคลิกจุดแรกหรือกดยืนยันด้านล่าง"
              )
            : t(
                "Drag the corners to reshape the parcel. Click an edge length to add a corner.",
                "ลากจุดมุมเพื่อปรับแปลง คลิกที่ระยะด้านเพื่อเพิ่มจุดมุม"
              )}
        </p>
        {drawing ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            <button
              className="studio-button studio-primary flex-1"
              type="button"
              disabled={state.draftPolygonLngLat.length < 3}
              onClick={state.finishDraftPolygon}
            >
              {t("Finish outline", "ยืนยันขอบแปลง")}
            </button>
            <button
              className="studio-button"
              type="button"
              title={t("Undo last corner", "เลิกทำจุดมุมล่าสุด")}
              aria-label={t("Undo last corner", "เลิกทำจุดมุมล่าสุด")}
              disabled={!state.draftPolygonLngLat.length}
              onClick={state.undoDraftPoint}
            >
              <Undo2 size={15} />
            </button>
            <button
              className="studio-button"
              type="button"
              title={t("Cancel drawing", "ยกเลิกการวาด")}
              aria-label={t("Cancel drawing", "ยกเลิกการวาด")}
              onClick={state.cancelDraftPolygon}
            >
              <X size={15} />
            </button>
          </div>
        ) : (
          <button
            className="studio-button mt-3 w-full"
            type="button"
            onClick={state.startDrawingNewPlot}
          >
            <Brush size={15} /> {t("Draw a new parcel", "วาดแปลงใหม่")}
          </button>
        )}
        {state.drawingError && (
          <div className="studio-note mt-2" role="alert">
            <p>{localMessage(state.drawingError, locale)}</p>
            {state.draftPolygonLngLat.length >= 3 && (
              <button
                type="button"
                onClick={state.autoFixDraftPolygon}
                className="studio-button studio-primary mt-2 w-full py-1.5 text-xs"
              >
                <Wand2 size={14} />{" "}
                {t("Auto-fix overlapping edges", "แก้ขอบแปลงตัดกันอัตโนมัติ")}
              </button>
            )}
          </div>
        )}
      </section>
      {!drawing && (
        <section className="studio-section">
          <h2 className="studio-label">{t("Site profile", "ข้อมูลที่ดิน")}</h2>
          <dl className="mt-2.5 grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-[var(--line)] bg-[var(--white)] px-3 py-2">
              <dt className="studio-kicker">{t("Land area", "พื้นที่ดิน")}</dt>
              <dd className="mt-0.5 text-lg font-semibold tracking-tight tabular-nums">
                {formatArea(regulatory.plotAreaSqm)} m²
              </dd>
            </div>
            <div className="rounded-lg border border-[var(--line)] bg-[var(--white)] px-3 py-2">
              <dt className="studio-kicker">{t("Planning zone", "เขตผังเมือง")}</dt>
              <dd className="mt-0.5 text-lg font-semibold tracking-tight">
                {!state.gisLoaded
                  ? "..."
                  : site.inP3Zone
                    ? site.subzoneCodeTh ?? "P.3"
                    : t("Outside P.3", "นอกเขต พ.3")}
              </dd>
            </div>
          </dl>
          {site.nearestStationDistanceM !== null && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5">
              <p className="studio-muted">
                {Math.round(site.nearestStationDistanceM)} {t("m to", "ม. ถึง")}{" "}
                {site.nearestStationName ?? t("nearest transit", "สถานีที่ใกล้ที่สุด")}
              </p>
              {site.within500mTransit && (
                <span className="rounded-full bg-[var(--mint)] px-2 py-0.5 text-[10px] font-semibold text-[var(--green)]">
                  {t("<=500m Transit", "<=500ม. รถไฟฟ้า")}
                </span>
              )}
            </div>
          )}
          {blocked && (
            <div className="studio-note mt-3" role="status">
              <p>
                {localMessage(blocked, locale)}{" "}
                {state.gisError && (
                  <button
                    className="underline"
                    type="button"
                    onClick={state.loadGisDatasets}
                  >
                    {t("Retry", "ลองอีกครั้ง")}
                  </button>
                )}
              </p>
              {!site.simpleOutline && (
                <button
                  type="button"
                  onClick={state.autoFixPlotOutline}
                  className="studio-button studio-primary mt-2 w-full py-1.5 text-xs"
                >
                  <Wand2 size={14} />{" "}
                  {t("Auto-fix overlapping edges", "แก้ขอบแปลงตัดกันอัตโนมัติ")}
                </button>
              )}
            </div>
          )}
        </section>
      )}
    </>
  );
}

export function ProjectInputs({ inStudy = false }: { inStudy?: boolean }) {
  const { locale, t } = useLanguage();
  const state = useStudioStore();
  const site = state.siteContext;
  const spec = state.evaluation.buildingSpec;
  const preset = PRESET_P3_SITES.find(({ id }) => id === state.activePresetId);
  const exampleWidth = state.roadWidthM === preset?.defaultRoadWidthM;

  const ring = state.plotPolygonLngLat;
  const edgeOptions = ring.map((coordA, index) => {
    const coordB = ring[(index + 1) % ring.length];
    const lenM =
      ring.length >= 2
        ? turf.distance(turf.point(coordA), turf.point(coordB), { units: "meters" })
        : 0;
    return {
      value: String(index),
      label: `${t("Edge", "ด้าน")} ${index + 1}`,
      meta: `${lenM.toFixed(1)} m`,
    };
  });

  return (
    <>
      <section className="studio-section">
        <h2 className="studio-label flex items-center gap-2">
          <Route size={15} className="text-[var(--green)]" />{" "}
          {t("Frontage", "ด้านติดถนน")}
        </h2>
        <p className="studio-muted mt-1">
          {t(
            "Select the plot edge that faces the public road.",
            "เลือกด้านแปลงที่ติดถนนสาธารณะ"
          )}
        </p>
        <div className="mt-3 flex gap-2">
          <StudioSelect
            ariaLabel={t("Fronting plot edge", "ด้านแปลงติดถนน")}
            value={String(state.frontEdgeIndex)}
            options={edgeOptions}
            onChange={(val) => state.setFrontEdgeIndex(Number(val))}
            className="flex-1"
          />
          {inStudy && (
            <button
              className="studio-button shrink-0"
              type="button"
              aria-pressed={state.toolMode === "PICK_FRONT_EDGE"}
              onClick={() =>
                state.setToolMode(
                  state.toolMode === "PICK_FRONT_EDGE"
                    ? "SELECT_EDIT"
                    : "PICK_FRONT_EDGE"
                )
              }
            >
              <MousePointer2 size={14} /> {t("Pick on map", "เลือกบนแผนที่")}
            </button>
          )}
        </div>
        <label className="studio-label mt-3 flex items-center justify-between gap-2">
          <span>{t("Right-of-way (m)", "ความกว้างเขตทาง (ม.)")}</span>
          <input
            className="studio-field w-24 text-right tabular-nums"
            type="number"
            min={1}
            max={100}
            step="any"
            placeholder={t("Width", "ความกว้าง")}
            value={
              state.roadWidthOverridden || site.detectedRoadWidthKnown
                ? state.roadWidthM
                : ""
            }
            onChange={(event) =>
              event.currentTarget.value
                ? state.setRoadWidthM(event.currentTarget.valueAsNumber)
                : state.resetRoadToDetected()
            }
          />
        </label>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <span className="studio-muted">
            {state.roadWidthOverridden
              ? exampleWidth
                ? t("Example width", "ความกว้างตัวอย่าง")
                : t("Width override", "ความกว้างที่กำหนดเอง")
              : site.detectedRoadWidthKnown
                ? site.detectedRoadName ?? t("BMA road data", "ข้อมูลถนนของ กทม.")
                : t("Width unavailable for this edge", "ไม่พบความกว้างเขตทางด้านนี้")}
          </span>
          {state.roadWidthOverridden && site.detectedRoadWidthKnown && (
            <button
              type="button"
              className="text-xs font-semibold text-[var(--green)] underline"
              onClick={state.resetRoadToDetected}
            >
              {t("Use mapped width", "ใช้ความกว้างจากแผนที่")}
            </button>
          )}
        </div>
      </section>

      <section className="studio-section">
        <h2 className="studio-label">{t("Building type", "ประเภทอาคาร")}</h2>
        <div className="mt-2.5 grid grid-cols-2 gap-1.5">
          {ALL_BUILDING_TYPES.map((type) => (
            <button
              className="studio-button justify-start text-left"
              type="button"
              key={type.id}
              aria-pressed={state.buildingType === type.id}
              onClick={() => state.setBuildingType(type.id)}
            >
              {locale === "th"
                ? type.labelTh
                : type.id === "MIXED_USE"
                  ? "Mixed use"
                  : type.id === "COMMERCIAL"
                    ? "Retail"
                    : type.id === "OFFICE"
                      ? "Office"
                      : type.id === "HOTEL"
                        ? "Hotel"
                        : type.labelEn}
            </button>
          ))}
        </div>
      </section>

      {inStudy && (
        <details className="group studio-section">
          <summary className="studio-label flex list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
            <span>{t("Scenario overrides", "ปรับสมมติฐานโครงการ")}</span>
            <ChevronDown
              size={15}
              className="text-[var(--muted)] transition-transform duration-150 group-open:rotate-180"
            />
          </summary>
          <label className="studio-label mt-3 flex items-center justify-between gap-2">
            <span>{t("Floor count", "จำนวนชั้น")}</span>
            <input
              type="number"
              className="studio-field w-24 text-right tabular-nums"
              min={2}
              max={45}
              placeholder={t("Auto", "อัตโนมัติ")}
              value={state.targetFloorsOverride ?? ""}
              onChange={(event) =>
                state.setTargetFloorsOverride(
                  event.currentTarget.value
                    ? event.currentTarget.valueAsNumber
                    : null
                )
              }
            />
          </label>
          {state.targetFloorsOverride !== null && (
            <button
              className="mt-2 text-xs font-semibold text-[var(--green)] underline"
              type="button"
              onClick={() => state.setTargetFloorsOverride(null)}
            >
              {t("Reset to automatic", "คืนค่าอัตโนมัติ")}
            </button>
          )}
          {spec.isPublicBuildingEligibleForBonus && (
            <div className="mt-4">
              <label className="studio-label flex items-center gap-2">
                <input
                  className="accent-[var(--green)]"
                  type="checkbox"
                  checked={state.enablePublicParkFarBonus}
                  onChange={(event) =>
                    state.setEnablePublicParkFarBonus(event.target.checked)
                  }
                />{" "}
                {t(
                  "Section 53 public-space FAR bonus",
                  "โบนัส FAR สำหรับพื้นที่เปิดโล่งสาธารณะตามมาตรา 53"
                )}
              </label>
              {state.enablePublicParkFarBonus && (
                <label className="studio-label mt-3 flex items-center justify-between gap-2">
                  <span>{t("Public space (m²)", "พื้นที่สาธารณะ (ตร.ม.)")}</span>
                  <input
                    type="number"
                    className="studio-field w-24 text-right tabular-nums"
                    min={0}
                    value={state.publicOpenSpaceSqm}
                    onChange={(event) =>
                      state.setPublicOpenSpaceSqm(Number(event.currentTarget.value))
                    }
                  />
                </label>
              )}
            </div>
          )}
        </details>
      )}
    </>
  );
}

export default function LeftInputsPanel() {
  const { locale, t } = useLanguage();
  const step = useStudioStore((s) => s.journeyStep);
  const setStep = useStudioStore((s) => s.setJourneyStep);
  const drawing = useStudioStore((s) => s.toolMode === "DRAW_PLOT");
  const siteBlock = useStudioStore(getSiteBlockReason);
  const analysisBlock = useStudioStore(getAnalysisBlockReason);
  const siteStep = step === "STEP_1_PLOT_2D";
  const rules = useStudioStore((s) => s.evaluation.regulatory);
  const simpleOutline = useStudioStore((s) => s.siteContext.simpleOutline);
  const autoFixPlotOutline = useStudioStore((s) => s.autoFixPlotOutline);

  return (
    <>
      <div className="studio-scroll min-h-0 flex-1 overflow-y-auto px-5 py-5 xl:px-6">
        {siteStep ? (
          <SitePanel />
        ) : (
          <>
            <h1 className="studio-title">{t("Set the brief", "กำหนดข้อมูลโครงการ")}</h1>
            <p className="studio-muted mt-2">
              {t(
                "Confirm the fronting road and choose what you want to build.",
                "ยืนยันถนนด้านหน้าและเลือกประเภทอาคาร"
              )}
            </p>
            <ProjectInputs />
            {!analysisBlock && (
              <section className="studio-section">
                <h2 className="studio-label">
                  {t("Planning limits", "ขีดจำกัดตามผังเมือง")}
                </h2>
                <dl className="mt-2.5 grid grid-cols-2 gap-2.5">
                  <div className="rounded-lg border border-[var(--line)] bg-[var(--white)] px-3 py-2">
                    <dt className="studio-kicker">{t("Base FAR", "FAR พื้นฐาน")}</dt>
                    <dd className="mt-1 font-semibold tabular-nums">
                      {rules.baseFar.toFixed(1)} : 1
                    </dd>
                  </div>
                  <div className="rounded-lg border border-[var(--line)] bg-[var(--white)] px-3 py-2">
                    <dt className="studio-kicker">
                      {t("FAR area cap", "พื้นที่สูงสุดตาม FAR")}
                    </dt>
                    <dd className="mt-1 font-semibold tabular-nums">
                      {formatArea(rules.maxAllowableGfaSqm)} m²
                    </dd>
                  </div>
                </dl>
                <p className="studio-muted mt-2">
                  {t(
                    "Setbacks, height, and open space can reduce the achievable floor area.",
                    "ระยะร่น ความสูง และพื้นที่ว่างอาจทำให้พื้นที่อาคารที่สร้างได้ลดลง"
                  )}
                </p>
              </section>
            )}
            {analysisBlock && (
              <div className="studio-note mt-3" role="status">
                <p>{localMessage(analysisBlock, locale)}</p>
                {!simpleOutline && (
                  <button
                    type="button"
                    onClick={autoFixPlotOutline}
                    className="studio-button studio-primary mt-2 w-full py-1.5 text-xs"
                  >
                    <Wand2 size={14} />{" "}
                    {t("Auto-fix overlapping edges", "แก้ขอบแปลงตัดกันอัตโนมัติ")}
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>
      <footer className="shrink-0 border-t border-[var(--line)] bg-[var(--paper)] px-5 py-3 xl:px-6">
        <button
          className="studio-button studio-primary w-full justify-between"
          type="button"
          disabled={siteStep ? drawing || !!siteBlock : !!analysisBlock}
          onClick={() =>
            setStep(siteStep ? "STEP_2_ROAD_TYPE" : "STEP_3_3D_DESIGN")
          }
        >
          <span>
            {siteStep
              ? t("Continue to project brief", "ไปยังข้อมูลโครงการ")
              : t("Open 3D study", "เปิดผลการศึกษา 3 มิติ")}
          </span>
          <ArrowRight size={15} />
        </button>
      </footer>
    </>
  );
}
