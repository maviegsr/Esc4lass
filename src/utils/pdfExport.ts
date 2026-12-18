import { jsPDF } from 'jspdf';
import autoTableImport from 'jspdf-autotable';
import type { AppData, Employee, ShiftType } from '../types/schedule';

type AutoTableFn = typeof autoTableImport;

function invokeAutoTable(doc: jsPDF, options: Parameters<AutoTableFn>[1]): void {
  const mod = autoTableImport as unknown as
    | AutoTableFn
    | { default?: AutoTableFn; autoTable?: AutoTableFn };
  const fn: AutoTableFn | undefined =
    typeof mod === 'function'
      ? mod
      : typeof mod?.default === 'function'
        ? mod.default
        : typeof mod?.autoTable === 'function'
          ? mod.autoTable
          : undefined;

  if (fn) {
    fn(doc, options);
    return;
  }

  const docWithMethod = doc as unknown as { autoTable?: (opts: Parameters<AutoTableFn>[1]) => void };
  if (typeof docWithMethod.autoTable === 'function') {
    docWithMethod.autoTable(options);
    return;
  }

  throw new Error('Módulo jspdf-autotable não pôde ser inicializado.');
}
import {
  computeEmployeeStats,
  formatMinutes,
  formatMonthName,
  getMonthDates,
  isWorkingAssignment,
  makeAssignmentKey,
  parseTimeToMinutes,
  resolveStandardShiftIds,
  toDateKey,
} from './time';

interface ScheduledEntry {
  name: string;
  timeRange: string;
  isCustomTime: boolean;
  tag?: string;
  startMinutes: number;
}

interface OffEntry {
  name: string;
  reason: string;
  isDefaultFolga: boolean;
}

interface DayCellData {
  date: Date;
  dateKey: string;
  dayNum: number;
  isSunday: boolean;
  isSaturday: boolean;
  holidayName?: string;
  morning: ScheduledEntry[];
  afternoon: ScheduledEntry[];
  sunday: ScheduledEntry[];
  off: OffEntry[];
}

type RGB = [number, number, number];

const WEEKDAY_HEADERS_MON = ['SEGUNDA', 'TERÇA', 'QUARTA', 'QUINTA', 'SEXTA', 'SÁBADO', 'DOMINGO'];
const WEEKDAY_HEADERS_SUN = ['DOMINGO', 'SEGUNDA', 'TERÇA', 'QUARTA', 'QUINTA', 'SEXTA', 'SÁBADO'];

// Cohesive high-contrast soft-aesthetic / clean-girl palette (print & wall friendly!)
const PALETTE = {
  ink: [59, 34, 38] as RGB,             // #3B2226 deep cherry-cocoa
  slateDark: [155, 28, 44] as RGB,      // #9B1C2C cherry-wine header
  slateMuted: [116, 84, 90] as RGB,     // #74545A soft mauve-cocoa
  slateSubtle: [132, 100, 106] as RGB,  // #84646A warm taupe-rose
  border: [238, 219, 210] as RGB,       // #EEDBD2 warm cream-blush hairline
  borderStrong: [212, 178, 170] as RGB, // #D4B2AA dusty rose border
  bgMuted: [251, 243, 230] as RGB,      // #FBF3E6 butter cream

  // Manhã — Soft Blush & Cherry-Wine
  morningBar: [155, 28, 44] as RGB,      // #9B1C2C
  morningBg: [251, 230, 234] as RGB,     // #FBE6EA
  morningBorder: [241, 198, 206] as RGB, // #F1C6CE
  morningText: [126, 21, 35] as RGB,     // #7E1523

  // Tarde — Warm Butter Caramel
  afternoonBar: [184, 106, 46] as RGB,   // #B86A2E
  afternoonBg: [252, 239, 216] as RGB,   // #FCEFD8
  afternoonBorder: [242, 210, 168] as RGB,// #F2D2A8
  afternoonText: [138, 72, 22] as RGB,   // #8A4816

  // Domingo — Soft Cabana Baby Blue
  sundayBar: [74, 118, 166] as RGB,      // #4A76A6
  sundayHeader: [64, 104, 148] as RGB,   // #406894
  sundayCellBg: [241, 247, 253] as RGB,  // #F1F7FD
  sundayCardBg: [221, 233, 246] as RGB,  // #DDE9F6
  sundayBorder: [184, 208, 234] as RGB,  // #B8D0EA
  sundayText: [46, 78, 114] as RGB,      // #2E4E72

  // Sábado & Feriado
  satHeader: [164, 92, 104] as RGB,      // #A45C68 dusty rose
  satCellBg: [253, 247, 248] as RGB,     // #FDF7F8
  satTopBg: [250, 236, 240] as RGB,      // #FAECF0
  holidayBg: [253, 244, 226] as RGB,     // #FDF4E2
  holidayTopBg: [251, 234, 204] as RGB,  // #FBEACC
  holidayText: [152, 82, 26] as RGB,     // #98521A
};

/**
 * Keeps text strictly inside Latin-1 / Windows-1252 so jsPDF built-in Helvetica renders crisp Portuguese accents.
 */
function sanitizePdfText(text: string | null | undefined): string {
  return String(text ?? '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2192/g, '->')
    .replace(/\u2022/g, '-')
    .replace(/[^\x20-\xFF\n]/g, '')
    .trim();
}

/**
 * Formats all-lowercase names neatly into Title Case (e.g. "janaina" -> "Janaina") while preserving user casing like "Márcia".
 */
function formatDisplayName(rawName: string): string {
  const clean = sanitizePdfText(rawName);
  if (!clean) return '';
  if (clean === clean.toLowerCase()) {
    return clean
      .split(/\s+/)
      .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
      .join(' ');
  }
  return clean;
}

function fitTextToWidth(doc: jsPDF, text: string, maxWidth: number): string {
  if (maxWidth <= 3) return '';
  if (doc.getTextWidth(text) <= maxWidth) return text;
  const ellipsis = '..';
  let trimmed = text;
  while (trimmed.length > 1 && doc.getTextWidth(trimmed + ellipsis) > maxWidth) {
    trimmed = trimmed.slice(0, -1);
  }
  return trimmed + ellipsis;
}

function formatIssuedDate(date: Date): string {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
}

function buildFilename(companyName: string, anchorDate: Date): string {
  const slugCompany = (companyName || 'escala')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  const year = anchorDate.getFullYear();
  const month = String(anchorDate.getMonth() + 1).padStart(2, '0');
  return `calendario_escala_${slugCompany || 'padaria'}_${year}_${month}.pdf`;
}

function classifyMonthDays(
  data: AppData,
  employees: Employee[],
  monthDates: Date[],
  shiftMap: Map<string, ShiftType>,
  resolved: { morningShiftId: string; afternoonShiftId: string; sundayShiftId: string }
): DayCellData[] {
  const holidayMap = new Map(data.holidays.map((h) => [h.date, h.name]));
  const { morningShiftId, afternoonShiftId, sundayShiftId } = resolved;

  return monthDates.map((date) => {
    const dateKey = toDateKey(date);
    const dow = date.getDay();
    const isSunday = dow === 0;
    const isSaturday = dow === 6;
    const holidayName = holidayMap.get(dateKey);

    const morning: ScheduledEntry[] = [];
    const afternoon: ScheduledEntry[] = [];
    const sunday: ScheduledEntry[] = [];
    const off: OffEntry[] = [];

    for (const emp of employees) {
      const assignment = data.assignments[makeAssignmentKey(emp.id, dateKey)];
      if (!assignment) continue;
      const shift = shiftMap.get(assignment.shiftId);
      if (!shift) continue;

      const displayName = formatDisplayName(emp.name);

      if (!isWorkingAssignment(assignment, shiftMap)) {
        const reason = sanitizePdfText(shift.name || shift.code || 'Folga');
        off.push({
          name: displayName,
          reason,
          isDefaultFolga: reason.toLowerCase() === 'folga' || shift.code.toUpperCase() === 'F',
        });
        continue;
      }

      const start = assignment.customStartTime ?? shift.startTime;
      const end = assignment.customEndTime ?? shift.endTime;
      const startMin = parseTimeToMinutes(start);
      const isCustomTime = Boolean(
        (assignment.customStartTime && assignment.customStartTime !== shift.startTime) ||
          (assignment.customEndTime && assignment.customEndTime !== shift.endTime)
      );
      const timeRange = start && end ? `${start}-${end}` : sanitizePdfText(shift.code || shift.name);

      const codeUpper = shift.code.trim().toUpperCase();
      const nameLower = shift.name.trim().toLowerCase();
      const isKnownMorning =
        shift.id === morningShiftId || codeUpper === 'M' || nameLower.includes('manh');
      const isKnownAfternoon =
        shift.id === afternoonShiftId ||
        codeUpper === 'T' ||
        nameLower.includes('tard') ||
        shift.isNightShift;
      const isKnownSunday =
        shift.id === sundayShiftId || codeUpper === 'DOM' || nameLower.includes('dom');

      const entry: ScheduledEntry = {
        name: displayName,
        timeRange: sanitizePdfText(timeRange),
        isCustomTime,
        tag: !isKnownMorning && !isKnownAfternoon && !isKnownSunday && shift.code
          ? sanitizePdfText(shift.code)
          : undefined,
        startMinutes: startMin ?? 9999,
      };

      if (isSunday) {
        sunday.push(entry);
      } else if (isKnownAfternoon && !isKnownMorning) {
        afternoon.push(entry);
      } else if (isKnownMorning && !isKnownAfternoon) {
        morning.push(entry);
      } else {
        // Custom shift: classify by end time / start time
        const endMin = parseTimeToMinutes(end);
        if ((startMin !== null && startMin >= 10 * 60) || (endMin !== null && endMin >= 18 * 60)) {
          afternoon.push(entry);
        } else {
          morning.push(entry);
        }
      }
    }

    const sortEntries = (a: ScheduledEntry, b: ScheduledEntry) =>
      a.name.localeCompare(b.name, 'pt-BR');
    morning.sort(sortEntries);
    afternoon.sort(sortEntries);
    sunday.sort(sortEntries);
    off.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

    return {
      date,
      dateKey,
      dayNum: date.getDate(),
      isSunday,
      isSaturday,
      holidayName: holidayName ? sanitizePdfText(holidayName) : undefined,
      morning,
      afternoon,
      sunday,
      off,
    };
  });
}

function buildCalendarWeeks(dayCells: DayCellData[], weekStartsOn: 0 | 1): Array<Array<DayCellData | null>> {
  if (dayCells.length === 0) return [];
  const firstDow = dayCells[0].date.getDay();
  const leadingBlanks = (firstDow - weekStartsOn + 7) % 7;

  const flat: Array<DayCellData | null> = [];
  for (let i = 0; i < leadingBlanks; i++) flat.push(null);
  for (const cell of dayCells) flat.push(cell);
  while (flat.length % 7 !== 0) flat.push(null);

  const weeks: Array<Array<DayCellData | null>> = [];
  for (let i = 0; i < flat.length; i += 7) {
    weeks.push(flat.slice(i, i + 7));
  }
  return weeks;
}

function drawHeaderLegendCard(
  doc: jsPDF,
  x: number,
  y: number,
  title: string,
  subtitle: string,
  barColor: RGB,
  bgColor: RGB,
  borderColor: RGB,
  titleColor: RGB
): number {
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  const titleW = doc.getTextWidth(title);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.1);
  const subW = doc.getTextWidth(subtitle);
  const cardW = Math.max(titleW, subW) + 8.5;
  const cardH = 10.6;

  doc.setFillColor(bgColor[0], bgColor[1], bgColor[2]);
  doc.setDrawColor(borderColor[0], borderColor[1], borderColor[2]);
  doc.setLineWidth(0.28);
  doc.roundedRect(x, y, cardW, cardH, 1.8, 1.8, 'FD');

  doc.setFillColor(barColor[0], barColor[1], barColor[2]);
  doc.roundedRect(x + 1.4, y + 1.5, 1.6, cardH - 3.0, 0.7, 0.7, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  doc.setTextColor(titleColor[0], titleColor[1], titleColor[2]);
  doc.text(title, x + 4.4, y + 4.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.1);
  doc.setTextColor(PALETTE.slateDark[0], PALETTE.slateDark[1], PALETTE.slateDark[2]);
  doc.text(subtitle, x + 4.4, y + 8.6);

  return cardW;
}

/**
 * Draws a crisp, high-legibility rounded shift card inside a calendar cell:
 * Soft tinted background + bold vertical color stripe + micro header ("MANHÃ   06:00-15:24") + large bold employee names!
 */
function drawShiftBlock(
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  label: string,
  defaultTimeText: string,
  entries: ScheduledEntry[],
  barColor: RGB,
  bgColor: RGB,
  borderColor: RGB,
  labelColor: RGB
) {
  if (entries.length === 0 || h < 5) return;

  // Rounded tinted card + solid left stripe
  doc.setFillColor(bgColor[0], bgColor[1], bgColor[2]);
  doc.setDrawColor(borderColor[0], borderColor[1], borderColor[2]);
  doc.setLineWidth(0.2);
  doc.roundedRect(x, y, w, h, 1.2, 1.2, 'FD');

  doc.setFillColor(barColor[0], barColor[1], barColor[2]);
  doc.roundedRect(x, y, 1.5, h, 0.6, 0.6, 'F');

  const padL = 2.6;
  const padR = 1.6;
  const innerW = w - padL - padR;

  // Determine uniform time range to display in card header
  const uniqueTimes = Array.from(new Set(entries.map((e) => e.timeRange).filter(Boolean)));
  const headerTime = uniqueTimes.length === 1 ? uniqueTimes[0] : defaultTimeText;

  // Micro-header row: SHIFT LABEL (left) + EXACT TIME (right)
  const headerBaseline = y + 3.0;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.9);
  doc.setTextColor(labelColor[0], labelColor[1], labelColor[2]);
  doc.text(label, x + padL, headerBaseline);

  if (headerTime) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.9);
    doc.setTextColor(PALETTE.slateMuted[0], PALETTE.slateMuted[1], PALETTE.slateMuted[2]);
    doc.text(headerTime, x + w - padR, headerBaseline, { align: 'right' });
  }

  // Format employee names (show inline time ONLY if someone has an individual custom time different from headerTime)
  const formattedItems = entries.map((e) => {
    const showInlineTime = (e.isCustomTime || uniqueTimes.length > 1) && e.timeRange && e.timeRange !== headerTime;
    const base = e.tag ? `${e.name} [${e.tag}]` : e.name;
    return showInlineTime ? `${base} (${e.timeRange})` : base;
  });

  const namesJoined = formattedItems.join(' · ');
  const bodyTop = y + 3.8;
  const bodyAvailH = Math.max(3, h - 4.3);

  // Pick the largest comfortable bold font that fits cleanly inside the card height!
  const candidateSizes = h >= 13 ? [8.8, 8.2, 7.6, 7.0, 6.4] : [8.0, 7.5, 7.0, 6.5, 6.0];
  let chosenSize = candidateSizes[candidateSizes.length - 1];
  let chosenLines: string[] = [namesJoined];

  for (const sz of candidateSizes) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(sz);
    const wrapped = doc.splitTextToSize(namesJoined, innerW) as string[];
    const lh = sz * 0.43;
    if (wrapped.length * lh <= bodyAvailH + 0.4) {
      chosenSize = sz;
      chosenLines = wrapped;
      break;
    }
  }

  // Fallback clamp if extremely long list
  const lineH = chosenSize * 0.43;
  const maxLines = Math.max(1, Math.floor((bodyAvailH + 0.4) / lineH));
  if (chosenLines.length > maxLines) {
    chosenLines = chosenLines.slice(0, maxLines);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(chosenSize);
    chosenLines[maxLines - 1] = fitTextToWidth(doc, chosenLines[maxLines - 1], innerW - 1);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(chosenSize);
  doc.setTextColor(PALETTE.ink[0], PALETTE.ink[1], PALETTE.ink[2]);

  const blockTextH = chosenLines.length * lineH;
  const firstLineY = bodyTop + Math.max(0, (bodyAvailH - blockTextH) / 2) + chosenSize * 0.31;
  chosenLines.forEach((line, idx) => {
    doc.text(line, x + padL, firstLineY + idx * lineH);
  });
}

function drawCalendarDayCell(
  doc: jsPDF,
  cell: DayCellData | null,
  x: number,
  y: number,
  w: number,
  h: number,
  defaultMorningTime: string,
  defaultAfternoonTime: string,
  defaultSundayTime: string
) {
  if (!cell) {
    doc.setFillColor(PALETTE.bgMuted[0], PALETTE.bgMuted[1], PALETTE.bgMuted[2]);
    doc.setDrawColor(PALETTE.border[0], PALETTE.border[1], PALETTE.border[2]);
    doc.setLineWidth(0.25);
    doc.rect(x, y, w, h, 'FD');
    return;
  }

  // Cell background
  if (cell.isSunday) {
    doc.setFillColor(PALETTE.sundayCellBg[0], PALETTE.sundayCellBg[1], PALETTE.sundayCellBg[2]);
  } else if (cell.holidayName) {
    doc.setFillColor(PALETTE.holidayBg[0], PALETTE.holidayBg[1], PALETTE.holidayBg[2]);
  } else if (cell.isSaturday) {
    doc.setFillColor(PALETTE.satCellBg[0], PALETTE.satCellBg[1], PALETTE.satCellBg[2]);
  } else {
    doc.setFillColor(255, 255, 255);
  }
  doc.setDrawColor(PALETTE.border[0], PALETTE.border[1], PALETTE.border[2]);
  doc.setLineWidth(0.28);
  doc.rect(x, y, w, h, 'FD');

  const padX = 1.6;
  const innerW = w - padX * 2;

  // ── Top day-number bar ─────────────────────────────────────────
  const topBarH = h >= 30 ? 5.6 : 4.8;
  if (cell.holidayName) {
    doc.setFillColor(PALETTE.holidayTopBg[0], PALETTE.holidayTopBg[1], PALETTE.holidayTopBg[2]);
    doc.rect(x + 0.15, y + 0.15, w - 0.3, topBarH, 'F');
  } else if (cell.isSunday) {
    doc.setFillColor(PALETTE.sundayCardBg[0], PALETTE.sundayCardBg[1], PALETTE.sundayCardBg[2]);
    doc.rect(x + 0.15, y + 0.15, w - 0.3, topBarH, 'F');
  } else if (cell.isSaturday) {
    doc.setFillColor(PALETTE.satTopBg[0], PALETTE.satTopBg[1], PALETTE.satTopBg[2]);
    doc.rect(x + 0.15, y + 0.15, w - 0.3, topBarH, 'F');
  }

  // Large bold day number
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(h >= 30 ? 11 : 9.8);
  if (cell.holidayName) {
    doc.setTextColor(PALETTE.holidayText[0], PALETTE.holidayText[1], PALETTE.holidayText[2]);
  } else if (cell.isSunday) {
    doc.setTextColor(PALETTE.sundayHeader[0], PALETTE.sundayHeader[1], PALETTE.sundayHeader[2]);
  } else if (cell.isSaturday) {
    doc.setTextColor(PALETTE.satHeader[0], PALETTE.satHeader[1], PALETTE.satHeader[2]);
  } else {
    doc.setTextColor(PALETTE.ink[0], PALETTE.ink[1], PALETTE.ink[2]);
  }
  doc.text(String(cell.dayNum).padStart(2, '0'), x + padX, y + topBarH - 1.15);

  // Top-right badge
  if (cell.holidayName) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.3);
    doc.setTextColor(PALETTE.holidayText[0], PALETTE.holidayText[1], PALETTE.holidayText[2]);
    doc.text(fitTextToWidth(doc, cell.holidayName, innerW - 9), x + w - padX, y + topBarH - 1.5, { align: 'right' });
  } else if (cell.isSunday) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(PALETTE.sundayText[0], PALETTE.sundayText[1], PALETTE.sundayText[2]);
    doc.text(defaultSundayTime || 'DOMINGO', x + w - padX, y + topBarH - 1.5, { align: 'right' });
  }

  // ── Pre-calculate Off / Folga footer strip ─────────────────────
  let offLines: string[] = [];
  let offStripH = 0;
  if (cell.off.length > 0) {
    const offNames = cell.off
      .map((o) => (o.isDefaultFolga ? o.name : `${o.name} (${o.reason})`))
      .join(', ');
    const offLabel = `Folga: ${offNames}`;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.3);
    const wrapped = doc.splitTextToSize(offLabel, innerW - 0.5) as string[];
    offLines = wrapped.slice(0, 2);
    if (wrapped.length > 2 && offLines[1]) {
      offLines[1] = fitTextToWidth(doc, offLines[1], innerW - 1.5);
    }
    offStripH = offLines.length * 2.6 + 1.4;
  }

  // ── Shift Cards Body ───────────────────────────────────────────
  const bodyTop = y + topBarH + 1.0;
  const bodyBottom = y + h - offStripH - 0.9;
  const availH = Math.max(6, bodyBottom - bodyTop);

  if (cell.isSunday) {
    if (cell.sunday.length === 0) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7.5);
      doc.setTextColor(PALETTE.slateSubtle[0], PALETTE.slateSubtle[1], PALETTE.slateSubtle[2]);
      doc.text('Sem escala', x + w / 2, bodyTop + availH / 2 + 1, { align: 'center' });
    } else {
      const cardH = Math.min(availH, Math.max(11, availH * 0.88));
      const cardY = bodyTop + (availH - cardH) / 2;
      drawShiftBlock(
        doc,
        x + padX,
        cardY,
        innerW,
        cardH,
        'DOMINGO',
        defaultSundayTime,
        cell.sunday,
        PALETTE.sundayBar,
        PALETTE.sundayCardBg,
        PALETTE.sundayBorder,
        PALETTE.sundayText
      );
    }
  } else {
    const hasM = cell.morning.length > 0;
    const hasT = cell.afternoon.length > 0;

    if (!hasM && !hasT) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7.5);
      doc.setTextColor(PALETTE.slateSubtle[0], PALETTE.slateSubtle[1], PALETTE.slateSubtle[2]);
      doc.text('Sem escala', x + w / 2, bodyTop + availH / 2 + 1, { align: 'center' });
    } else if (hasM && hasT) {
      const gap = 1.1;
      const totalCardH = availH - gap;
      // Give slightly more vertical room to whichever shift has more names
      const weightM = cell.morning.length >= 4 ? 1.15 : 1;
      const weightT = cell.afternoon.length >= 4 ? 1.15 : 1;
      const mH = (totalCardH * weightM) / (weightM + weightT);
      const tH = totalCardH - mH;

      drawShiftBlock(
        doc,
        x + padX,
        bodyTop,
        innerW,
        mH,
        'MANHÃ',
        defaultMorningTime,
        cell.morning,
        PALETTE.morningBar,
        PALETTE.morningBg,
        PALETTE.morningBorder,
        PALETTE.morningText
      );
      drawShiftBlock(
        doc,
        x + padX,
        bodyTop + mH + gap,
        innerW,
        tH,
        'TARDE',
        defaultAfternoonTime,
        cell.afternoon,
        PALETTE.afternoonBar,
        PALETTE.afternoonBg,
        PALETTE.afternoonBorder,
        PALETTE.afternoonText
      );
    } else if (hasM) {
      drawShiftBlock(
        doc,
        x + padX,
        bodyTop,
        innerW,
        Math.min(availH, availH * 0.65),
        'MANHÃ',
        defaultMorningTime,
        cell.morning,
        PALETTE.morningBar,
        PALETTE.morningBg,
        PALETTE.morningBorder,
        PALETTE.morningText
      );
    } else {
      drawShiftBlock(
        doc,
        x + padX,
        bodyTop,
        innerW,
        Math.min(availH, availH * 0.65),
        'TARDE',
        defaultAfternoonTime,
        cell.afternoon,
        PALETTE.afternoonBar,
        PALETTE.afternoonBg,
        PALETTE.afternoonBorder,
        PALETTE.afternoonText
      );
    }
  }

  // ── Off / Folga Footer Strip ───────────────────────────────────
  if (offLines.length > 0) {
    const stripY = y + h - offStripH;
    if (cell.isSunday) {
      doc.setFillColor(224, 249, 244);
    } else {
      doc.setFillColor(241, 245, 249);
    }
    doc.rect(x + 0.15, stripY, w - 0.3, offStripH - 0.15, 'F');
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.14);
    doc.line(x + 0.2, stripY, x + w - 0.2, stripY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.3);
    doc.setTextColor(PALETTE.slateMuted[0], PALETTE.slateMuted[1], PALETTE.slateMuted[2]);
    offLines.forEach((line, idx) => {
      doc.text(line, x + padX, stripY + 2.6 + idx * 2.55);
    });
  }
}

export interface MonthlyPdfOptions {
  includeSummaryPage?: boolean;
}

/**
 * Generates a high-legibility 1-page A4 Landscape Wall Calendar PDF
 * (Page 1 = Full-Month Wall Calendar Poster with color-coded Manhã / Tarde / Domingo shift cards,
 * optional Page 2 = Monthly Team Workload Summary).
 */
export function buildMonthlySchedulePDF(
  data: AppData,
  employees: Employee[],
  anchorDate: Date,
  options: MonthlyPdfOptions = {}
): { doc: jsPDF; filename: string; dayCount: number; scheduledEntries: number } {
  const includeSummaryPage = options.includeSummaryPage !== false;
  const activeEmployees = employees.filter((e) => e.active);
  const monthDates = getMonthDates(anchorDate);
  const shiftMap = new Map(data.shiftTypes.map((s) => [s.id, s]));
  const holidaySet = new Set(data.holidays.map((h) => h.date));
  const resolved = resolveStandardShiftIds(data.shiftTypes, data.settings);
  const dayCells = classifyMonthDays(data, activeEmployees, monthDates, shiftMap, resolved);
  const weeks = buildCalendarWeeks(dayCells, data.settings.weekStartsOn);

  const totalScheduledEntries = dayCells.reduce(
    (sum, d) => sum + d.morning.length + d.afternoon.length + d.sunday.length,
    0
  );

  const morningShift = shiftMap.get(resolved.morningShiftId);
  const afternoonShift = shiftMap.get(resolved.afternoonShiftId);
  const sundayShift = shiftMap.get(resolved.sundayShiftId);

  const defaultMorningTime =
    morningShift?.startTime && morningShift?.endTime
      ? `${morningShift.startTime}-${morningShift.endTime}`
      : '';
  const defaultAfternoonTime =
    afternoonShift?.startTime && afternoonShift?.endTime
      ? `${afternoonShift.startTime}-${afternoonShift.endTime}`
      : '';
  const defaultSundayTime =
    sundayShift?.startTime && sundayShift?.endTime
      ? `${sundayShift.startTime}-${sundayShift.endTime}`
      : sanitizePdfText(data.settings.businessHoursSunday || '06:00-12:00').replace(/\s+/g, '');

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageW = doc.internal.pageSize.getWidth(); // 297mm
  const pageH = doc.internal.pageSize.getHeight(); // 210mm
  const marginX = 6.5;
  const marginTop = 6.5;
  const contentW = pageW - marginX * 2; // 284mm

  const companyName = sanitizePdfText(data.settings.companyName || 'Escala de Trabalho');
  const monthLabel = sanitizePdfText(formatMonthName(anchorDate));
  const weekdayHours = sanitizePdfText(data.settings.businessHoursWeekday || '06:00 - 19:30');
  const sundayHours = sanitizePdfText(data.settings.businessHoursSunday || '06:00 - 12:00');
  const issuedDate = formatIssuedDate(new Date());

  // =========================================================================
  // PAGE 1: HIGH-LEGIBILITY FULL-MONTH WALL CALENDAR (A4 Landscape)
  // =========================================================================

  // Brand accent stripe + big clear Month Title
  doc.setFillColor(PALETTE.morningBar[0], PALETTE.morningBar[1], PALETTE.morningBar[2]);
  doc.roundedRect(marginX, marginTop, 2.8, 12.6, 1, 1, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(PALETTE.ink[0], PALETTE.ink[1], PALETTE.ink[2]);
  doc.text(monthLabel.toUpperCase(), marginX + 5.6, marginTop + 6.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(PALETTE.slateMuted[0], PALETTE.slateMuted[1], PALETTE.slateMuted[2]);
  doc.text(
    `${companyName}   |   Seg-Sáb: ${weekdayHours}   |   Dom: ${sundayHours}   |   ${activeEmployees.length} funcionário${activeEmployees.length === 1 ? '' : 's'}`,
    marginX + 5.6,
    marginTop + 11.4
  );

  // Prominent Color-Coded Legend Cards (Manhã, Tarde, Domingo) with exact fixed hours!
  const legendDefs = [
    {
      title: 'MANHÃ',
      subtitle: morningShift
        ? `${morningShift.startTime} às ${morningShift.endTime}${morningShift.breakMinutes > 0 ? ` (${morningShift.breakMinutes}m int.)` : ''}`
        : 'Turno Manhã',
      bar: PALETTE.morningBar,
      bg: PALETTE.morningBg,
      border: PALETTE.morningBorder,
      text: PALETTE.morningText,
    },
    {
      title: 'TARDE',
      subtitle: afternoonShift
        ? `${afternoonShift.startTime} às ${afternoonShift.endTime}${afternoonShift.breakMinutes > 0 ? ` (${afternoonShift.breakMinutes}m int.)` : ''}`
        : 'Turno Tarde',
      bar: PALETTE.afternoonBar,
      bg: PALETTE.afternoonBg,
      border: PALETTE.afternoonBorder,
      text: PALETTE.afternoonText,
    },
    {
      title: 'DOMINGO',
      subtitle: sundayShift
        ? `${sundayShift.startTime} às ${sundayShift.endTime}`
        : sundayHours,
      bar: PALETTE.sundayBar,
      bg: PALETTE.sundayCardBg,
      border: PALETTE.sundayBorder,
      text: PALETTE.sundayText,
    },
  ];

  // Measure cards to right-align cleanly
  const cardWidths = legendDefs.map((ld) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);
    const tw = doc.getTextWidth(ld.title);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.1);
    const sw = doc.getTextWidth(ld.subtitle);
    return Math.max(tw, sw) + 8.5;
  });
  const gapLegend = 2.4;
  const totalLegendW = cardWidths.reduce((a, b) => a + b, 0) + gapLegend * (legendDefs.length - 1);
  let lx = pageW - marginX - totalLegendW;

  legendDefs.forEach((ld) => {
    const w = drawHeaderLegendCard(
      doc,
      lx,
      marginTop + 1.0,
      ld.title,
      ld.subtitle,
      ld.bar,
      ld.bg,
      ld.border,
      ld.text
    );
    lx += w + gapLegend;
  });

  // ── Weekday Header Row ─────────────────────────────────────────
  const gridTop = marginTop + 15.4;
  const weekdayHeaderH = 7.2;
  const footerSpace = 5.6;
  const gridBodyTop = gridTop + weekdayHeaderH;
  const gridBodyH = pageH - gridBodyTop - footerSpace;
  const colW = contentW / 7;
  const rowCount = Math.max(4, weeks.length);
  const rowH = gridBodyH / rowCount;

  const weekdayLabels = data.settings.weekStartsOn === 0 ? WEEKDAY_HEADERS_SUN : WEEKDAY_HEADERS_MON;

  for (let col = 0; col < 7; col++) {
    const cx = marginX + col * colW;
    const isSunCol =
      (data.settings.weekStartsOn === 0 && col === 0) || (data.settings.weekStartsOn === 1 && col === 6);
    const isSatCol =
      (data.settings.weekStartsOn === 0 && col === 6) || (data.settings.weekStartsOn === 1 && col === 5);

    const fill = isSunCol ? PALETTE.sundayHeader : isSatCol ? PALETTE.satHeader : PALETTE.slateDark;
    doc.setFillColor(fill[0], fill[1], fill[2]);
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(0.3);
    doc.rect(cx, gridTop, colW, weekdayHeaderH, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(255, 255, 255);
    doc.text(weekdayLabels[col], cx + colW / 2, gridTop + 4.9, { align: 'center' });
  }

  // ── Calendar Day Cells ─────────────────────────────────────────
  weeks.forEach((week, rowIdx) => {
    const ry = gridBodyTop + rowIdx * rowH;
    week.forEach((cell, colIdx) => {
      const cx = marginX + colIdx * colW;
      drawCalendarDayCell(
        doc,
        cell,
        cx,
        ry,
        colW,
        rowH,
        defaultMorningTime,
        defaultAfternoonTime,
        defaultSundayTime
      );
    });
  });

  // Crisp outer frame
  doc.setDrawColor(PALETTE.borderStrong[0], PALETTE.borderStrong[1], PALETTE.borderStrong[2]);
  doc.setLineWidth(0.45);
  doc.rect(marginX, gridTop, contentW, weekdayHeaderH + gridBodyH, 'S');

  // Page 1 footer
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.1);
  doc.setTextColor(PALETTE.slateSubtle[0], PALETTE.slateSubtle[1], PALETTE.slateSubtle[2]);
  doc.text(
    includeSummaryPage
      ? `${companyName}  |  Calendário Mensal - ${monthLabel}  |  Emitido em ${issuedDate}  (Imprima a Página 1 para parede)`
      : `${companyName}  |  Calendário Mensal - ${monthLabel}  |  Emitido em ${issuedDate}`,
    marginX,
    pageH - 2.2
  );
  doc.text(includeSummaryPage ? 'Página 1 de 2' : 'Página 1 de 1', pageW - marginX, pageH - 2.2, {
    align: 'right',
  });

  if (!includeSummaryPage) {
    return {
      doc,
      filename: buildFilename(data.settings.companyName, anchorDate),
      dayCount: dayCells.length,
      scheduledEntries: totalScheduledEntries,
    };
  }

  // =========================================================================
  // PAGE 2: MONTHLY TEAM WORKLOAD SUMMARY (A4 Landscape)
  // =========================================================================
  doc.addPage('a4', 'landscape');

  doc.setFillColor(PALETTE.morningBar[0], PALETTE.morningBar[1], PALETTE.morningBar[2]);
  doc.roundedRect(marginX, marginTop + 2, 2.6, 10.8, 0.9, 0.9, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(PALETTE.ink[0], PALETTE.ink[1], PALETTE.ink[2]);
  doc.text(`RESUMO DA EQUIPE - ${monthLabel.toUpperCase()}`, marginX + 5.6, marginTop + 7.4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(PALETTE.slateMuted[0], PALETTE.slateMuted[1], PALETTE.slateMuted[2]);
  doc.text(
    `${companyName}   |   Conferência de dias trabalhados, folgas, domingos e carga horária mensal`,
    marginX + 5.6,
    marginTop + 12.2
  );

  const summaryRows = activeEmployees.map((emp) => {
    const stats = computeEmployeeStats(
      emp,
      monthDates,
      data.assignments,
      shiftMap,
      holidaySet,
      data.settings,
      data.employees
    );
    const prefShift = shiftMap.get(emp.preferredShiftId);
    const prefText = prefShift
      ? `${sanitizePdfText(prefShift.name)} (${prefShift.startTime}-${prefShift.endTime})`
      : '-';

    const roleText = emp.role ? formatDisplayName(emp.role) : '-';
    const balanceText =
      stats.balanceMinutes === 0 ? '0h (Completa)' : formatMinutes(stats.balanceMinutes, true);

    return [
      formatDisplayName(emp.name),
      roleText,
      prefText,
      `${stats.workedDays} dias`,
      `${stats.offDays} dias`,
      `${stats.sundaysWorked} trab. / ${stats.sundaysOff} folga${stats.sundaysOff === 1 ? '' : 's'}`,
      `${formatMinutes(stats.workedMinutes)} / ${formatMinutes(stats.targetMinutes)}`,
      balanceText,
    ];
  });

  invokeAutoTable(doc, {
    startY: marginTop + 17,
    margin: { left: marginX, right: marginX, bottom: 14 },
    head: [
      [
        'Funcionário',
        'Função / Cargo',
        'Turno Padrão',
        'Dias Trab.',
        'Folgas',
        'Domingos',
        'Carga Horária',
        'Saldo',
      ],
    ],
    body: summaryRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 9.2,
      cellPadding: { top: 3.1, right: 3.2, bottom: 3.1, left: 3.2 },
      lineColor: PALETTE.border,
      lineWidth: 0.25,
      textColor: PALETTE.ink,
      valign: 'middle',
    },
    headStyles: {
      fillColor: PALETTE.slateDark,
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 9.2,
    },
    alternateRowStyles: {
      fillColor: PALETTE.bgMuted,
    },
    columnStyles: {
      0: { cellWidth: 48, fontStyle: 'bold' },
      1: { cellWidth: 34, textColor: PALETTE.slateMuted },
      2: { cellWidth: 50, textColor: PALETTE.slateMuted },
      3: { cellWidth: 25, halign: 'center' },
      4: { cellWidth: 25, halign: 'center' },
      5: { cellWidth: 40, halign: 'center' },
      6: { cellWidth: 34, halign: 'right', fontStyle: 'bold' },
      7: { cellWidth: 28, halign: 'right', fontStyle: 'bold' },
    },
    didParseCell: (hookData) => {
      if (hookData.section === 'body' && hookData.column.index === 7) {
        const text = String(hookData.cell.raw ?? '');
        if (text.startsWith('0h')) {
          hookData.cell.styles.textColor = [60, 122, 95];
        } else if (text.startsWith('-')) {
          hookData.cell.styles.textColor = [163, 90, 28];
        } else {
          hookData.cell.styles.textColor = [179, 32, 46];
        }
      }
    },
  });

  // Fixed Shift Reference Strip on Page 2
  const lastTable = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable;
  const refY = (lastTable?.finalY ?? 80) + 8;
  const workShifts = data.shiftTypes.filter((s) => s.countsAsWork && s.startTime && s.endTime);
  if (workShifts.length > 0 && refY + 18 < pageH - 12) {
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.roundedRect(marginX, refY, contentW, 13.5, 1.8, 1.8, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(PALETTE.slateDark[0], PALETTE.slateDark[1], PALETTE.slateDark[2]);
    doc.text('HORÁRIOS FIXOS DOS TURNOS:', marginX + 3.5, refY + 5.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.3);
    doc.setTextColor(PALETTE.slateMuted[0], PALETTE.slateMuted[1], PALETTE.slateMuted[2]);
    const shiftStr = workShifts
      .map(
        (s) =>
          `${sanitizePdfText(s.name)} (${sanitizePdfText(s.code)}): ${s.startTime} às ${s.endTime}` +
          (s.breakMinutes > 0 ? ` (${s.breakMinutes}min intervalo)` : '')
      )
      .join('   |   ');
    doc.text(fitTextToWidth(doc, shiftStr, contentW - 7), marginX + 3.5, refY + 10.4);
  }

  // Page 2 footer
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.22);
  doc.line(marginX, pageH - 8, pageW - marginX, pageH - 8);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(PALETTE.slateSubtle[0], PALETTE.slateSubtle[1], PALETTE.slateSubtle[2]);
  doc.text(`${companyName}  |  Resumo Mensal - ${monthLabel}  |  Emitido em ${issuedDate}`, marginX, pageH - 3.8);
  doc.text('Página 2 de 2', pageW - marginX, pageH - 3.8, { align: 'right' });

  return {
    doc,
    filename: buildFilename(data.settings.companyName, anchorDate),
    dayCount: dayCells.length,
    scheduledEntries: totalScheduledEntries,
  };
}

/**
 * Generates and downloads the high-legibility wall-calendar monthly schedule PDF immediately.
 */
export function exportMonthlySchedulePDF(
  data: AppData,
  employees: Employee[],
  anchorDate: Date,
  options: MonthlyPdfOptions = {}
): { filename: string; dayCount: number; scheduledEntries: number } {
  const { doc, filename, dayCount, scheduledEntries } = buildMonthlySchedulePDF(
    data,
    employees,
    anchorDate,
    options
  );
  // Explicit Blob + <a download> trigger with fallback to doc.save for maximum browser reliability
  try {
    const blob = doc.output('blob');
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  } catch {
    doc.save(filename);
  }
  return { filename, dayCount, scheduledEntries };
}
