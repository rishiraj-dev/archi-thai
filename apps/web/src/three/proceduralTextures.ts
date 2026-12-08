import * as THREE from "three";
import type { BuildingTypeId } from "@gmach/zoning-engine";

export type ContextFacade =
  | "stucco"
  | "masonry"
  | "concrete"
  | "glass"
  | "shophouse"
  | "metal";

export interface CachedTextureSet {
  facadeByType: Record<BuildingTypeId, THREE.CanvasTexture>;
  podiumFacade: THREE.CanvasTexture;
  contextFacades: Record<ContextFacade, THREE.CanvasTexture>;
  contextRoof: THREE.CanvasTexture;
  travertineCap: THREE.CanvasTexture;
  plazaPaver: THREE.CanvasTexture;
  roofMechanical: THREE.CanvasTexture;
  woodSoffit: THREE.CanvasTexture;
  terraceGrass: THREE.CanvasTexture;
  lowPolyRoad: THREE.CanvasTexture;
}

let cachedSet: CachedTextureSet | null = null;

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  return [canvas, ctx];
}

function finalizeTexture(
  canvas: HTMLCanvasElement,
  repeatX: number,
  repeatY: number
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function grain(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  seed: number,
  opacity: number
) {
  let state = seed;
  for (let i = 0; i < 2800; i++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const x = ((state & 0xfff) / 4096) * width;
    const y = ((state >>> 20) / 4096) * height;
    ctx.fillStyle =
      i % 2 === 0
        ? `rgba(255,250,235,${opacity})`
        : `rgba(38,37,32,${opacity * 0.85})`;
    ctx.fillRect(x, y, 1.4, 1.2);
  }
}

function addBakedSoffitAo(ctx: CanvasRenderingContext2D, yTop: number, depthPx: number, alpha: number) {
  const ao = ctx.createLinearGradient(0, yTop, 0, yTop + depthPx);
  ao.addColorStop(0, `rgba(18, 24, 32, ${alpha})`);
  ao.addColorStop(1, "rgba(18, 24, 32, 0)");
  ctx.fillStyle = ao;
  ctx.fillRect(0, yTop, 256, depthPx);
}

function contextFacade(style: ContextFacade): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);

  if (style === "metal") {
    // Industrial / warehouse ribbed cladding with clerestory windows and baked rib shadows
    ctx.fillStyle = "#dde1e4";
    ctx.fillRect(0, 0, 256, 256);
    for (let x = 0; x < 256; x += 16) {
      ctx.fillStyle = "rgba(35, 45, 56, 0.13)";
      ctx.fillRect(x, 0, 4, 256);
      ctx.fillStyle = "rgba(255, 255, 255, 0.25)";
      ctx.fillRect(x + 4, 0, 3, 256);
    }
    ctx.fillStyle = "#485966";
    ctx.fillRect(18, 42, 96, 54);
    ctx.fillRect(142, 42, 96, 54);
    ctx.fillStyle = "rgba(255, 236, 198, 0.22)";
    ctx.fillRect(24, 52, 42, 34);
    ctx.fillStyle = "#9aa4ad";
    ctx.fillRect(0, 228, 256, 28);
    addBakedSoffitAo(ctx, 0, 36, 0.22);
    grain(ctx, 256, 256, 91, 0.08);
    return finalizeTexture(canvas, 1 / 7.5, 1 / 4.2);
  }

  if (style === "shophouse") {
    // Classic Bangkok shophouse bays with shuttered upper windows, balcony rail, and awning shadow
    ctx.fillStyle = "#ebe4d6";
    ctx.fillRect(0, 0, 256, 256);
    // Vertical party-wall pilaster
    ctx.fillStyle = "#d5cbb8";
    ctx.fillRect(0, 0, 14, 256);
    ctx.fillRect(242, 0, 14, 256);

    for (let bay = 0; bay < 2; bay++) {
      const bx = 26 + bay * 108;
      // Recessed window niche shadow
      ctx.fillStyle = "rgba(30, 34, 40, 0.22)";
      ctx.fillRect(bx - 4, 44, 88, 152);
      // Window glass with warm interior hint
      const g = ctx.createLinearGradient(bx, 48, bx, 192);
      g.addColorStop(0, "#384b59");
      g.addColorStop(0.55, "#5b7382");
      g.addColorStop(1, "#2f3d47");
      ctx.fillStyle = g;
      ctx.fillRect(bx, 48, 80, 144);
      ctx.fillStyle = "rgba(255, 226, 174, 0.28)";
      ctx.fillRect(bx + 8, 72, 32, 98);
      // Timber louvers / transoms
      ctx.fillStyle = "#8d6d4f";
      ctx.fillRect(bx, 48, 80, 14);
      ctx.fillRect(bx + 38, 48, 4, 144);
    }
    // Shophouse balcony balustrade & slab band
    ctx.fillStyle = "rgba(52, 62, 70, 0.55)";
    for (let rx = 18; rx < 238; rx += 12) {
      ctx.fillRect(rx, 158, 4, 44);
    }
    ctx.fillStyle = "#475569";
    ctx.fillRect(14, 154, 228, 5);
    ctx.fillStyle = "#cfc5b2";
    ctx.fillRect(0, 204, 256, 52);
    addBakedSoffitAo(ctx, 0, 38, 0.26);
    addBakedSoffitAo(ctx, 204, 22, 0.18);
    grain(ctx, 256, 256, 67, 0.10);
    return finalizeTexture(canvas, 1 / 4.2, 1 / 3.2);
  }

  const palettes = {
    stucco: { wall: "#ece6da", sill: "#dcd3c1", glassTop: "#415663", glassMid: "#657f8c", accents: "#bdb19a", bays: 2, repeat: 5.0 },
    masonry: { wall: "#dfd3c3", sill: "#eee5d6", glassTop: "#394a54", glassMid: "#5b707a", accents: "#a9937e", bays: 2, repeat: 5.6 },
    concrete: { wall: "#e3e6e3", sill: "#cfd5d0", glassTop: "#3d525c", glassMid: "#6c8691", accents: "#9da9a4", bays: 3, repeat: 6.8 },
    glass: { wall: "#cad4d6", sill: "#dce3e4", glassTop: "#2c4657", glassMid: "#6990a6", accents: "#647882", bays: 4, repeat: 7.6 },
  };
  const colors = palettes[style];
  ctx.fillStyle = colors.wall;
  ctx.fillRect(0, 0, 256, 256);

  if (style === "masonry") {
    // Subtle horizontal brick coursing lines
    ctx.fillStyle = "rgba(85, 62, 46, 0.08)";
    for (let y = 0; y < 256; y += 12) {
      ctx.fillRect(0, y, 256, 2);
    }
  }

  ctx.fillStyle = colors.accents;
  ctx.fillRect(0, 228, 256, style === "stucco" ? 18 : 10);
  const spacing = 256 / colors.bays;
  for (let bay = 0; bay < colors.bays; bay++) {
    const opening = spacing * (style === "glass" ? 0.88 : 0.66);
    const x = spacing * (bay + 0.5) - opening / 2;
    const top = style === "glass" ? 24 : 50;
    const glass = ctx.createLinearGradient(x, top, x + opening * 0.4, 200);
    glass.addColorStop(0, colors.glassTop);
    glass.addColorStop(0.45, colors.glassMid);
    glass.addColorStop(0.78, "#7e99a3");
    glass.addColorStop(1, "#35454d");

    // Window reveal shadow (top & left)
    ctx.fillStyle = "rgba(20, 26, 33, 0.26)";
    ctx.fillRect(x - 4, top - 4, opening + 8, 206 - top);
    ctx.fillStyle = glass;
    ctx.fillRect(x, top, opening, 198 - top);

    // Subtle warm interior room light on select bays
    if ((bay + style.length) % 2 === 0) {
      ctx.fillStyle = "rgba(255, 232, 185, 0.24)";
      ctx.fillRect(x + 6, top + 20, opening * 0.44, 152 - top);
    }

    // Center mullion
    ctx.fillStyle = style === "glass" ? "#334155" : colors.wall;
    ctx.fillRect(x + opening / 2 - 1.5, top, 3, 198 - top);
    // Projecting sill + drop shadow
    ctx.fillStyle = colors.sill;
    ctx.fillRect(x - 6, 198, opening + 12, style === "masonry" ? 12 : 8);
    ctx.fillStyle = "rgba(20, 24, 28, 0.16)";
    ctx.fillRect(x - 5, 206, opening + 10, 5);
  }

  addBakedSoffitAo(ctx, 0, 32, 0.22);
  grain(ctx, 256, 256, colors.bays * 43 + style.length, 0.09);
  return finalizeTexture(canvas, 1 / colors.repeat, 1 / 3.15);
}

function buildContextRoofTexture(): THREE.CanvasTexture {
  // Neutral bright architectural roof membrane/gravel so vertexColors carry true satellite hues cleanly
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = "#f2f0ea";
  ctx.fillRect(0, 0, 256, 256);
  for (let x = 0; x < 256; x += 32) {
    ctx.fillStyle = "rgba(60, 62, 58, 0.10)";
    ctx.fillRect(x, 0, 2, 256);
    ctx.fillStyle = "rgba(255, 255, 255, 0.25)";
    ctx.fillRect(x + 2, 0, 2, 256);
  }
  for (let y = 0; y < 256; y += 64) {
    ctx.fillStyle = "rgba(60, 62, 58, 0.08)";
    ctx.fillRect(0, y, 256, 2);
  }
  grain(ctx, 256, 256, 19, 0.12);
  return finalizeTexture(canvas, 1 / 9.5, 1 / 9.5);
}

function buildFacadeTexture(
  kind: "CONDO" | "MIXED_USE" | "OFFICE" | "COMMERCIAL" | "HOTEL" | "PODIUM"
): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);

  if (kind === "OFFICE") {
    const grad = ctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0.0, "#172130");
    grad.addColorStop(0.14, "#243449");
    grad.addColorStop(0.16, "#4d7596");
    grad.addColorStop(0.54, "#8ab3cf");
    grad.addColorStop(0.88, "#3e607d");
    grad.addColorStop(1.0, "#192434");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    // Warm recessed ceiling light strip inside office plate
    ctx.fillStyle = "rgba(255, 241, 206, 0.34)";
    ctx.fillRect(20, 44, 216, 38);
    ctx.fillStyle = "rgba(255, 247, 228, 0.16)";
    ctx.fillRect(26, 94, 190, 56);

    // Crisp dark anodized mullions + brushed champagne transom
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, 11, 256);
    ctx.fillRect(82, 0, 5, 256);
    ctx.fillRect(169, 0, 5, 256);
    ctx.fillRect(245, 0, 11, 256);
    ctx.fillStyle = "#cbd5e1";
    ctx.fillRect(0, 36, 256, 4);
    addBakedSoffitAo(ctx, 0, 42, 0.34);
    grain(ctx, 256, 256, 22, 0.07);
    return finalizeTexture(canvas, 1 / 3.4, 1 / 3.9);
  }

  if (kind === "CONDO" || kind === "MIXED_USE") {
    ctx.fillStyle = "#efeae0";
    ctx.fillRect(0, 0, 256, 256);

    const glassGrad = ctx.createLinearGradient(0, 18, 0, 228);
    glassGrad.addColorStop(0, "#243545");
    glassGrad.addColorStop(0.42, "#557994");
    glassGrad.addColorStop(0.82, "#89abc2");
    glassGrad.addColorStop(1, "#21303f");
    ctx.fillStyle = glassGrad;
    ctx.fillRect(18, 20, 220, 206);

    // Warm lit residential living space glow + sheer curtain vertical softness
    const warmRoom = ctx.createLinearGradient(28, 36, 138, 198);
    warmRoom.addColorStop(0, "rgba(255, 224, 166, 0.46)");
    warmRoom.addColorStop(1, "rgba(255, 238, 204, 0.16)");
    ctx.fillStyle = warmRoom;
    ctx.fillRect(28, 38, 104, 162);

    // Dark sliding window frames + architectural teak timber privacy screen
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(18, 20, 6, 206);
    ctx.fillRect(126, 20, 6, 206);
    ctx.fillRect(232, 20, 6, 206);
    for (let lx = 182; lx < 230; lx += 9) {
      ctx.fillStyle = "#9c7044";
      ctx.fillRect(lx, 20, 5, 206);
      ctx.fillStyle = "rgba(25, 18, 12, 0.25)";
      ctx.fillRect(lx + 5, 20, 2, 206);
    }

    // Laminated glass balcony balustrade with brushed metal handrail
    ctx.fillStyle = "rgba(218, 235, 247, 0.46)";
    ctx.fillRect(14, 146, 228, 80);
    ctx.fillStyle = "#334155";
    ctx.fillRect(12, 142, 232, 5);

    ctx.fillStyle = "#e1dad0";
    ctx.fillRect(0, 226, 256, 30);
    addBakedSoffitAo(ctx, 0, 44, 0.32);
    grain(ctx, 256, 256, 29, 0.08);
    return finalizeTexture(canvas, 1 / 3.6, 1 / 3.1);
  }

  if (kind === "HOTEL") {
    ctx.fillStyle = "#e4dac9";
    ctx.fillRect(0, 0, 256, 256);

    const glassGrad = ctx.createLinearGradient(0, 20, 0, 226);
    glassGrad.addColorStop(0, "#293542");
    glassGrad.addColorStop(0.5, "#5c768c");
    glassGrad.addColorStop(1, "#1f2832");
    ctx.fillStyle = glassGrad;
    ctx.fillRect(26, 20, 204, 206);

    const suiteGlow = ctx.createLinearGradient(0, 38, 0, 190);
    suiteGlow.addColorStop(0, "rgba(255, 218, 156, 0.48)");
    suiteGlow.addColorStop(1, "rgba(255, 232, 188, 0.18)");
    ctx.fillStyle = suiteGlow;
    ctx.fillRect(38, 42, 180, 142);

    // Champagne-bronze vertical hospitality fins with shadow edge
    ctx.fillStyle = "#8c6d49";
    ctx.fillRect(0, 0, 22, 256);
    ctx.fillRect(234, 0, 22, 256);
    ctx.fillRect(125, 20, 6, 206);
    ctx.fillStyle = "rgba(24, 18, 12, 0.25)";
    ctx.fillRect(22, 0, 4, 256);

    ctx.fillStyle = "#d5cab8";
    ctx.fillRect(0, 226, 256, 30);
    addBakedSoffitAo(ctx, 0, 42, 0.32);
    grain(ctx, 256, 256, 46, 0.08);
    return finalizeTexture(canvas, 1 / 3.8, 1 / 3.3);
  }

  // COMMERCIAL or PODIUM
  ctx.fillStyle = "#ece5d9";
  ctx.fillRect(0, 0, 256, 256);

  const retailGrad = ctx.createLinearGradient(0, 16, 0, 236);
  retailGrad.addColorStop(0, "#334b5e");
  retailGrad.addColorStop(0.45, "#78a0bd");
  retailGrad.addColorStop(0.88, "#aecbe0");
  retailGrad.addColorStop(1, "#2e3a48");
  ctx.fillStyle = retailGrad;
  ctx.fillRect(16, 18, 224, 216);

  // Warm retail / lobby golden interior wash
  const lobbyGlow = ctx.createLinearGradient(0, 40, 0, 224);
  lobbyGlow.addColorStop(0, "rgba(255, 230, 178, 0.52)");
  lobbyGlow.addColorStop(1, "rgba(255, 240, 208, 0.25)");
  ctx.fillStyle = lobbyGlow;
  ctx.fillRect(26, 48, 204, 176);

  ctx.fillStyle = "#1e293b";
  ctx.fillRect(16, 18, 6, 216);
  ctx.fillRect(125, 18, 6, 216);
  ctx.fillRect(234, 18, 6, 216);
  ctx.fillRect(16, 84, 224, 5);

  addBakedSoffitAo(ctx, 0, 38, 0.30);
  grain(ctx, 256, 256, 39, 0.08);
  return finalizeTexture(canvas, 1 / 4.5, 1 / 4.8);
}

function buildTravertineTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = "#efe9de";
  ctx.fillRect(0, 0, 256, 256);

  // Subtle tonal stone slab variation
  const tones = ["rgba(222, 213, 198, 0.35)", "rgba(246, 242, 233, 0.35)", "rgba(208, 199, 183, 0.25)"];
  for (let y = 0; y < 256; y += 64) {
    for (let x = 0; x < 256; x += 64) {
      ctx.fillStyle = tones[((x / 64) * 3 + y / 64) % tones.length];
      ctx.fillRect(x, y, 64, 64);
    }
  }

  ctx.strokeStyle = "rgba(138, 129, 114, 0.26)";
  ctx.lineWidth = 2;
  for (let i = 0; i <= 256; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(256, i);
    ctx.stroke();
  }
  grain(ctx, 256, 256, 52, 0.15);
  return finalizeTexture(canvas, 1 / 5.0, 1 / 5.0);
}

function buildPlazaPaverTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  ctx.fillStyle = "#dcd5c9";
  ctx.fillRect(0, 0, 256, 256);

  // Running-bond architectural granite/limestone plaza pavers
  const rowH = 32;
  const colW = 64;
  for (let row = 0; row < 8; row++) {
    const y = row * rowH;
    const shift = (row % 2) * (colW / 2);
    for (let col = -1; col < 5; col++) {
      const x = col * colW + shift;
      ctx.fillStyle = (row + col) % 2 === 0 ? "#e4ded3" : "#d4cdc0";
      ctx.fillRect(x + 1, y + 1, colW - 2, rowH - 2);
    }
  }
  grain(ctx, 256, 256, 83, 0.14);
  return finalizeTexture(canvas, 1 / 3.2, 1 / 3.2);
}

function buildRoofMechanicalTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  ctx.fillStyle = "#525b66";
  ctx.fillRect(0, 0, 128, 128);
  // Acoustic architectural louver slats with baked shadow
  for (let y = 8; y < 120; y += 10) {
    ctx.fillStyle = "#2b323b";
    ctx.fillRect(6, y, 116, 4);
    ctx.fillStyle = "#77828f";
    ctx.fillRect(6, y + 4, 116, 3);
  }
  ctx.fillStyle = "#68727d";
  ctx.fillRect(0, 0, 8, 128);
  ctx.fillRect(120, 0, 8, 128);
  grain(ctx, 128, 128, 105, 0.08);
  return finalizeTexture(canvas, 1 / 2.2, 1 / 2.2);
}

function buildWoodSoffitTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(128, 128);
  ctx.fillStyle = "#a67649";
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = "#855b34";
  for (let y = 0; y < 128; y += 14) {
    ctx.fillRect(0, y, 128, 3);
  }
  return finalizeTexture(canvas, 1 / 3.0, 1 / 3.0);
}

function buildGrassTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 256);
  const lawn = ctx.createLinearGradient(0, 0, 256, 256);
  lawn.addColorStop(0, "#6d8f61");
  lawn.addColorStop(0.5, "#5e8254");
  lawn.addColorStop(1, "#749666");
  ctx.fillStyle = lawn;
  ctx.fillRect(0, 0, 256, 256);

  // Subtle mown architectural lawn bands
  ctx.fillStyle = "rgba(255, 252, 230, 0.06)";
  for (let x = 0; x < 256; x += 32) {
    ctx.fillRect(x, 0, 16, 256);
  }
  grain(ctx, 256, 256, 71, 0.22);
  return finalizeTexture(canvas, 1 / 7.5, 1 / 7.5);
}

function buildLowPolyRoadTexture(): THREE.CanvasTexture {
  const [canvas, ctx] = makeCanvas(256, 512);
  ctx.fillStyle = "#5c605b";
  ctx.fillRect(0, 0, 256, 512);

  // Sidewalk curbs along left and right edges
  ctx.fillStyle = "#dbd5ca";
  ctx.fillRect(0, 0, 24, 512);
  ctx.fillRect(232, 0, 24, 512);
  ctx.fillStyle = "#8d969e";
  ctx.fillRect(24, 0, 4, 512);
  ctx.fillRect(228, 0, 4, 512);

  // Gutter contact AO shadow next to curb
  ctx.fillStyle = "rgba(18, 22, 24, 0.22)";
  ctx.fillRect(28, 0, 6, 512);
  ctx.fillRect(222, 0, 6, 512);

  // Crisp shoulder lines
  ctx.fillStyle = "rgba(250, 248, 237, 0.62)";
  ctx.fillRect(35, 0, 4, 512);
  ctx.fillRect(217, 0, 4, 512);

  // Dashed center lane marking
  ctx.fillStyle = "#dfc686";
  for (let y = 16; y < 512; y += 72) {
    ctx.fillRect(125, y, 6, 40);
  }

  grain(ctx, 256, 512, 113, 0.09);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function getProceduralTextures(): CachedTextureSet {
  if (cachedSet) return cachedSet;
  cachedSet = {
    facadeByType: {
      CONDO: buildFacadeTexture("CONDO"),
      MIXED_USE: buildFacadeTexture("MIXED_USE"),
      OFFICE: buildFacadeTexture("OFFICE"),
      COMMERCIAL: buildFacadeTexture("COMMERCIAL"),
      HOTEL: buildFacadeTexture("HOTEL"),
    },
    podiumFacade: buildFacadeTexture("PODIUM"),
    contextFacades: {
      stucco: contextFacade("stucco"),
      masonry: contextFacade("masonry"),
      concrete: contextFacade("concrete"),
      glass: contextFacade("glass"),
      shophouse: contextFacade("shophouse"),
      metal: contextFacade("metal"),
    },
    contextRoof: buildContextRoofTexture(),
    travertineCap: buildTravertineTexture(),
    plazaPaver: buildPlazaPaverTexture(),
    roofMechanical: buildRoofMechanicalTexture(),
    woodSoffit: buildWoodSoffitTexture(),
    terraceGrass: buildGrassTexture(),
    lowPolyRoad: buildLowPolyRoadTexture(),
  };
  return cachedSet;
}
