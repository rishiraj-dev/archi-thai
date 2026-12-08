import type { ConceptDesign, EvaluationResult } from "@gmach/zoning-engine";
import { complianceDetails } from "./compliance";
import { conceptTitle, text, type Locale } from "./locale";

const escapeHtml = (value: string | number) => String(value).replace(/[&<>"']/g, (char) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);

export function complianceReportHtml(evaluation: EvaluationResult, concept: ConceptDesign, locale: Locale) {
  const t = (en: string, th: string) => text(locale, en, th);
  const e = escapeHtml;
  const title = t("Concept compliance report", "รายงานการตรวจสอบข้อกำหนดของแบบแนวคิด");
  const { input, regulatory, buildingSpec } = evaluation;
  const reportRows = complianceDetails(evaluation, concept, locale);
  const fmt = (value: number) => value.toLocaleString(locale, { maximumFractionDigits: 2 });
  const unit = t("m²", "ตร.ม.");
  const metre = t("m", "ม.");
  const status = (pass: boolean) => pass ? t("Pass", "ผ่าน") : t("Fail", "ไม่ผ่าน");
  const inputs = [
    [t("Zone", "เขตผังเมือง"), input.siteContext.subzoneCodeTh ?? input.siteContext.detectedZoneCodeTh],
    [t("Building type", "ประเภทอาคาร"), t(buildingSpec.labelEn, buildingSpec.labelTh)],
    [t("Parcel area", "พื้นที่แปลง"), `${fmt(regulatory.plotAreaSqm)} ${unit}`],
    [t("Parcel reference point (latitude, longitude)", "จุดอ้างอิงของแปลง (ละติจูด, ลองจิจูด)"),
      `${regulatory.originLngLat[1].toFixed(6)}, ${regulatory.originLngLat[0].toFixed(6)}`],
    [t("Road right-of-way", "ความกว้างเขตทาง"), `${fmt(input.roadWidthM)} ${metre}`],
    [t("Fronting edge", "ด้านแปลงติดถนน"), `#${input.frontEdgeIndex + 1} · ${fmt(regulatory.frontageLengthM)} ${metre}`],
    [t("Gross floor area", "พื้นที่อาคารรวม"), `${fmt(concept.totalGfaSqm)} ${unit}`],
    [t("Floors and height", "จำนวนชั้นและความสูง"), `${concept.floorCount} · ${fmt(concept.maxBuildingHeightM)} ${metre}`],
  ];

  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
  <title>${e(title)}</title><style>
  @page { size: A4; margin: 14mm 14mm 15mm; @bottom-right { content: counter(page) " / " counter(pages); color: #52675d; font-size: 9pt } }
  body{color:#21372f;font:11pt/1.55 system-ui,"Noto Sans Thai","Leelawadee UI",Thonburi,Tahoma,sans-serif;margin:0 auto;max-width:900px;padding:24px}
  h1{font-size:23pt;line-height:1.25;margin:.2em 0} h2{font-size:15pt;margin:1.2em 0 .5em;break-after:avoid}
  .eyebrow{font-size:9pt;letter-spacing:.1em;text-transform:uppercase;color:#4f655d}
  .inputs{display:grid;grid-template-columns:1fr 1fr;gap:8px 16px;border-block:1px solid #bfcac1;padding:12px 0} dt{font-size:9pt;color:#52675d} dd{margin:0;font-weight:600}
  table{width:100%;border-collapse:collapse;font-size:10pt} th,td{border-bottom:1px solid #d4ddd6;padding:5px 8px;text-align:left} tr{break-inside:avoid}
  .check{break-inside:avoid;border-bottom:1px solid #d4ddd6;padding:7px 0} .check h3{font-size:11pt;margin:0 0 3px}.check p{margin:0;font-size:9.5pt}
  .pass{color:#205447} .fail{color:#9a412b} small{color:#52675d}
  @media print{body{padding:0}.check{padding:5px 0}th,td{padding-block:3px}tfoot{display:table-row-group}}
  </style></head><body>
  <div class="eyebrow">${e(t("Bangkok Zoning Studio", "สตูดิโอผังเมืองกรุงเทพฯ"))}</div>
  <h1>${e(title)}</h1>
  <p><strong>${e(conceptTitle(concept, locale))}</strong> · <span class="${concept.overallPassed ? "pass" : "fail"}">${e(status(concept.overallPassed))}</span></p>
  <dl class="inputs">${inputs.map(([label, value]) => `<div><dt>${e(label)}</dt><dd>${e(value)}</dd></div>`).join("")}</dl>
  <h2>${e(t("Checks and calculations", "รายการตรวจสอบและวิธีคำนวณ"))}</h2>
  ${reportRows.map((row) => `<section class="check"><h3>${e(row.label)} · <span class="${row.passed ? "pass" : "fail"}">${e(status(row.passed))}</span></h3>
      <p><strong>${e(t("Proposal", "ค่าของแบบ"))}</strong> ${e(row.actual)}</p>
      <p><strong>${e(t("Requirement", "เกณฑ์"))}</strong> ${e(row.limit)}</p>
      <p>${e(row.explanation)}</p><small>${e(row.citation)}</small></section>`).join("")}
  <h2>${e(t("Floor area schedule", "ตารางพื้นที่รายชั้น"))}</h2>
  <table><thead><tr><th>${e(t("Floor", "ชั้น"))}</th><th>${e(t("Top elevation", "ระดับบนสุด"))}</th><th>${e(t("Gross area", "พื้นที่รวม"))}</th></tr></thead><tbody>
  ${concept.floors.map((floor) => `<tr><td>${floor.floorNumber}</td><td>${e(fmt(floor.elevationTopM))} ${metre}</td><td>${floor.areaSqm.toFixed(2)} ${unit}</td></tr>`).join("")}
  </tbody><tfoot><tr><th colspan="2">${e(t("Total", "รวม"))}</th><th>${concept.totalGfaSqm.toFixed(2)} ${unit}</th></tr></tfoot></table>
  <p><small>${e(t("Scope: concept feasibility against the eight modeled checks. Inputs and cited regulations should be verified for the parcel before design or permitting.",
    "ขอบเขต: การประเมินแบบแนวคิดตามเกณฑ์ในแบบจำลอง 8 ข้อ ควรตรวจสอบข้อมูลและข้อกฎหมายของแปลงก่อนออกแบบหรือขออนุญาต"))}</small></p>
  </body></html>`;
}

export function downloadComplianceReport(evaluation: EvaluationResult, concept: ConceptDesign, locale: Locale) {
  const url = URL.createObjectURL(new Blob([complianceReportHtml(evaluation, concept, locale)], { type: "text/html;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `bangkok-compliance-${concept.shortTabLabel.toLowerCase()}-${locale}.html`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function printComplianceReport(evaluation: EvaluationResult, concept: ConceptDesign, locale: Locale) {
  const popup = window.open("", "_blank");
  if (!popup) return false;
  popup.opener = null;
  popup.document.open();
  popup.document.write(complianceReportHtml(evaluation, concept, locale));
  popup.document.close();
  void popup.document.fonts.ready.then(() => {
    if (!popup.closed) {
      popup.focus();
      popup.print();
    }
  });
  return true;
}
