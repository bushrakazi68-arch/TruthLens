import { jsPDF } from 'jspdf';
import type {
  MisinfoSourceEntry,
  ReportChartData,
  StructuredAnalysisReport,
} from './reportBuilder';

type Rgb = [number, number, number];

const COLORS = {
  headerBg: [5, 13, 18] as Rgb,
  accentTeal: [20, 230, 184] as Rgb,
  accentDark: [13, 148, 136] as Rgb,
  trustGreen: [5, 150, 105] as Rgb,
  warnAmber: [217, 119, 6] as Rgb,
  alertRed: [220, 38, 38] as Rgb,
  inkPrimary: [15, 23, 42] as Rgb,
  inkBody: [51, 65, 85] as Rgb,
  inkMuted: [100, 116, 139] as Rgb,
  surfaceLight: [248, 250, 252] as Rgb,
  surfaceTint: [240, 253, 250] as Rgb,
  borderLight: [203, 213, 225] as Rgb,
  gridLine: [226, 232, 240] as Rgb,
  white: [255, 255, 255] as Rgb,
};

const TONE_COLOR: Record<string, Rgb> = {
  accent: [13, 148, 136],
  trust: [5, 150, 105],
  warn: [217, 119, 6],
  alert: [220, 38, 38],
  muted: [100, 116, 139],
};

/**
 * Detect non-WinAnsi scripts (Devanagari, Telugu, Tamil, CJK, Arabic, etc.)
 * which jsPDF's built-in Helvetica font cannot encode directly.
 */
export function hasNonWinAnsiScript(text: string): boolean {
  if (!text) return false;
  const normalized = text
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2022\u00B7]/g, '*')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->');
  return /[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/.test(normalized);
}

/**
 * Normalize punctuation and strip non-WinAnsi characters so standard PDF fonts
 * render cleanly without corrupted byte gibberish.
 */
export function sanitizePdfText(text: string, fallback = ''): string {
  const raw = String(text || '')
    .replace(/\*\*/g, '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '*')
    .replace(/\u00B7/g, '|')
    .replace(/\u2026/g, '...')
    .replace(/\u2192/g, '->')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  // If stripping non-Latin script left only short punctuation/fragments, use fallback
  const alphaCount = (raw.match(/[A-Za-z0-9]/g) || []).length;
  if (!raw || (fallback && alphaCount < 8)) {
    return fallback;
  }
  return raw;
}

async function translateStringsToEnglish(texts: string[]): Promise<string[] | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function' || texts.length === 0) {
    return null;
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch('/api/translate/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target: 'en', texts }),
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    return Array.isArray(data?.translations) ? data.translations.map(String) : null;
  } catch {
    return null;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Translate any non-Latin report strings (such as Hindi/Marathi spoken transcripts)
 * into clean English before PDF generation, then sanitize all fields for Helvetica.
 */
export async function prepareEnglishReportForPdf(
  report: StructuredAnalysisReport,
): Promise<StructuredAnalysisReport> {
  const candidates: Array<{ key: string; value: string }> = [];
  const pushIfNeeded = (key: string, value?: string) => {
    if (value && hasNonWinAnsiScript(value)) {
      candidates.push({ key, value });
    }
  };

  pushIfNeeded('assistantConclusion', report.assistantConclusion);
  pushIfNeeded('executiveSummary', report.executiveSummary);
  pushIfNeeded('scope', report.scope);
  report.calculationSteps.forEach((cs, idx) => {
    pushIfNeeded(`calc.${idx}`, cs.simpleExplanation);
  });
  report.misinfoSources.forEach((ms, idx) => {
    pushIfNeeded(`ms.src.${idx}`, ms.sourceName);
    pushIfNeeded(`ms.det.${idx}`, ms.detail);
  });

  const translatedMap = new Map<string, string>();
  if (candidates.length > 0) {
    const translated = await translateStringsToEnglish(candidates.map((c) => c.value));
    if (translated) {
      candidates.forEach((c, idx) => {
        if (translated[idx]) translatedMap.set(c.key, translated[idx]);
      });
    }
  }

  const pick = (key: string, orig: string, fallback = '') =>
    sanitizePdfText(translatedMap.get(key) ?? orig, fallback);

  return {
    ...report,
    title: sanitizePdfText(report.title, 'TruthLens Analysis Report'),
    scope: pick('scope', report.scope, 'TruthLens Dataset'),
    timePeriod: sanitizePdfText(report.timePeriod, 'all'),
    dataFreshness: sanitizePdfText(report.dataFreshness, 'Not available'),
    verdictLabel: sanitizePdfText(report.verdictLabel, 'Verified Output'),
    executiveSummary: pick('executiveSummary', report.executiveSummary, 'Verified backend summary.'),
    assistantConclusion: pick(
      'assistantConclusion',
      report.assistantConclusion,
      hasNonWinAnsiScript(report.assistantConclusion)
        ? 'Voice summary was spoken in a regional script; verified English findings are summarized in the Executive Conclusion above.'
        : '',
    ),
    keyMetrics: report.keyMetrics.map((m) => ({
      label: sanitizePdfText(m.label),
      value: sanitizePdfText(m.value),
    })),
    pipelineStages: report.pipelineStages.map((s) => ({
      ...s,
      label: sanitizePdfText(s.label),
      detail: sanitizePdfText(s.detail),
    })),
    calculationSteps: report.calculationSteps.map((cs, idx) => ({
      ...cs,
      title: sanitizePdfText(cs.title),
      formula: sanitizePdfText(cs.formula),
      inputs: sanitizePdfText(cs.inputs),
      output: sanitizePdfText(cs.output),
      simpleExplanation: pick(`calc.${idx}`, cs.simpleExplanation),
    })),
    evidenceSources: report.evidenceSources.map((ev) => ({
      title: sanitizePdfText(ev.title, 'Tracked Source'),
      meta: sanitizePdfText(ev.meta),
      url: ev.url ? sanitizePdfText(ev.url) : undefined,
    })),
    inspectionCharts: report.inspectionCharts.map((ch) => ({
      ...ch,
      title: sanitizePdfText(ch.title),
      subtitle: sanitizePdfText(ch.subtitle),
      primaryLegend: sanitizePdfText(ch.primaryLegend),
      secondaryLegend: ch.secondaryLegend ? sanitizePdfText(ch.secondaryLegend) : undefined,
      series: ch.series.map((pt) => ({
        ...pt,
        label: sanitizePdfText(pt.label, '-'),
      })),
    })),
    misinfoSources: report.misinfoSources.map((ms, idx) => ({
      sourceName: pick(`ms.src.${idx}`, ms.sourceName, 'Recorded Source'),
      detail: pick(`ms.det.${idx}`, ms.detail, 'Tracked misinformation claim record'),
      severityOrRole: sanitizePdfText(ms.severityOrRole, 'Observed'),
      timestamp: sanitizePdfText(ms.timestamp, 'Undated'),
      url: ms.url ? sanitizePdfText(ms.url) : undefined,
    })),
    limitations: report.limitations.map((l) => sanitizePdfText(l)).filter(Boolean),
    dataSource: sanitizePdfText(report.dataSource, 'Neo4j + ChromaDB'),
  };
}

function fitLines(
  doc: jsPDF,
  text: string,
  maxWidth: number,
  maxLines: number,
  fontSize: number,
  style: 'normal' | 'bold' = 'normal',
): string[] {
  doc.setFont('helvetica', style);
  doc.setFontSize(fontSize);
  const all = doc.splitTextToSize(sanitizePdfText(text, '-'), maxWidth) as string[];
  if (all.length <= maxLines) return all;
  const trimmed = all.slice(0, maxLines);
  const last = trimmed[maxLines - 1];
  trimmed[maxLines - 1] = last.length > 3 ? `${last.slice(0, -3).trimEnd()}...` : '...';
  return trimmed;
}

function drawSectionHeading(doc: jsPDF, title: string, x: number, y: number, w: number): number {
  doc.setDrawColor(...COLORS.accentDark);
  doc.setLineWidth(0.45);
  doc.line(x, y, x + w, y);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(...COLORS.inkPrimary);
  doc.text(title.toUpperCase(), x, y + 4.5);
  return y + 7.5;
}

function drawPipelineFlowGraph(
  doc: jsPDF,
  stages: StructuredAnalysisReport['pipelineStages'],
  x: number,
  y: number,
  w: number,
): number {
  const list = stages.slice(0, 5);
  if (list.length === 0) return y;
  const gap = 5;
  const boxW = (w - gap * (list.length - 1)) / list.length;
  const boxH = 19;

  list.forEach((st, idx) => {
    const bx = x + idx * (boxW + gap);
    const barColor: Rgb =
      st.status === 'executed'
        ? COLORS.trustGreen
        : st.status === 'dropped'
        ? COLORS.warnAmber
        : COLORS.inkMuted;
    const statusText =
      st.status === 'executed' ? 'EXECUTED' : st.status === 'dropped' ? 'STOPPED' : 'SKIPPED';

    // Card background + top status bar
    doc.setFillColor(...COLORS.white);
    doc.setDrawColor(...COLORS.borderLight);
    doc.setLineWidth(0.3);
    doc.roundedRect(bx, y, boxW, boxH, 1.5, 1.5, 'FD');

    doc.setFillColor(...barColor);
    doc.rect(bx + 0.3, y + 0.3, boxW - 0.6, 1.8, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...barColor);
    doc.text(statusText, bx + 2.2, y + 5.2);

    const titleLines = fitLines(doc, st.label.replace(/^\d+\.\s*/, ''), boxW - 4.4, 1, 7.6, 'bold');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(...COLORS.inkPrimary);
    doc.text(titleLines[0] || st.label, bx + 2.2, y + 9.5);

    const detailLines = fitLines(doc, st.detail, boxW - 4.4, 2, 6.7, 'normal');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.7);
    doc.setTextColor(...COLORS.inkMuted);
    detailLines.forEach((line, li) => {
      doc.text(line, bx + 2.2, y + 13.3 + li * 3.1);
    });

    // Connecting vector arrow to next stage
    if (idx < list.length - 1) {
      const ax1 = bx + boxW + 0.6;
      const ax2 = bx + boxW + gap - 1.2;
      const ay = y + boxH / 2;
      doc.setDrawColor(...COLORS.inkMuted);
      doc.setLineWidth(0.4);
      doc.line(ax1, ay, ax2, ay);
      doc.setFillColor(...COLORS.inkMuted);
      doc.triangle(ax2, ay - 1.1, ax2, ay + 1.1, ax2 + 1.3, ay, 'F');
    }
  });

  return y + boxH + 4;
}

function drawInspectionChart(
  doc: jsPDF,
  chart: ReportChartData,
  x: number,
  y: number,
  w: number,
  h: number,
): void {
  // Container box
  doc.setFillColor(...COLORS.white);
  doc.setDrawColor(...COLORS.borderLight);
  doc.setLineWidth(0.35);
  doc.roundedRect(x, y, w, h, 2, 2, 'FD');

  // Chart title & subtitle
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.8);
  doc.setTextColor(...COLORS.inkPrimary);
  doc.text(fitLines(doc, chart.title, w - 8, 1, 8.8, 'bold')[0], x + 4, y + 6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.1);
  doc.setTextColor(...COLORS.inkMuted);
  doc.text(fitLines(doc, chart.subtitle, w - 8, 1, 7.1, 'normal')[0], x + 4, y + 10.2);

  // Legend row
  const legendY = y + 14.5;
  doc.setFillColor(...COLORS.accentDark);
  doc.rect(x + 4, legendY - 2, 2.5, 2.5, 'F');
  doc.setFontSize(6.8);
  doc.setTextColor(...COLORS.inkBody);
  doc.text(chart.primaryLegend, x + 8, legendY);

  if (chart.secondaryLegend) {
    doc.setFillColor(...COLORS.alertRed);
    doc.rect(x + 42, legendY - 2, 2.5, 2.5, 'F');
    doc.text(chart.secondaryLegend, x + 46, legendY);
  }

  const pts = chart.series.slice(0, 10);
  if (pts.length === 0) {
    doc.setFontSize(8);
    doc.setTextColor(...COLORS.inkMuted);
    doc.text('No data points returned for this inspection window.', x + 6, y + h / 2);
    return;
  }

  // Plot area bounds
  const plotX = x + 11;
  const plotY = y + 19;
  const plotW = w - 16;
  const plotH = h - 31;
  const baseLineY = plotY + plotH;

  const rawMax = Math.max(
    1,
    ...pts.map((p) => Math.max(p.value, p.secondaryValue ?? 0)),
  );
  const niceMax =
    rawMax <= 5 ? 5 : rawMax <= 10 ? 10 : rawMax <= 25 ? 25 : rawMax <= 50 ? 50 : rawMax <= 100 ? 100 : Math.ceil(rawMax * 1.15);

  // Horizontal gridlines & Y ticks
  for (let g = 0; g <= 3; g++) {
    const gy = baseLineY - (plotH * g) / 3;
    doc.setDrawColor(...(g === 0 ? COLORS.borderLight : COLORS.gridLine));
    doc.setLineWidth(g === 0 ? 0.35 : 0.2);
    doc.line(plotX, gy, plotX + plotW, gy);
    const tickVal = Math.round((niceMax * g) / 3);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(...COLORS.inkMuted);
    doc.text(String(tickVal), x + 9.2, gy + 1, { align: 'right' });
  }

  // Draw bars (and secondary comparison bar or point line if present)
  const slotW = plotW / pts.length;
  const hasSecondary = pts.some((p) => typeof p.secondaryValue === 'number');
  const barW = Math.min(hasSecondary ? 6.5 : 12, slotW * (hasSecondary ? 0.34 : 0.56));

  pts.forEach((pt, idx) => {
    const cx = plotX + idx * slotW + slotW / 2;
    const barColor = TONE_COLOR[pt.tone || 'accent'] || COLORS.accentDark;
    const valH = Math.max(pt.value > 0 ? 1.2 : 0.3, (pt.value / niceMax) * plotH);
    const bx = hasSecondary ? cx - barW - 0.5 : cx - barW / 2;
    const by = baseLineY - valH;

    doc.setFillColor(...barColor);
    doc.rect(bx, by, barW, valH, 'F');

    // Primary numeric value label
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    doc.setTextColor(...COLORS.inkPrimary);
    doc.text(String(Math.round(pt.value * 10) / 10), bx + barW / 2, Math.max(plotY + 2.5, by - 1.2), {
      align: 'center',
    });

    if (typeof pt.secondaryValue === 'number') {
      const sValH = Math.max(pt.secondaryValue > 0 ? 1.2 : 0.3, (pt.secondaryValue / niceMax) * plotH);
      const sx = cx + 0.5;
      const sy = baseLineY - sValH;
      doc.setFillColor(...COLORS.alertRed);
      doc.rect(sx, sy, barW, sValH, 'F');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.2);
      doc.setTextColor(...COLORS.alertRed);
      doc.text(String(pt.secondaryValue), sx + barW / 2, Math.max(plotY + 2.5, sy - 1.2), {
        align: 'center',
      });
    }

    // X axis label
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.4);
    doc.setTextColor(...COLORS.inkBody);
    const shortLbl = pt.label.length > 10 && pts.length > 5 ? pt.label.slice(0, 9) : pt.label;
    doc.text(shortLbl, cx, baseLineY + 4.2, { align: 'center' });
  });
}

function drawMisinfoSourcesTable(
  doc: jsPDF,
  sources: MisinfoSourceEntry[],
  x: number,
  y: number,
  w: number,
  maxBottomY: number,
): number {
  const cols = [
    { label: 'SOURCE / OUTLET', width: w * 0.22 },
    { label: 'CLAIM / PROVENANCE DETAIL', width: w * 0.44 },
    { label: 'ROLE / SEVERITY', width: w * 0.17 },
    { label: 'TIMESTAMP', width: w * 0.17 },
  ];

  // Header bar
  doc.setFillColor(...COLORS.headerBg);
  doc.rect(x, y, w, 6.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.8);
  doc.setTextColor(...COLORS.white);
  let cx = x + 2;
  for (const c of cols) {
    doc.text(c.label, cx, y + 4.4);
    cx += c.width;
  }
  let curY = y + 6.5;

  const rows =
    sources.length > 0
      ? sources.slice(0, 5)
      : [
          {
            sourceName: 'No Matching Sources',
            detail: 'TruthLens found 0 stored misinformation records matching this geographic/time filter.',
            severityOrRole: 'Empty Scope',
            timestamp: '-',
          },
        ];

  for (let i = 0; i < rows.length; i++) {
    const rowH = 11.2;
    if (curY + rowH > maxBottomY) break;
    const r = rows[i];

    doc.setFillColor(...(i % 2 === 0 ? COLORS.surfaceLight : COLORS.white));
    doc.setDrawColor(...COLORS.gridLine);
    doc.setLineWidth(0.2);
    doc.rect(x, curY, w, rowH, 'FD');

    let rx = x + 2;
    // Col 1: Source Name
    const srcLines = fitLines(doc, r.sourceName, cols[0].width - 3, 2, 7.2, 'bold');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.setTextColor(...COLORS.inkPrimary);
    srcLines.forEach((l, li) => doc.text(l, rx, curY + 4 + li * 3.3));
    rx += cols[0].width;

    // Col 2: Detail
    const detLines = fitLines(doc, r.detail, cols[1].width - 3, 2, 7.0, 'normal');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.0);
    doc.setTextColor(...COLORS.inkBody);
    detLines.forEach((l, li) => doc.text(l, rx, curY + 4 + li * 3.3));
    rx += cols[1].width;

    // Col 3: Role / Severity
    const roleLines = fitLines(doc, r.severityOrRole, cols[2].width - 3, 2, 6.9, 'bold');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.9);
    doc.setTextColor(...COLORS.accentDark);
    roleLines.forEach((l, li) => doc.text(l, rx, curY + 4 + li * 3.3));
    rx += cols[2].width;

    // Col 4: Timestamp
    const tsLines = fitLines(doc, r.timestamp, cols[3].width - 3, 2, 6.8, 'normal');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(...COLORS.inkMuted);
    tsLines.forEach((l, li) => doc.text(l, rx, curY + 4 + li * 3.3));

    curY += rowH;
  }

  return curY + 3;
}

/**
 * Pure synchronous builder that guarantees an aligned, readable 2-page PDF document.
 * Page 1: Structured Analysis, Verdict, Clean Spoken Summary, Metrics & Calculations.
 * Page 2: Pipeline Execution Diagram, Visual Inspection Graphs, Misinformation Sources & Limitations.
 */
export function buildAnalysisPdfDocument(cleanReport: StructuredAnalysisReport): jsPDF {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth(); // 210 mm
  const pageH = doc.internal.pageSize.getHeight(); // 297 mm
  const margin = 14;
  const contentW = pageW - margin * 2; // 182 mm

  // ════════════════════════════════════════════════════════════════════════
  // PAGE 1 — ANALYSIS, METRICS & BACKEND CALCULATIONS
  // ════════════════════════════════════════════════════════════════════════
  doc.setFillColor(...COLORS.headerBg);
  doc.rect(0, 0, pageW, 25, 'F');
  doc.setFillColor(...COLORS.accentTeal);
  doc.rect(0, 24, pageW, 1.1, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14.5);
  doc.setTextColor(240, 246, 250);
  doc.text('TruthLens', margin, 11.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(148, 173, 191);
  doc.text('Intelligence, Analytics & Calculation Report', margin + 28, 11.5);

  doc.setFontSize(8);
  doc.setTextColor(...COLORS.accentTeal);
  doc.text(`Report ID: ${cleanReport.reportId}   |   Generated: ${cleanReport.generatedAt}`, margin, 19);

  let y = 32;

  // Report Title + Verdict Badge
  const titleLines = fitLines(doc, cleanReport.title, contentW - 46, 2, 12.5, 'bold');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.setTextColor(...COLORS.inkPrimary);
  titleLines.forEach((l, idx) => doc.text(l, margin, y + idx * 5.2));

  const badgeRgb: Rgb =
    cleanReport.verdictTone === 'alert'
      ? COLORS.alertRed
      : cleanReport.verdictTone === 'warn'
      ? COLORS.warnAmber
      : COLORS.trustGreen;
  const verdictTxt = fitLines(doc, cleanReport.verdictLabel, 42, 1, 7.5, 'bold')[0];
  const badgeW = Math.min(46, Math.max(26, doc.getTextWidth(verdictTxt) + 7));
  doc.setFillColor(...badgeRgb);
  doc.roundedRect(pageW - margin - badgeW, y - 4.2, badgeW, 6.2, 1.5, 1.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(...COLORS.white);
  doc.text(verdictTxt, pageW - margin - badgeW / 2, y - 0.1, { align: 'center' });

  y += titleLines.length * 5.2 + 2.5;

  // Aligned Metadata Card
  doc.setFillColor(...COLORS.surfaceLight);
  doc.setDrawColor(...COLORS.borderLight);
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, y, contentW, 18.5, 1.8, 1.8, 'FD');

  const metaLeftX = margin + 3.5;
  const metaRightX = margin + contentW / 2 + 2;
  const metaHalfW = contentW / 2 - 6;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(...COLORS.inkPrimary);
  doc.text(`Scope / Subject: ${fitLines(doc, cleanReport.scope, metaHalfW - 24, 1, 7.8, 'bold')[0]}`, metaLeftX, y + 5.5);
  doc.text(`Time Window: ${cleanReport.timePeriod}`, metaRightX, y + 5.5);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(...COLORS.inkBody);
  doc.text(`Backend Tool: ${cleanReport.toolName}`, metaLeftX, y + 10.8);
  doc.text(`Data Freshness: ${cleanReport.dataFreshness}`, metaRightX, y + 10.8);

  doc.setFontSize(7.3);
  doc.setTextColor(...COLORS.inkMuted);
  doc.text(`Pipeline Verdict: ${cleanReport.verdictLabel}`, metaLeftX, y + 15.8);
  doc.text('Format: 2-Page Grounded Audit Brief', metaRightX, y + 15.8);

  y += 23;

  // Section 1: Executive Conclusion & Spoken Summary
  y = drawSectionHeading(doc, '1. Executive Analysis & Spoken Summary', margin, y, contentW);

  const execLines = fitLines(doc, cleanReport.executiveSummary, contentW, 4, 9.0, 'normal');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.0);
  doc.setTextColor(...COLORS.inkPrimary);
  execLines.forEach((l) => {
    doc.text(l, margin, y);
    y += 4.3;
  });

  if (cleanReport.assistantConclusion) {
    y += 1.5;
    const sumLines = fitLines(doc, cleanReport.assistantConclusion, contentW - 8, 4, 8.4, 'normal');
    const boxH = 7.5 + sumLines.length * 4.0;
    doc.setFillColor(...COLORS.surfaceTint);
    doc.setDrawColor(...COLORS.borderLight);
    doc.roundedRect(margin, y, contentW, boxH, 1.5, 1.5, 'FD');
    doc.setFillColor(...COLORS.accentDark);
    doc.rect(margin, y, 1.3, boxH, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(...COLORS.accentDark);
    doc.text('Spoken Assistant Summary (Translated / Verified English):', margin + 4, y + 4.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.4);
    doc.setTextColor(...COLORS.inkBody);
    sumLines.forEach((l, idx) => {
      doc.text(l, margin + 4, y + 8.8 + idx * 4.0);
    });
    y += boxH + 3.5;
  } else {
    y += 2.5;
  }

  // Section 2: Key Backend Metrics (2-Column Balanced Grid, max 6 cards)
  if (cleanReport.keyMetrics.length > 0) {
    y = drawSectionHeading(doc, '2. Key Backend Metrics', margin, y, contentW);
    const metrics = cleanReport.keyMetrics.slice(0, 6);
    const colW = (contentW - 4) / 2;
    for (let i = 0; i < metrics.length; i += 2) {
      for (let c = 0; c < 2 && i + c < metrics.length; c++) {
        const m = metrics[i + c];
        const mx = margin + c * (colW + 4);
        doc.setFillColor(...COLORS.surfaceLight);
        doc.setDrawColor(...COLORS.borderLight);
        doc.roundedRect(mx, y, colW, 11.5, 1.4, 1.4, 'FD');

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.4);
        doc.setTextColor(...COLORS.inkMuted);
        doc.text(m.label, mx + 3, y + 4.3);

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.2);
        doc.setTextColor(...COLORS.inkPrimary);
        doc.text(fitLines(doc, m.value, colW - 6, 1, 9.2, 'bold')[0], mx + 3, y + 9.2);
      }
      y += 13.5;
    }
    y += 1.5;
  }

  // Section 3: Simplified Step-by-Step Backend Calculations (strictly bounded within Page 1)
  if (cleanReport.calculationSteps.length > 0) {
    y = drawSectionHeading(doc, '3. How the Backend Calculated This (Simplified)', margin, y, contentW);
    const maxPage1Y = pageH - 17;
    for (const cs of cleanReport.calculationSteps.slice(0, 4)) {
      const expLines = fitLines(doc, cs.simpleExplanation, contentW - 7, 2, 8.0, 'normal');
      const formLine = fitLines(doc, `Formula: ${cs.formula}`, contentW - 7, 1, 7.3, 'normal')[0];
      const inpLine = fitLines(doc, `Inputs: ${cs.inputs}  |  Result: ${cs.output}`, contentW - 7, 1, 7.4, 'bold')[0];
      const cardH = 12.5 + expLines.length * 3.7;
      if (y + cardH > maxPage1Y) break;

      doc.setFillColor(...COLORS.white);
      doc.setDrawColor(...COLORS.borderLight);
      doc.setLineWidth(0.28);
      doc.roundedRect(margin, y, contentW, cardH, 1.5, 1.5, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.6);
      doc.setTextColor(...COLORS.inkPrimary);
      doc.text(`Step ${cs.step}: ${fitLines(doc, cs.title, contentW - 14, 1, 8.6, 'bold')[0]}`, margin + 3, y + 4.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.0);
      doc.setTextColor(...COLORS.inkBody);
      expLines.forEach((l, li) => {
        doc.text(l, margin + 3, y + 8.4 + li * 3.7);
      });

      const metaY = y + 8.6 + expLines.length * 3.7;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(...COLORS.inkMuted);
      doc.text(formLine, margin + 3, metaY);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.3);
      doc.setTextColor(...COLORS.trustGreen);
      doc.text(inpLine, margin + 3, metaY + 3.4);

      y += cardH + 2.5;
    }
  }

  // ════════════════════════════════════════════════════════════════════════
  // PAGE 2 — INSPECTION GRAPHS, PIPELINE FLOW & MISINFORMATION SOURCES
  // ════════════════════════════════════════════════════════════════════════
  doc.addPage();
  doc.setFillColor(...COLORS.headerBg);
  doc.rect(0, 0, pageW, 15, 'F');
  doc.setFillColor(...COLORS.accentTeal);
  doc.rect(0, 14, pageW, 0.9, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(240, 246, 250);
  doc.text('TruthLens  |  Inspection Graphs & Misinformation Provenance', margin, 9.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(...COLORS.accentTeal);
  doc.text(cleanReport.reportId, pageW - margin, 9.5, { align: 'right' });

  let y2 = 21;

  // Section 4: Methodology & Pipeline Execution Graph
  y2 = drawSectionHeading(doc, '4. Methodology & Pipeline Execution Graph', margin, y2, contentW);
  y2 = drawPipelineFlowGraph(doc, cleanReport.pipelineStages, margin, y2, contentW);

  // Section 5: Visual Inspection Graphs
  y2 = drawSectionHeading(doc, '5. Backend Data Inspection Graphs', margin, y2, contentW);
  const charts = cleanReport.inspectionCharts.slice(0, 2);
  const chartH = 78;
  if (charts.length === 2) {
    const cardW = (contentW - 4) / 2;
    drawInspectionChart(doc, charts[0], margin, y2, cardW, chartH);
    drawInspectionChart(doc, charts[1], margin + cardW + 4, y2, cardW, chartH);
  } else if (charts.length === 1) {
    drawInspectionChart(doc, charts[0], margin, y2, contentW, chartH);
  } else {
    drawInspectionChart(
      doc,
      {
        kind: 'comparison',
        title: 'Backend Inspection Coverage',
        subtitle: `Scope: ${cleanReport.scope} (${cleanReport.timePeriod})`,
        primaryLegend: 'Reported Metrics',
        series: cleanReport.keyMetrics.slice(0, 4).map((m) => ({
          label: m.label.slice(0, 12),
          value: Number(String(m.value).replace(/[^0-9.]/g, '')) || 0,
          tone: 'accent',
        })),
      },
      margin,
      y2,
      contentW,
      chartH,
    );
  }
  y2 += chartH + 5;

  // Section 6: Source of the Misinformation & Grounding Evidence
  y2 = drawSectionHeading(doc, '6. Source of the Misinformation & Tracked Provenance', margin, y2, contentW);
  const fallbackSources: MisinfoSourceEntry[] =
    cleanReport.misinfoSources.length > 0
      ? cleanReport.misinfoSources
      : cleanReport.evidenceSources.map((ev) => ({
          sourceName: ev.title,
          detail: ev.meta,
          severityOrRole: 'Evidence',
          timestamp: cleanReport.dataFreshness,
          url: ev.url,
        }));
  y2 = drawMisinfoSourcesTable(doc, fallbackSources, margin, y2, contentW, pageH - 42);

  // Section 7: Data Source & Limitations (strictly within Page 2 footer boundary)
  if (y2 < pageH - 22) {
    y2 = drawSectionHeading(doc, '7. Data Source & Analytical Limitations', margin, y2, contentW);
    const limText = [
      `Primary Backend Store: ${cleanReport.dataSource}`,
      ...cleanReport.limitations.slice(0, 2).map((l) => `* ${l}`),
    ].join('\n');
    const limLines = fitLines(doc, limText, contentW - 6, 4, 7.6, 'normal');
    const boxH = Math.min(pageH - 16 - y2, 5 + limLines.length * 3.6);
    if (boxH > 6) {
      doc.setFillColor(...COLORS.surfaceLight);
      doc.setDrawColor(...COLORS.borderLight);
      doc.roundedRect(margin, y2, contentW, boxH, 1.4, 1.4, 'FD');
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.6);
      doc.setTextColor(...COLORS.inkBody);
      limLines.forEach((l, li) => {
        if (y2 + 4.3 + li * 3.6 < pageH - 15) {
          doc.text(l, margin + 3, y2 + 4.3 + li * 3.6);
        }
      });
    }
  }

  // ── Consistent Page 1 of 2 & Page 2 of 2 Footers ──────────────────────
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(...COLORS.borderLight);
    doc.setLineWidth(0.3);
    doc.line(margin, pageH - 12, pageW - margin, pageH - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(...COLORS.inkMuted);
    doc.text('TruthLens | Evidence-Grounded Misinformation Intelligence', margin, pageH - 7.5);
    doc.text(`Page ${p} of ${totalPages}`, pageW - margin, pageH - 7.5, { align: 'right' });
  }

  return doc;
}

/**
 * Prepare English-clean data and trigger download of the strictly 2-page PDF report.
 */
export async function downloadAnalysisPdf(report: StructuredAnalysisReport): Promise<string> {
  const cleanReport = await prepareEnglishReportForPdf(report);
  const doc = buildAnalysisPdfDocument(cleanReport);
  const filename = `TruthLens-Report-${cleanReport.reportId}.pdf`;
  doc.save(filename);
  return filename;
}
