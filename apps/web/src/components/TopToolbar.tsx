"use client";

import { useState } from "react";
import { ArrowLeft, Box, Check, ChevronDown, Globe, Layers3, MapPin } from "lucide-react";
import { PRESET_P3_SITES } from "@gmach/zoning-engine";
import {
  getAnalysisBlockReason,
  getSiteBlockReason,
  useStudioStore,
  type BasemapAlbedoMode,
  type JourneyStep,
} from "@/store/useStudioStore";
import { formatArea } from "./LeftInputsPanel";
import { StudioSelect, useDismissPopover } from "./StudioSelect";
import { conceptTitle, useLanguage, useLocale } from "@/lib/locale";

const steps: { id: JourneyStep; label: string }[] = [
  { id: "STEP_1_PLOT_2D", label: "Site" },
  { id: "STEP_2_ROAD_TYPE", label: "Brief" },
  { id: "STEP_3_3D_DESIGN", label: "3D study" },
];

function LanguagePicker() {
  const { locale, setLocale } = useLocale();
  return (
    <StudioSelect
      compact
      align="right"
      ariaLabel="Language / ภาษา"
      leadingIcon={<Globe size={13} />}
      value={locale}
      options={[
        { value: "en", label: "English" },
        { value: "th", label: "ไทย" },
      ]}
      onChange={(val) => setLocale(val === "th" ? "th" : "en")}
      className="w-[7.2rem]"
    />
  );
}

export default function TopToolbar() {
  const { t } = useLanguage();
  const step = useStudioStore((s) => s.journeyStep);
  const setStep = useStudioStore((s) => s.setJourneyStep);
  const drawing = useStudioStore((s) => s.toolMode === "DRAW_PLOT");
  const siteBlocked = useStudioStore(getSiteBlockReason);
  const analysisBlocked = useStudioStore(getAnalysisBlockReason);
  const current = steps.findIndex(({ id }) => id === step);

  return (
    <header className="relative z-30 flex min-h-[3.35rem] shrink-0 flex-wrap items-center justify-between gap-x-3 border-b border-[var(--line)] bg-[var(--paper)] px-4 py-2 md:px-6">
      <div className="flex items-center gap-2.5">
        <span className="grid size-8 place-items-center rounded-lg bg-[var(--green)] text-[var(--white)] shadow-xs">
          <Box size={17} />
        </span>
        <div>
          <div className="text-sm leading-none font-semibold tracking-tight">
            {t("Bangkok Zoning Studio", "สตูดิโอผังเมืองกรุงเทพฯ")}
          </div>
          <div className="studio-kicker mt-1 hidden sm:block">
            {t("Commercial Zone P.3", "เขตพาณิชยกรรม พ.3")}
          </div>
        </div>
      </div>

      <nav
        className="flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--white)] p-1 sm:gap-1.5"
        aria-label={t("Project stages", "ขั้นตอนโครงการ")}
      >
        {steps.map(({ id, label }, index) => {
          const isCurrent = id === step;
          const isCompleted = index < current;
          return (
            <button
              key={id}
              type="button"
              aria-current={isCurrent ? "step" : undefined}
              disabled={
                drawing ||
                (index === 1 && current === 0 && !!siteBlocked) ||
                (index === 2 && (current === 0 || !!analysisBlocked))
              }
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold text-[var(--muted)] transition-colors hover:bg-[var(--mint)] aria-[current=step]:bg-[var(--mint)] aria-[current=step]:text-[var(--green)]"
              onClick={() => setStep(id)}
            >
              <span
                className={`inline-flex size-[1.15rem] items-center justify-center rounded-full border text-[10px] ${
                  isCurrent
                    ? "border-[var(--green)] bg-[var(--green)] text-white"
                    : isCompleted
                      ? "border-[#8fb09d] bg-[var(--mint)] text-[var(--green)]"
                      : "border-[#c4cec6] text-[var(--muted)]"
                }`}
              >
                {isCompleted ? <Check size={11} /> : index + 1}
              </span>
              {t(label, ["ที่ตั้ง", "ข้อมูลโครงการ", "ผลการศึกษา 3 มิติ"][index])}
            </button>
          );
        })}
      </nav>

      <LanguagePicker />
    </header>
  );
}

const basemaps: { value: BasemapAlbedoMode; label: string }[] = [
  { value: "SATELLITE", label: "Satellite" },
  { value: "WARM_STUDIO", label: "Street map" },
  { value: "LOW_POLY_RENDER", label: "Architectural" },
];

function MiniSwitch({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors ${
        checked ? "bg-[var(--green)]" : "bg-[#cbd0c6]"
      }`}
    >
      <span
        className={`size-3 rounded-full bg-white shadow-xs transition-transform ${
          checked ? "translate-x-3" : "translate-x-0"
        }`}
      />
    </span>
  );
}

export function MapViewControls() {
  const { t } = useLanguage();
  const state = useStudioStore();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useDismissPopover(menuOpen, () => setMenuOpen(false));

  const study = state.journeyStep === "STEP_3_3D_DESIGN";
  const scene = state.showAllowedEnvelope
    ? state.showConcept
      ? "BOTH"
      : "ENVELOPE"
    : "CONCEPT";

  const activeBasemapLabel = t(
    basemaps.find((b) => b.value === state.basemapAlbedo)?.label ?? "Satellite",
    {
      WARM_STUDIO: "แผนที่ถนน",
      SATELLITE: "ภาพดาวเทียม",
      LOW_POLY_RENDER: "ภาพสถาปัตยกรรม",
    }[state.basemapAlbedo]
  );

  return (
    <div className="pointer-events-none absolute inset-x-2 top-2 z-20 flex flex-wrap items-start justify-between gap-2 md:inset-x-4 md:top-4">
      {study && !state.isPresenting ? (
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="studio-map-chrome pointer-events-auto flex p-1"
            aria-label={t("3D content", "องค์ประกอบ 3 มิติ")}
          >
            {(
              [
                ["CONCEPT", "Concept"],
                ["ENVELOPE", "Envelope"],
                ["BOTH", "Both"],
              ] as const
            ).map(([value, label]) => (
              <button
                className="studio-map-control"
                type="button"
                key={value}
                aria-pressed={scene === value}
                onClick={() => state.setSceneView(value)}
              >
                {t(
                  label,
                  {
                    CONCEPT: "แบบแนวคิด",
                    ENVELOPE: "ขอบเขตอาคาร",
                    BOTH: "ทั้งสองอย่าง",
                  }[value]
                )}
              </button>
            ))}
          </div>
          {state.show3dContext && (
            <div className="studio-map-chrome pointer-events-auto flex items-center gap-2 px-3 py-1.5 text-xs">
              <span className="font-medium text-[var(--muted)]">{t("Radius", "รัศมี")}</span>
              <input
                type="range"
                min={100}
                max={600}
                step={20}
                value={state.contextRadiusM}
                aria-label={t("3D render radius in meters", "รัศมีการแสดงผล 3 มิติ (เมตร)")}
                onChange={(e) => state.setContextRadiusM(Number(e.currentTarget.value))}
                className="h-1.5 w-20 cursor-pointer accent-[var(--green)] sm:w-24"
              />
              <span className="min-w-[2.9rem] text-right font-semibold tabular-nums">
                {state.contextRadiusM}m
              </span>
            </div>
          )}
        </div>
      ) : (
        <div />
      )}

      <div ref={menuRef} className="pointer-events-auto relative ml-auto">
        <button
          type="button"
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          onClick={() => setMenuOpen((prev) => !prev)}
          className="studio-map-chrome studio-map-control gap-2 px-3 py-1.5 font-semibold"
        >
          <Layers3 size={15} className="text-[var(--green)]" />
          <span>{t("Map style", "รูปแบบแผนที่")}</span>
          <span className="hidden rounded bg-[var(--mint)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--green)] sm:inline">
            {activeBasemapLabel}
          </span>
          <ChevronDown
            size={14}
            className={`text-[var(--muted)] transition-transform duration-150 ${
              menuOpen ? "rotate-180 text-[var(--green)]" : ""
            }`}
          />
        </button>

        {menuOpen && (
          <div
            role="menu"
            className="studio-popover absolute top-full right-0 z-50 mt-1.5 w-60 p-2"
          >
            <div className="studio-kicker px-2 pt-0.5 pb-1">
              {t("Basemap", "พื้นหลังแผนที่")}
            </div>
            <div className="grid gap-0.5">
              {basemaps
                .filter(({ value }) => study || value !== "LOW_POLY_RENDER")
                .map(({ value, label }) => {
                  const active =
                    state.basemapAlbedo === value ||
                    (!study &&
                      state.basemapAlbedo === "LOW_POLY_RENDER" &&
                      value === "WARM_STUDIO");
                  return (
                    <button
                      key={value}
                      type="button"
                      role="menuitemradio"
                      aria-checked={active}
                      onClick={() => {
                        state.setBasemapAlbedo(value);
                        setMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs transition-colors ${
                        active
                          ? "bg-[var(--mint)] font-semibold text-[var(--green)]"
                          : "font-medium text-[var(--ink)] hover:bg-[#eff2ea]"
                      }`}
                    >
                      <span>
                        {t(
                          label,
                          {
                            WARM_STUDIO: "แผนที่ถนน",
                            SATELLITE: "ภาพดาวเทียม",
                            LOW_POLY_RENDER: "ภาพสถาปัตยกรรม",
                          }[value]
                        )}
                      </span>
                      {active && <Check size={14} className="text-[var(--green)]" />}
                    </button>
                  );
                })}
            </div>

            {(study || !state.isPresenting) && (
              <div className="my-1.5 border-t border-[var(--line)]" />
            )}

            {study && (
              <div className="grid gap-1">
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={state.show3dContext}
                  onClick={state.toggle3dContext}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs font-medium hover:bg-[#eff2ea]"
                >
                  <span>{t("3D surroundings", "อาคารโดยรอบ 3 มิติ")}</span>
                  <MiniSwitch checked={state.show3dContext} />
                </button>

                {state.show3dContext && (
                  <div className="mx-1 rounded-md border border-[var(--line)] bg-[var(--paper)] px-2.5 py-2 text-xs">
                    <div className="flex items-center justify-between font-medium">
                      <span className="text-[var(--muted)]">
                        {t("3D render radius", "รัศมี 3 มิติ")}
                      </span>
                      <span className="font-semibold tabular-nums text-[var(--green)]">
                        {state.contextRadiusM} m
                      </span>
                    </div>
                    <input
                      type="range"
                      min={100}
                      max={600}
                      step={20}
                      value={state.contextRadiusM}
                      onChange={(e) => state.setContextRadiusM(Number(e.currentTarget.value))}
                      className="mt-1.5 h-1.5 w-full cursor-pointer accent-[var(--green)]"
                    />
                    <div className="mt-1.5 grid grid-cols-3 gap-1">
                      {(
                        [
                          [160, t("Low PC", "เบา")],
                          [320, t("Balanced", "สมดุล")],
                          [520, t("Wide", "กว้าง")],
                        ] as const
                      ).map(([val, lbl]) => (
                        <button
                          key={val}
                          type="button"
                          onClick={() => state.setContextRadiusM(val)}
                          className={`rounded px-1.5 py-1 text-[11px] font-medium transition ${
                            Math.abs(state.contextRadiusM - val) <= 20
                              ? "bg-[var(--mint)] font-semibold text-[var(--green)]"
                              : "bg-black/5 text-[var(--muted)] hover:bg-black/10"
                          }`}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {!state.isPresenting && (
              <div className="mt-0.5 grid gap-0.5">
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={state.showZoningMap}
                  onClick={state.toggleZoningMap}
                  className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs font-medium hover:bg-[#eff2ea]"
                >
                  <span>{t("Zoning overlay", "แสดงผังเมือง")}</span>
                  <MiniSwitch checked={state.showZoningMap} />
                </button>
                {state.journeyStep !== "STEP_1_PLOT_2D" && (
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={state.showBmaRoads}
                    onClick={state.toggleBmaRoads}
                    className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs font-medium hover:bg-[#eff2ea]"
                  >
                    <span>{t("Mapped road widths", "แสดงความกว้างเขตทาง")}</span>
                    <MiniSwitch checked={state.showBmaRoads} />
                  </button>
                )}
              </div>
            )}

            {state.isPresenting && (
              <div className="mt-2 border-t border-[var(--line)] pt-2">
                <LanguagePicker />
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function PresentationPlate() {
  const { locale, t } = useLanguage();
  const design = useStudioStore((s) => s.evaluation.designs[s.selectedDesignIndex]);
  const preset = useStudioStore((s) => s.activePresetId);
  const context = useStudioStore((s) => s.siteContext);
  const spec = useStudioStore((s) => s.evaluation.buildingSpec);
  const setPresenting = useStudioStore((s) => s.setPresenting);
  const neighborhood =
    PRESET_P3_SITES.find((site) => site.id === preset)?.neighborhood ?? "Bangkok";
  const thaiNeighborhoods: Record<string, string> = {
    "Ratchathewi / Phaya Thai": "ราชเทวี / พญาไท",
    "Suan Luang / On Nut": "สวนหลวง / อ่อนนุช",
    "Phaya Thai / Phahonyothin": "พญาไท / พหลโยธิน",
    "Ratchathewi / Phetchaburi": "ราชเทวี / เพชรบุรี",
    Bangkok: "กรุงเทพฯ",
  };
  return (
    <div className="pointer-events-none absolute inset-x-2 top-2 z-20 md:inset-x-4 md:top-4">
      <button
        className="studio-map-chrome studio-map-control pointer-events-auto pl-2.5 pr-3.5 font-semibold"
        type="button"
        onClick={() => setPresenting(false)}
      >
        <ArrowLeft size={15} /> {t("Back to study", "กลับไปยังผลการศึกษา")}
      </button>
      <div className="studio-map-chrome pointer-events-auto mt-2 w-fit max-w-full px-3.5 py-2.5 md:px-4 md:py-3">
        <p className="studio-kicker flex items-center gap-1.5">
          <MapPin size={13} />{" "}
          {t(neighborhood, thaiNeighborhoods[neighborhood] ?? neighborhood)} ·{" "}
          {context.subzoneCodeTh ?? "P.3"}
        </p>
        <h1 className="mt-1 font-serif text-xl tracking-tight md:text-[1.7rem]">
          {conceptTitle(design, locale)}
        </h1>
        <p className="studio-muted mt-1">
          {t(spec.labelEn, spec.labelTh)} · {design.floorCount} {t("floors", "ชั้น")}
        </p>
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 border-t border-[var(--line)] pt-2 text-xs font-semibold">
          <span>
            {formatArea(design.totalGfaSqm)} {t("m² GFA", "ตร.ม. พื้นที่อาคารรวม")}
          </span>
          <span>
            {design.maxBuildingHeightM.toFixed(1)} {t("m tall", "ม. ความสูง")}
          </span>
          <span
            className={
              design.overallPassed ? "text-[var(--green)]" : "text-[var(--rust)]"
            }
          >
            {design.overallPassed
              ? t("Passes modeled rules", "ผ่านเกณฑ์ในแบบจำลอง")
              : t("Has rule conflicts", "มีข้อกำหนดที่ไม่ผ่าน")}
          </span>
        </div>
      </div>
    </div>
  );
}
