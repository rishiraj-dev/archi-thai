"use client";

import { useState } from "react";
import { Check, ChevronDown, Download, Expand, MousePointer2, Printer, Wand2, X } from "lucide-react";
import type { ConceptDesign } from "@gmach/zoning-engine";
import { getAnalysisBlockReason, useStudioStore } from "@/store/useStudioStore";
import { complianceDetails } from "@/lib/compliance";
import { downloadComplianceReport, printComplianceReport } from "@/lib/complianceReport";
import { conceptTitle, localMessage, useLanguage } from "@/lib/locale";
import { formatArea, ProjectInputs } from "./LeftInputsPanel";

function Checks({ design }: { design: ConceptDesign }) {
  const evaluation = useStudioStore((state) => state.evaluation);
  const { locale, t } = useLanguage();
  const [printBlocked, setPrintBlocked] = useState(false);
  const rows = complianceDetails(evaluation, design, locale);

  return (
    <section className="studio-section">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="studio-label">
          {t("Compliance checklist", "รายการตรวจสอบข้อกำหนด")}
        </h2>
        <div className="flex gap-1">
          <button
            type="button"
            className="studio-button px-2.5 py-1 text-[11px]"
            onClick={() => {
              setPrintBlocked(!printComplianceReport(evaluation, design, locale));
            }}
          >
            <Printer size={13} /> {t("PDF", "พิมพ์ PDF")}
          </button>
          <button
            type="button"
            className="studio-button px-2.5 py-1 text-[11px]"
            onClick={() => {
              downloadComplianceReport(evaluation, design, locale);
            }}
          >
            <Download size={13} /> {t("HTML", "HTML")}
          </button>
        </div>
      </div>

      {printBlocked && (
        <p className="studio-note mt-2" role="status">
          {t(
            "Allow pop-ups to open the print view, or download the HTML report.",
            "อนุญาตหน้าต่างป๊อปอัปเพื่อเปิดหน้าพิมพ์ หรือดาวน์โหลดรายงาน HTML"
          )}
        </p>
      )}

      <div className="mt-2.5 divide-y divide-[var(--line)] rounded-lg border border-[var(--line)] bg-[var(--white)] px-3">
        {rows.map((item) => (
          <details
            key={item.id}
            className="group py-2.5 text-xs"
            open={item.passed ? undefined : true}
          >
            <summary className="flex list-none items-center gap-2 font-medium [&::-webkit-details-marker]:hidden">
              {item.passed ? (
                <Check size={14} className="shrink-0 text-[var(--green)]" />
              ) : (
                <X size={14} className="shrink-0 text-[var(--rust)]" />
              )}
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  item.passed
                    ? "bg-[var(--mint)] text-[var(--green)]"
                    : "bg-[#f8e7e2] text-[var(--rust)]"
                }`}
              >
                {item.passed ? t("Pass", "ผ่าน") : t("Fail", "ไม่ผ่าน")}
              </span>
              <ChevronDown
                size={13}
                className="shrink-0 text-[var(--muted)] transition-transform duration-150 group-open:rotate-180"
              />
            </summary>
            <div className="mt-2 ml-[22px] space-y-1 border-l-2 border-[var(--line)] pl-2.5">
              <p>
                <strong>{t("Proposal:", "ค่าของแบบ:")}</strong> {item.actual}
              </p>
              <p>
                <strong>{t("Requirement:", "เกณฑ์:")}</strong> {item.limit}
              </p>
              <p className="studio-muted">{item.explanation}</p>
              <p className="studio-muted text-[11px]">{item.citation}</p>
            </div>
          </details>
        ))}
      </div>
    </section>
  );
}

function FloorSchedule({ design }: { design: ConceptDesign }) {
  const { t } = useLanguage();
  return (
    <details className="group studio-section">
      <summary className="studio-label flex list-none items-center justify-between gap-2 [&::-webkit-details-marker]:hidden">
        <span>
          {t("Floor schedule", "ตารางพื้นที่รายชั้น")} ·{" "}
          <span className="font-normal text-[var(--muted)]">
            {formatArea(design.totalGfaSqm, 0)} m²
          </span>
        </span>
        <ChevronDown
          size={15}
          className="text-[var(--muted)] transition-transform duration-150 group-open:rotate-180"
        />
      </summary>
      <div className="mt-3 overflow-hidden rounded-lg border border-[var(--line)] bg-[var(--white)]">
        <table className="w-full text-xs">
          <thead className="border-b border-[var(--line)] bg-[var(--paper)] text-left text-[11px] text-[var(--muted)]">
            <tr>
              <th className="px-2.5 py-1.5 font-semibold">{t("Floor", "ชั้น")}</th>
              <th className="px-2.5 py-1.5 font-semibold">
                {t("Top elev.", "ระดับบนสุด")}
              </th>
              <th className="px-2.5 py-1.5 text-right font-semibold">
                {t("Area", "พื้นที่")}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--line)] tabular-nums">
            {[...design.floors].reverse().map((floor) => (
              <tr key={floor.floorNumber}>
                <td className="px-2.5 py-1.5 font-medium">F{floor.floorNumber}</td>
                <td className="px-2.5 py-1.5 text-[var(--muted)]">
                  {floor.elevationTopM.toFixed(1)} m
                </td>
                <td className="px-2.5 py-1.5 text-right">
                  {floor.areaSqm.toFixed(1)} m²
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-[var(--line)] bg-[var(--paper)] font-semibold tabular-nums">
            <tr>
              <td colSpan={2} className="px-2.5 py-1.5">
                {t("Total GFA", "พื้นที่อาคารรวม")}
              </td>
              <td className="px-2.5 py-1.5 text-right">
                {formatArea(design.totalGfaSqm, 1)} m²
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </details>
  );
}

export default function RightAnalysisPanel() {
  const { locale, t } = useLanguage();
  const evaluation = useStudioStore((s) => s.evaluation);
  const selected = useStudioStore((s) => s.selectedDesignIndex);
  const select = useStudioStore((s) => s.setSelectedDesignIndex);
  const blocked = useStudioStore(getAnalysisBlockReason);
  const simpleOutline = useStudioStore((s) => s.siteContext.simpleOutline);
  const autoFixPlotOutline = useStudioStore((s) => s.autoFixPlotOutline);
  const setPresenting = useStudioStore((s) => s.setPresenting);
  const setTool = useStudioStore((s) => s.setToolMode);
  const tool = useStudioStore((s) => s.toolMode);
  const { designs, regulatory } = evaluation;
  const design = designs[selected] ?? designs[0];
  const passCount = designs.filter((option) => option.overallPassed).length;
  const [tab, setTab] = useState<"Concepts" | "Rules" | "Inputs">("Concepts");

  return (
    <>
      <div className="shrink-0 px-5 pt-5 xl:px-6">
        <h1 className="studio-title">
          {t("Feasibility study", "การศึกษาความเป็นไปได้")}
        </h1>
        <p className="studio-muted mt-1.5">
          {t(evaluation.buildingSpec.labelEn, evaluation.buildingSpec.labelTh)} ·{" "}
          {formatArea(regulatory.plotAreaSqm)} {t("m² site", "ตร.ม. พื้นที่แปลง")}
        </p>
        <div
          className="mt-3.5 grid grid-cols-3 gap-1 rounded-lg border border-[var(--line)] bg-[var(--white)] p-1"
          aria-label={t("Study panels", "ตัวเลือกผลการศึกษา")}
        >
          {(["Concepts", "Rules", "Inputs"] as const).map((name) => (
            <button
              type="button"
              key={name}
              aria-pressed={tab === name}
              className="rounded-md px-2 py-1.5 text-xs font-semibold text-[var(--muted)] transition-colors hover:text-[var(--ink)] aria-pressed:bg-[var(--mint)] aria-pressed:text-[var(--green)]"
              onClick={() => {
                setTab(name);
                if (name !== "Inputs" && tool !== "SELECT_EDIT") {
                  setTool("SELECT_EDIT");
                }
              }}
            >
              {t(
                name,
                {
                  Concepts: "แนวคิด",
                  Rules: "ข้อกำหนด",
                  Inputs: "ข้อมูลโครงการ",
                }[name]
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="studio-scroll min-h-0 flex-1 overflow-y-auto px-5 pb-4 xl:px-6">
        {blocked && (
          <div role="status" className="studio-note mt-3">
            <p>
              {localMessage(blocked, locale)}
              {tab !== "Inputs" && (
                <>
                  {" "}
                  <button
                    type="button"
                    className="font-semibold underline"
                    onClick={() => setTab("Inputs")}
                  >
                    {t("Edit inputs", "แก้ไขข้อมูล")}
                  </button>
                </>
              )}
            </p>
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

        {tab === "Inputs" && (
          <>
            <button
              className="studio-button mt-3 w-full"
              type="button"
              aria-pressed={tool === "RESHAPE_PLOT"}
              onClick={() =>
                setTool(tool === "RESHAPE_PLOT" ? "SELECT_EDIT" : "RESHAPE_PLOT")
              }
            >
              <MousePointer2 size={15} />{" "}
              {tool === "RESHAPE_PLOT"
                ? t("Done editing outline", "แก้ไขขอบแปลงเสร็จแล้ว")
                : t("Edit parcel outline", "แก้ไขขอบแปลง")}
            </button>
            <ProjectInputs inStudy />
          </>
        )}

        {tab === "Rules" && !blocked && (
          <>
            <p className="studio-muted mt-3">
              {t(
                "The 3D envelope shows setbacks and height. FAR and open-space rules also control how much floor area fits.",
                "ขอบเขต 3 มิติแสดงระยะร่นและระดับความสูง ส่วน FAR และพื้นที่ว่างกำหนดพื้นที่อาคารรวมที่สร้างได้"
              )}
            </p>
            <Checks design={design} />
          </>
        )}

        {tab === "Concepts" && !blocked && (
          <>
            <div className="mt-3.5 flex items-center justify-between gap-2">
              <h2 className="studio-label">
                {t("Compare concepts", "เปรียบเทียบแนวคิด")}
              </h2>
              <span className="rounded-full bg-[var(--mint)] px-2.5 py-0.5 text-[10px] font-semibold text-[var(--green)]">
                {t(
                  `${passCount} of ${designs.length} pass`,
                  `ผ่าน ${passCount} จาก ${designs.length} แบบ`
                )}
              </span>
            </div>

            <div className="mt-2 grid gap-2">
              {designs.map((option, index) => {
                const isSelected = selected === index;
                return (
                  <button
                    className={`studio-card grid grid-cols-[auto_1fr_auto] items-center gap-2.5 px-3 py-2.5 text-left hover:border-[#9eb8a7] hover:bg-[var(--mint)]/60 ${
                      isSelected
                        ? "!border-[var(--green)] !bg-[var(--mint)] shadow-xs"
                        : ""
                    }`}
                    type="button"
                    key={option.designId}
                    aria-pressed={isSelected}
                    onClick={() => select(index)}
                  >
                    <span
                      className={`grid size-6 place-items-center rounded-full text-[11px] font-bold ${
                        isSelected
                          ? "bg-[var(--green)] text-white"
                          : "bg-black/[0.06] text-[var(--muted)]"
                      }`}
                    >
                      {index + 1}
                    </span>
                    <span className="min-w-0">
                      <strong className="block truncate text-xs text-[var(--ink)]">
                        {conceptTitle(option, locale)}
                      </strong>
                      <span className="studio-muted block truncate tabular-nums">
                        {formatArea(option.totalGfaSqm)}{" "}
                        {t("m² GFA", "ตร.ม.")} · {option.floorCount}{" "}
                        {t("floors", "ชั้น")} · {option.maxBuildingHeightM.toFixed(0)} m
                      </span>
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        option.overallPassed
                          ? "bg-white/85 text-[var(--green)]"
                          : "bg-[#f8e7e2] text-[var(--rust)]"
                      }`}
                    >
                      {option.overallPassed ? (
                        <Check size={12} />
                      ) : (
                        <X size={12} />
                      )}
                      {option.overallPassed ? t("Pass", "ผ่าน") : t("Fail", "ไม่ผ่าน")}
                    </span>
                  </button>
                );
              })}
            </div>

            {passCount < 2 && (
              <p className="studio-note mt-3">
                {t(
                  "Fewer than two concepts pass for these inputs. Review the failed checks or adjust the brief.",
                  "มีแบบที่ผ่านน้อยกว่าสองแบบ โปรดตรวจรายการที่ไม่ผ่านหรือปรับข้อมูลโครงการ"
                )}
              </p>
            )}

            <dl className="studio-section grid grid-cols-3 gap-2">
              <div className="rounded-lg border border-[var(--line)] bg-[var(--white)] px-2.5 py-2">
                <dt className="studio-kicker">{t("Height", "ความสูง")}</dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums">
                  {design.maxBuildingHeightM.toFixed(1)} m
                </dd>
              </div>
              <div className="rounded-lg border border-[var(--line)] bg-[var(--white)] px-2.5 py-2">
                <dt className="studio-kicker">FAR</dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums">
                  {design.achievedFar.toFixed(2)}{" "}
                  <span className="text-[11px] font-normal text-[var(--muted)]">
                    / {regulatory.effectiveFar.toFixed(1)}
                  </span>
                </dd>
              </div>
              <div className="rounded-lg border border-[var(--line)] bg-[var(--white)] px-2.5 py-2">
                <dt className="studio-kicker">{t("Open space", "พื้นที่ว่าง")}</dt>
                <dd className="mt-1 text-sm font-semibold tabular-nums">
                  {formatArea(design.openSpaceSqm)} m²
                </dd>
              </div>
            </dl>

            <Checks design={design} />
            <FloorSchedule design={design} />
          </>
        )}
      </div>

      <footer className="shrink-0 border-t border-[var(--line)] bg-[var(--paper)] px-5 py-3 xl:px-6">
        <button
          className="studio-button studio-primary w-full justify-between"
          type="button"
          disabled={!!blocked || !design.floorCount}
          onClick={() => setPresenting(true)}
        >
          <span>{t("Present concept", "นำเสนอแนวคิด")}</span>
          <Expand size={15} />
        </button>
      </footer>
    </>
  );
}
