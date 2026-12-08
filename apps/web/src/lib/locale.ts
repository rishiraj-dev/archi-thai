"use client";

import { create } from "zustand";
import type { ConceptDesign } from "@gmach/zoning-engine";

export type Locale = "en" | "th";

export function text(locale: Locale, en: string, th: string): string {
  return locale === "th" ? th : en;
}

export const useLocale = create<{ locale: Locale; setLocale: (locale: Locale) => void }>((set) => ({
  locale: "en",
  setLocale: (locale) => {
    set({ locale });
    document.documentElement.lang = locale;
    try { localStorage.setItem("bangkok-studio-language", locale); } catch { /* The current selection still works. */ }
  },
}));

export function useLanguage() {
  const locale = useLocale((state) => state.locale);
  return { locale, t: (en: string, th: string) => text(locale, en, th) };
}

export function conceptTitle(design: ConceptDesign, locale: Locale) {
  if (locale === "en") return design.name.replace(/^Option \d+:\s*/, "");
  if (design.structureCount > 1) return `กลุ่มอาคาร ${design.structureCount} หลัง · ${{
    DESIGN_A_PODIUM_TOWER: "อาคารสูงบนฐานอาคาร",
    DESIGN_B_MIDRISE_COURTYARD: "กลุ่มอาคารรอบลาน",
    DESIGN_C_STEPPED_TERRACE: "อาคารลดหลั่นพร้อมระเบียง",
  }[design.designId]}`;
  return {
    DESIGN_A_PODIUM_TOWER: "อาคารสูงบนฐานอาคาร",
    DESIGN_B_MIDRISE_COURTYARD: "อาคารเตี้ยรอบลาน (<23 ม.)",
    DESIGN_C_STEPPED_TERRACE: "อาคารลดหลั่นพร้อมระเบียง",
  }[design.designId];
}

const presetThai: Record<string, string> = {
  "phaya-thai-transit": "พญาไท · แปลงสี่เหลี่ยมคางหมู",
  "on-nut-u-complex": "อ่อนนุช · แปลงรูปตัวยู",
  "on-nut-l-shape": "อ่อนนุช · แปลงหัวมุมรูปตัวแอล",
  "saphan-khwai-pentagon": "สะพานควาย · แปลงห้าเหลี่ยม",
  "ratchathewi-soi-lot": "ราชเทวี · แปลงติดซอยแคบ",
};

export function presetName(id: string, name: string, locale: Locale) {
  return locale === "th" ? presetThai[id] ?? name : name;
}

const messages: Record<string, string> = {
  "Bangkok map data could not load.": "ไม่สามารถโหลดข้อมูลแผนที่กรุงเทพมหานครได้",
  "Loading Bangkok map data.": "กำลังโหลดข้อมูลแผนที่กรุงเทพมหานคร",
  "Adjust the plot so its edges do not cross.": "ปรับขอบแปลงไม่ให้ตัดกัน",
  "Draw a plot with at least 1 m² of area.": "วาดแปลงที่มีพื้นที่อย่างน้อย 1 ตร.ม.",
  "The plot crosses the P.3 boundary. Move its corners inside P.3.": "แปลงคร่อมขอบเขต พ.3 โปรดปรับให้ทั้งแปลงอยู่ในเขต พ.3",
  "Choose a plot inside Commercial Zone P.3.": "เลือกแปลงภายในเขตพาณิชยกรรม พ.3",
  "Enter the right-of-way width for the selected frontage.": "กรอกความกว้างเขตทางของด้านแปลงที่เลือก",
  "Place at least three distinct corners and keep the plot edges from crossing.": "กำหนดจุดมุมอย่างน้อยสามจุด โดยขอบแปลงต้องไม่ตัดกัน",
};

export const localMessage = (value: string, locale: Locale) => locale === "th" ? messages[value] ?? value : value;
