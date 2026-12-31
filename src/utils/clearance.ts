import type { LineAnnotation, TriClearanceData } from '../types/measure';

export const DEFAULT_CLEARANCE_TOLERANCE_MM = 10;
export const CLEARANCE_TOLERANCE_PRESETS = [5, 8, 10, 15] as const;
export const TRI_SLOT_LABELS = ['上', '中', '下'] as const;

export interface TriClearanceStats {
  samples: [number | null, number | null, number | null];
  filledCount: number;
  minMm: number | null;
  maxMm: number | null;
  spreadMm: number | null;
  toleranceMm: number;
  isOverTolerance: boolean;
  samplesText: string;
}

export function normalizeTriSamples(
  samples?: [number | null, number | null, number | null]
): [number | null, number | null, number | null] {
  const s = samples ?? [null, null, null];
  return [
    typeof s[0] === 'number' && Number.isFinite(s[0]) && s[0] >= 0 ? Math.round(s[0]) : null,
    typeof s[1] === 'number' && Number.isFinite(s[1]) && s[1] >= 0 ? Math.round(s[1]) : null,
    typeof s[2] === 'number' && Number.isFinite(s[2]) && s[2] >= 0 ? Math.round(s[2]) : null,
  ];
}

export function getTriClearanceStats(
  tri?: TriClearanceData,
  defaultToleranceMm = DEFAULT_CLEARANCE_TOLERANCE_MM
): TriClearanceStats | null {
  if (!tri) return null;
  const samples = normalizeTriSamples(tri.samples);
  const valid = samples.filter((v): v is number => v !== null);
  const filledCount = valid.length;
  const minMm = filledCount > 0 ? Math.min(...valid) : null;
  const maxMm = filledCount > 0 ? Math.max(...valid) : null;
  const spreadMm = filledCount >= 2 && minMm !== null && maxMm !== null ? maxMm - minMm : null;
  const rawTol =
    typeof tri.toleranceMm === 'number' && Number.isFinite(tri.toleranceMm) && tri.toleranceMm > 0
      ? tri.toleranceMm
      : defaultToleranceMm;
  const toleranceMm = Math.max(1, Math.round(rawTol));
  const isOverTolerance = spreadMm !== null && spreadMm >= toleranceMm;
  const samplesText = samples.map((v) => (v === null ? '-' : String(v))).join('/');

  return {
    samples,
    filledCount,
    minMm,
    maxMm,
    spreadMm,
    toleranceMm,
    isOverTolerance,
    samplesText,
  };
}

export function getFirstEmptyTriSlot(tri?: TriClearanceData): 0 | 1 | 2 {
  const samples = normalizeTriSamples(tri?.samples);
  if (samples[0] === null) return 0;
  if (samples[1] === null) return 1;
  if (samples[2] === null) return 2;
  return 0;
}

export function getNextTriSlotAfterFill(
  samples: [number | null, number | null, number | null],
  filledSlot: 0 | 1 | 2
): 0 | 1 | 2 {
  for (let i = filledSlot + 1; i < 3; i++) {
    if (samples[i] === null) return i as 0 | 1 | 2;
  }
  for (let i = 0; i < filledSlot; i++) {
    if (samples[i] === null) return i as 0 | 1 | 2;
  }
  return filledSlot;
}

export function applyTriSampleToLine(
  line: LineAnnotation,
  slot: 0 | 1 | 2,
  mm: number,
  defaultToleranceMm: number,
  source: 'ble' | 'manual' | 'sim'
): LineAnnotation {
  const cur = normalizeTriSamples(line.triClearance?.samples);
  const nextSamples: [number | null, number | null, number | null] = [...cur];
  nextSamples[slot] = Math.max(0, Math.round(mm));
  const valid = nextSamples.filter((v): v is number => v !== null);
  const minMm = valid.length > 0 ? Math.min(...valid) : null;
  const nextTri: TriClearanceData = {
    samples: nextSamples,
    toleranceMm: line.triClearance?.toleranceMm ?? defaultToleranceMm,
  };

  return {
    ...line,
    valueMm: minMm,
    triClearance: nextTri,
    source,
    updatedAt: Date.now(),
  };
}
