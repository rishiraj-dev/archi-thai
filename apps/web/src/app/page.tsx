"use client";

import { useEffect } from "react";
import { Wand2 } from "lucide-react";
import { useLanguage, useLocale } from "@/lib/locale";
import dynamic from "next/dynamic";
import TopToolbar, { MapViewControls, PresentationPlate } from "@/components/TopToolbar";
import LeftInputsPanel from "@/components/LeftInputsPanel";
import RightAnalysisPanel from "@/components/RightAnalysisPanel";
import CameraControlPod from "@/components/CameraControlPod";
import { useStudioStore } from "@/store/useStudioStore";

function MapLoading() {
  const { t } = useLanguage();
  return <div className="grid h-full place-items-center text-sm text-[var(--muted)]">{t("Loading Bangkok map…", "กำลังโหลดแผนที่กรุงเทพฯ…")}</div>;
}

const MapStudioCanvas = dynamic(() => import("@/components/MapStudioCanvas"), {
  ssr: false,
  loading: MapLoading,
});

export default function HomePage() {
  const { t } = useLanguage();
  useEffect(() => {
    try {
      if (localStorage.getItem("bangkok-studio-language") === "th") useLocale.getState().setLocale("th");
    } catch { /* Storage can be disabled by the browser. */ }
  }, []);
  const step = useStudioStore((s) => s.journeyStep);
  const presenting = useStudioStore((s) => s.isPresenting);
  const editingSite = useStudioStore((s) => s.toolMode === "RESHAPE_PLOT");
  const drawingSite = useStudioStore((s) => s.toolMode === "DRAW_PLOT");
  const simpleOutline = useStudioStore((s) => s.siteContext.simpleOutline);
  const autoFixPlotOutline = useStudioStore((s) => s.autoFixPlotOutline);
  return (
    <main className="flex h-dvh w-full flex-col overflow-hidden">
      {!presenting && <TopToolbar />}
      <div className={`grid min-h-0 flex-1 ${presenting ? "grid-cols-1 grid-rows-1" :
        "grid-cols-1 grid-rows-[minmax(0,1fr)_minmax(0,44%)] md:grid-cols-[minmax(308px,27%)_minmax(0,1fr)] md:grid-rows-1 xl:grid-cols-[355px_minmax(0,1fr)]"}`}>
        <aside className={`relative z-20 col-start-1 row-start-2 min-h-0 flex-col border-t border-[var(--line)] bg-[var(--paper)] md:row-start-1 md:border-t-0 md:border-r ${presenting ? "hidden" : "flex"}`}>
          {step === "STEP_3_3D_DESIGN" ? <RightAnalysisPanel /> : <LeftInputsPanel />}
        </aside>
        <section aria-label={t("Site map", "แผนที่แปลง")} className={`relative col-start-1 row-start-1 min-h-0 min-w-0 overflow-hidden bg-[#eceadf] ${presenting ? "" : "md:col-start-2"}`}>
          <div className="absolute inset-0"><MapStudioCanvas /></div>
          {presenting && <PresentationPlate />}
          <MapViewControls />
          {!presenting && !drawingSite && !simpleOutline ? (
            <div className="studio-map-chrome pointer-events-auto absolute top-14 right-2 z-20 flex items-center gap-2 border-[#e6d3b8] bg-[#faf0e1]/95 px-2.5 py-1.5 text-xs text-[#784528] md:right-4">
              <span>{t("Plot edges cross", "ขอบแปลงตัดกัน")}</span>
              <button
                type="button"
                onClick={autoFixPlotOutline}
                className="studio-button studio-primary px-2.5 py-1 text-[11px]"
              >
                <Wand2 size={12} /> {t("Auto-fix", "แก้อัตโนมัติ")}
              </button>
            </div>
          ) : editingSite && !presenting ? (
            <div className="studio-map-chrome pointer-events-none absolute top-14 right-2 px-2.5 py-1.5 text-xs md:right-4">{t("Drag a corner or click an edge to add one", "ลากจุดมุมหรือคลิกด้านเพื่อเพิ่มจุดมุม")}</div>
          ) : null}
          <div className="pointer-events-none absolute inset-x-2 bottom-6 z-10 flex justify-center md:bottom-7">
            <CameraControlPod />
          </div>
        </section>
      </div>
    </main>
  );
}
