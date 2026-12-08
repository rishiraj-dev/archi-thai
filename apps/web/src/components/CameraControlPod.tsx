"use client";

import { Compass, Focus, Hand, Minus, Plus, RotateCw } from "lucide-react";
import { useLanguage } from "@/lib/locale";
import { getEffectiveDragMode, useStudioStore } from "@/store/useStudioStore";

export default function CameraControlPod() {
  const { t } = useLanguage();
  const state = useStudioStore();
  const isStudy = state.journeyStep === "STEP_3_3D_DESIGN";
  const effectiveDrag = getEffectiveDragMode(state);

  return (
    <div
      className="studio-map-chrome pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1 px-1.5 py-1"
      aria-label={t("Map camera", "กล้องแผนที่")}
    >
      {isStudy && (
        <>
          <div
            className="flex items-center gap-0.5 rounded-md bg-black/[0.03] p-0.5"
            title={t(
              "Hold Spacebar to temporarily switch between Pan and Orbit",
              "กด Spacebar ค้างเพื่อสลับระหว่างเลื่อนและหมุนมุมมองชั่วคราว"
            )}
          >
            <button
              className="studio-map-control"
              type="button"
              aria-pressed={effectiveDrag === "PAN"}
              onClick={() => state.setDragControlMode("PAN")}
            >
              <Hand size={14} /> {t("Pan", "เลื่อน")}
            </button>
            <button
              className="studio-map-control"
              type="button"
              aria-pressed={effectiveDrag === "ORBIT"}
              onClick={() => state.setDragControlMode("ORBIT")}
            >
              <Compass size={14} /> {t("Orbit", "หมุนมุมมอง")}
            </button>
            <span
              className={`studio-kbd ml-0.5 mr-1 hidden sm:inline-flex transition-colors ${
                state.spaceInvertDrag
                  ? "!border-[var(--green)] !bg-[var(--green)] !text-white"
                  : ""
              }`}
              aria-hidden="true"
            >
              Space
            </span>
          </div>

          <span className="mx-0.5 hidden h-4 w-px bg-[var(--line)] sm:inline-block" aria-hidden="true" />

          <button
            className="studio-map-control"
            type="button"
            aria-pressed={state.autoOrbit}
            title={t("Slow camera turntable", "หมุนมุมมองอัตโนมัติ")}
            onClick={state.toggleAutoOrbit}
          >
            <RotateCw size={14} className={state.autoOrbit ? "animate-spin" : ""} style={state.autoOrbit ? { animationDuration: "6s" } : undefined} />{" "}
            {t("Spin", "หมุนอัตโนมัติ")}
          </button>
          {!state.isPresenting && (
            <button
              className="studio-map-control"
              type="button"
              onClick={() => state.issueCameraCommand("TO_2D")}
            >
              {t("Plan", "แปลน")}
            </button>
          )}

          <span className="mx-0.5 hidden h-4 w-px bg-[var(--line)] sm:inline-block" aria-hidden="true" />
        </>
      )}

      <div className="flex items-center gap-0.5">
        <button
          className="studio-map-control px-2"
          type="button"
          aria-label={t("Zoom out", "ซูมออก")}
          title={t("Zoom out", "ซูมออก")}
          onClick={() => state.issueCameraCommand("ZOOM_OUT")}
        >
          <Minus size={15} />
        </button>
        <button
          className="studio-map-control px-2"
          type="button"
          aria-label={t("Zoom in", "ซูมเข้า")}
          disabled={state.satelliteZoomLimited}
          title={t("Zoom in", "ซูมเข้า")}
          onClick={() => state.issueCameraCommand("ZOOM_IN")}
        >
          <Plus size={15} />
        </button>
      </div>

      <button
        className="studio-map-control"
        type="button"
        aria-label={isStudy ? t("Frame model", "จัดกรอบอาคาร") : t("Center site", "จัดกึ่งกลางแปลง")}
        title={
          isStudy
            ? t("Frame entire parcel and model", "จัดกรอบแปลงและอาคาร")
            : t("Center the map on the parcel", "จัดแผนที่ให้อยู่กึ่งกลางแปลง")
        }
        onClick={() => state.issueCameraCommand("FIT_PLOT")}
      >
        <Focus size={15} />
        <span className={isStudy ? "hidden sm:inline" : ""}>
          {isStudy ? t("Frame model", "จัดกรอบอาคาร") : t("Center site", "จัดกึ่งกลางแปลง")}
        </span>
      </button>
    </div>
  );
}
