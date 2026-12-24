// Client-side exports of the exploration graph: the loaded nodes/edges as JSON, and a PNG.
//
// The PNG is drawn from data onto a 2D canvas, not captured from the DOM. The React Flow
// canvas mounts only on-screen nodes (onlyRenderVisibleElements), so a DOM capture would
// silently drop every node outside the viewport. Drawing from data always exports the whole
// graph, at the positions currently on the canvas (including nodes the user dragged).

export type GraphExportNode = {
  id: string;
  x: number; // top-left corner, in flow coordinates
  y: number;
  label: string; // kind label ("Intent", "Fact", ...)
  color: string; // kind colour
  summary: string;
  footer: string; // state label, source task, or kind label
  priority?: number; // drawn as "P{n}" when set
  priorityColor?: string;
  live?: boolean; // running intent: highlighted border
};

export type GraphExportEdge = {
  source: string;
  target: string;
  label: string;
  color: string;
  live?: boolean;
};

export type GraphExportLegendItem = { label: string; color: string };

export type GraphExportInput = {
  nodes: GraphExportNode[];
  edges: GraphExportEdge[];
  kinds: GraphExportLegendItem[];
  rels: GraphExportLegendItem[];
  dark: boolean;
};

const CARD_W = 240;
const CARD_R = 14;
const PAD = 12;
const HEADER_H = 40;
const LINE_H = 17;
const MAX_LINES = 3;
const FOOTER_H = 28;
const ARROW = 8;
const MARGIN = 96; // also leaves room for back-edges, which bulge out past the cards
const LEGEND_H = 28;
const LEGEND_GAP = 32;
const BASE_SCALE = 2;
// Browsers cap canvas size; past these the bitmap comes back blank or toBlob yields null.
const MAX_SIDE = 16000;
const MAX_AREA = 64_000_000;

const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
const FALLBACK_FAMILY = 'system-ui, -apple-system, "Segoe UI", sans-serif';

function palette(dark: boolean) {
  return dark
    ? {
        bg: "#0a0a0a",
        card: "#171717",
        border: "rgba(255,255,255,0.12)",
        title: "#f5f5f5",
        text: "#a3a3a3",
        faint: "#737373",
      }
    : {
        bg: "#f0f2f7",
        card: "#ffffff",
        border: "rgba(0,0,0,0.08)",
        title: "#404040",
        text: "#737373",
        faint: "#a3a3a3",
      };
}

// The page's own font stack, so the PNG matches the console. An unparseable `font`
// shorthand is ignored silently and leaves the previous font in place, hence the probe.
function resolveFamily(ctx: CanvasRenderingContext2D): string {
  const page = getComputedStyle(document.body).fontFamily;
  if (!page) return FALLBACK_FAMILY;
  ctx.font = "10px sans-serif";
  ctx.font = `13px ${page}`;
  return ctx.font.includes("13px") ? page : FALLBACK_FAMILY;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  const chars = Array.from(text).slice(0, 200);
  while (chars.length > 0 && ctx.measureText(`${chars.join("")}…`).width > maxWidth) chars.pop();
  return `${chars.join("").trimEnd()}…`;
}

// Greedy wrap that breaks at spaces when it can and mid-word when it must (URLs, hashes,
// CJK text have no spaces to break at). Overflow past maxLines ends in an ellipsis.
function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const chars = Array.from(text.replace(/\s+/g, " ").trim()).slice(0, 600);
  const lines: string[] = [];
  let start = 0;
  while (start < chars.length && lines.length < maxLines) {
    let end = start;
    let line = "";
    let lastSpace = -1;
    while (end < chars.length) {
      const next = line + chars[end];
      if (ctx.measureText(next).width > maxWidth) break;
      line = next;
      if (chars[end] === " ") lastSpace = end;
      end++;
    }
    if (end === start) {
      // A single glyph wider than the line: take it anyway so the loop always advances.
      line = chars[start];
      end = start + 1;
    } else if (end < chars.length && chars[end] !== " " && lastSpace > start) {
      line = chars.slice(start, lastSpace).join("");
      end = lastSpace + 1;
    }
    lines.push(line.trimEnd());
    start = end;
    while (start < chars.length && chars[start] === " ") start++;
  }
  if (start < chars.length && lines.length > 0) {
    lines[lines.length - 1] = fitText(ctx, `${lines[lines.length - 1]}…`, maxWidth);
  }
  return lines;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Same control-point rule as React Flow's default bezier edge (curvature 0.25), so the
// exported curves follow the ones on screen.
function controlOffset(distance: number): number {
  return distance >= 0 ? 0.5 * distance : 0.25 * 25 * Math.sqrt(-distance);
}

// renderGraphPNG draws the whole graph and resolves with the PNG plus the scale it was
// drawn at. The scale is BASE_SCALE unless the graph is too large for a browser canvas,
// in which case it shrinks to fit (below 1 the text gets hard to read).
export async function renderGraphPNG(input: GraphExportInput): Promise<{ blob: Blob; scale: number }> {
  const { nodes, edges, kinds, rels, dark } = input;
  if (nodes.length === 0) throw new Error("empty graph");
  const colors = palette(dark);

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas unavailable");
  const family = resolveFamily(ctx);
  const font = (weight: number, size: number, fam = family) => `${weight} ${size}px ${fam}`;

  // Layout pass: wrap each summary to learn the card heights, then the overall bounds.
  ctx.font = font(400, 13);
  const laid = nodes.map((n) => {
    const lines = wrapLines(ctx, n.summary, CARD_W - PAD * 2, MAX_LINES);
    return { n, lines, h: HEADER_H + Math.max(1, lines.length) * LINE_H + FOOTER_H };
  });
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const { n, h } of laid) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + CARD_W);
    maxY = Math.max(maxY, n.y + h);
  }

  const legendFont = font(500, 12);
  const legendItemW = (label: string, swatch: number) => swatch + 6 + ctx.measureText(label).width + 16;
  ctx.font = legendFont;
  const legendW =
    kinds.reduce((w, k) => w + legendItemW(k.label, 14), 0) +
    12 +
    rels.reduce((w, r) => w + legendItemW(r.label, 18), 0);

  const top = LEGEND_H + LEGEND_GAP;
  const width = Math.max(maxX - minX, legendW) + MARGIN * 2;
  const height = maxY - minY + top + MARGIN * 2;
  const scale = Math.min(BASE_SCALE, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_AREA / (width * height)));
  // Resizing resets the context state, so every style below is set after this point.
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = colors.bg;
  ctx.fillRect(0, 0, width, height);

  // Legend.
  ctx.font = legendFont;
  ctx.textBaseline = "middle";
  let lx = MARGIN;
  const ly = MARGIN + LEGEND_H / 2;
  for (const k of kinds) {
    roundRectPath(ctx, lx, ly - 7, 14, 14, 4);
    ctx.fillStyle = k.color;
    ctx.fill();
    ctx.fillStyle = colors.title;
    ctx.fillText(k.label, lx + 20, ly);
    lx += legendItemW(k.label, 14);
  }
  lx += 12;
  for (const r of rels) {
    ctx.fillStyle = r.color;
    ctx.fillRect(lx, ly - 1, 18, 2);
    ctx.fillStyle = colors.text;
    ctx.fillText(r.label, lx + 24, ly);
    lx += legendItemW(r.label, 18);
  }

  const ox = MARGIN - minX;
  const oy = MARGIN + top - minY;
  const box = new Map(laid.map(({ n, h }) => [n.id, { x: n.x + ox, y: n.y + oy, h }]));

  // Edges first so the cards sit on top of them.
  const labels: Array<{ text: string; x: number; y: number; color: string }> = [];
  ctx.lineCap = "round";
  ctx.lineWidth = 2;
  for (const e of edges) {
    const src = box.get(e.source);
    const dst = box.get(e.target);
    if (!src || !dst) continue;
    const sx = src.x + CARD_W;
    const sy = src.y + src.h / 2;
    const tx = dst.x - ARROW;
    const ty = dst.y + dst.h / 2;
    const off = controlOffset(tx - sx);
    const c1x = sx + off;
    const c2x = tx - off;
    ctx.globalAlpha = e.live ? 0.9 : 0.55;
    ctx.strokeStyle = e.color;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.bezierCurveTo(c1x, sy, c2x, ty, tx, ty);
    ctx.stroke();
    ctx.fillStyle = e.color;
    ctx.beginPath();
    ctx.moveTo(tx + ARROW, ty);
    ctx.lineTo(tx, ty - 5);
    ctx.lineTo(tx, ty + 5);
    ctx.closePath();
    ctx.fill();
    labels.push({
      text: e.label,
      x: sx * 0.125 + c1x * 0.375 + c2x * 0.375 + tx * 0.125,
      y: (sy + ty) / 2,
      color: e.color,
    });
  }
  ctx.globalAlpha = 1;
  ctx.font = font(600, 10);
  ctx.textAlign = "center";
  ctx.lineJoin = "round";
  ctx.lineWidth = 3;
  ctx.strokeStyle = colors.bg;
  for (const l of labels) {
    ctx.strokeText(l.text, l.x, l.y); // halo so the label stays legible over its own edge
    ctx.fillStyle = l.color;
    ctx.fillText(l.text, l.x, l.y);
  }
  ctx.textAlign = "left";

  for (const { n, lines, h } of laid) {
    const x = n.x + ox;
    const y = n.y + oy;

    // Card. Shadow sizes are in device pixels, so they take the scale by hand.
    ctx.shadowColor = "rgba(0,0,0,0.10)";
    ctx.shadowBlur = 6 * scale;
    ctx.shadowOffsetY = 1 * scale;
    roundRectPath(ctx, x, y, CARD_W, h, CARD_R);
    ctx.fillStyle = colors.card;
    ctx.fill();
    ctx.shadowColor = "transparent";
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
    ctx.lineWidth = n.live ? 2 : 1;
    ctx.strokeStyle = n.live ? "#60a5fa" : colors.border;
    ctx.stroke();

    // Header: kind chip (initial letter in place of the icon), kind label, priority.
    const midY = y + PAD + 12.5;
    roundRectPath(ctx, x + PAD, y + PAD, 24, 24, 8);
    ctx.fillStyle = n.color;
    ctx.fill();
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    ctx.font = font(700, 12);
    ctx.fillStyle = "#ffffff";
    ctx.fillText((Array.from(n.label)[0] ?? "").toUpperCase(), x + PAD + 12, midY);
    ctx.textAlign = "left";

    let right = x + CARD_W - PAD;
    if (n.priority !== undefined) {
      const text = `P${n.priority}`;
      const tone = n.priorityColor ?? "#64748b";
      ctx.font = font(600, 10);
      const w = ctx.measureText(text).width + 12;
      roundRectPath(ctx, right - w, y + PAD + 4, w, 16, 5);
      ctx.globalAlpha = 0.15;
      ctx.fillStyle = tone;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillText(text, right - w + 6, midY);
      right -= w + 6;
    }
    const labelX = x + PAD + 32;
    ctx.font = font(600, 13);
    ctx.fillStyle = colors.title;
    ctx.fillText(fitText(ctx, n.label, right - labelX), labelX, midY);

    // Summary.
    ctx.font = font(400, 13);
    ctx.fillStyle = colors.text;
    ctx.textBaseline = "top";
    for (const [i, line] of lines.entries()) {
      ctx.fillText(line, x + PAD, y + HEADER_H + i * LINE_H + 2);
    }

    // Footer: state on the left, node id on the right.
    const footY = y + h - FOOTER_H / 2 - 2;
    const idText = `#${n.id}`;
    ctx.textBaseline = "middle";
    ctx.fillStyle = colors.faint;
    ctx.font = font(400, 10, MONO);
    ctx.textAlign = "right";
    ctx.fillText(idText, x + CARD_W - PAD, footY);
    const idW = ctx.measureText(idText).width;
    ctx.textAlign = "left";
    ctx.font = font(500, 10);
    ctx.fillText(fitText(ctx, n.footer, CARD_W - PAD * 2 - idW - 8), x + PAD, footY);
  }

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, "image/png");
  });
  if (!blob) throw new Error("image too large for this browser");
  return { blob, scale };
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.replace(/[^\w.-]+/g, "-");
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoke on a later tick: revoking in the same tick as the click can cancel the download.
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
