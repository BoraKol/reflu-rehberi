import {
  computeDailyTrends,
  computePersonalPatterns,
  computeSleepGapComparison,
} from './correlationEngine';
import type { TrendRangeOption } from './chartWindow';
import {
  computeEngagementSnapshot,
  type EngagementSnapshot,
} from './engagementEngine';
import { detectRedFlags } from './redFlagGuard';
import {
  matchFoodItem,
  parseTextOfflineFallback,
  scanIngredientsForTriggers,
} from './triggerEngine';
import {
  SYMPTOM_CATALOG,
  type DailyTrendPoint,
  type IngredientTriggerMatch,
  type LoggedFoodItem,
  type LoggedSymptom,
  type PersonalPattern,
  type RedFlagDetectionResult,
  type RefluxLogEntry,
  type SleepGapComparison,
  type SymptomCode,
} from '../types/reflux';

export interface DetectiveAnalyticsBundle {
  observedPatterns: PersonalPattern[];
  pendingPatterns: PersonalPattern[];
  dailyTrends: DailyTrendPoint[];
  sleepGap: SleepGapComparison;
}

export interface SymptomBreakdownRow {
  code: SymptomCode;
  meta: (typeof SYMPTOM_CATALOG)[SymptomCode];
  count: number;
  avgSeverity: string;
}

export interface DoctorReportBundle {
  observedPatterns: PersonalPattern[];
  sleepGap: SleepGapComparison;
  symptomBreakdown: SymptomBreakdownRow[];
  redFlagLogs: RefluxLogEntry[];
  dateRangeLabel: string;
}

export interface DashboardAnalyticsBundle {
  engagement: EngagementSnapshot;
  sleepGap: SleepGapComparison;
  todayLogsCount: number;
}

export interface OfflineParsedEntryBundle {
  foods: LoggedFoodItem[];
  timeHHMM: string | null;
  symptoms: LoggedSymptom[];
  notesSummary: string;
  redFlag: RedFlagDetectionResult;
}

export interface IngredientScanInput {
  ingredientsText: string | null;
  fat100g: number | null;
}

export interface IngredientScanOutput {
  triggers: IngredientTriggerMatch[];
  highFatFlag: boolean;
}

/**
 * Pure domain bundle for DetectiveView (executes inside dedicated Web Worker).
 */
export function computeDetectiveBundle(
  logs: RefluxLogEntry[],
  trendRange: TrendRangeOption
): DetectiveAnalyticsBundle {
  const all = computePersonalPatterns(logs);
  const observedPatterns: PersonalPattern[] = [];
  const pendingPatterns: PersonalPattern[] = [];
  for (let i = 0; i < all.length; i++) {
    if (all[i].meetsMinSample) observedPatterns.push(all[i]);
    else pendingPatterns.push(all[i]);
  }
  const dailyTrends = computeDailyTrends(logs, trendRange);
  const sleepGap = computeSleepGapComparison(logs);
  return { observedPatterns, pendingPatterns, dailyTrends, sleepGap };
}

/**
 * Pure domain bundle for DoctorReportView (single-pass O(N) aggregation; executes in Web Worker).
 */
export function computeDoctorReportBundle(logs: RefluxLogEntry[]): DoctorReportBundle {
  const observedPatterns = computePersonalPatterns(logs).filter(
    (p) => p.meetsMinSample && p.symptomOccurrences > 0
  );
  const sleepGap = computeSleepGapComparison(logs);

  if (logs.length === 0) {
    return {
      observedPatterns,
      sleepGap,
      symptomBreakdown: [],
      redFlagLogs: [],
      dateRangeLabel: 'Kayıt aralığı yok',
    };
  }

  const symMap = new Map<SymptomCode, { count: number; totalSeverity: number }>();
  const redFlagLogs: RefluxLogEntry[] = [];
  let minDate = logs[0].dateStr;
  let maxDate = logs[0].dateStr;

  for (let i = 0; i < logs.length; i++) {
    const log = logs[i];
    if (log.dateStr < minDate) minDate = log.dateStr;
    if (log.dateStr > maxDate) maxDate = log.dateStr;
    if (log.redFlag?.hasRedFlag) redFlagLogs.push(log);

    for (let j = 0; j < log.symptoms.length; j++) {
      const s = log.symptoms[j];
      const cur = symMap.get(s.code);
      if (cur) {
        cur.count += 1;
        cur.totalSeverity += s.severity;
      } else {
        symMap.set(s.code, { count: 1, totalSeverity: s.severity });
      }
    }
  }

  const symptomBreakdown: SymptomBreakdownRow[] = Array.from(symMap.entries())
    .map(([code, data]) => ({
      code,
      meta: SYMPTOM_CATALOG[code],
      count: data.count,
      avgSeverity: (data.totalSeverity / data.count).toFixed(1),
    }))
    .sort((a, b) => b.count - a.count);

  return {
    observedPatterns,
    sleepGap,
    symptomBreakdown,
    redFlagLogs,
    dateRangeLabel: `${minDate} — ${maxDate}`,
  };
}

/**
 * Pure domain bundle for DashboardView (computes engagement, streak, 7d rhythm,
 * and sleep-gap stats off the UI thread).
 */
export function computeDashboardBundle(
  logs: RefluxLogEntry[],
  todayStr: string,
  currentHour: number
): DashboardAnalyticsBundle {
  let todayLogsCount = 0;
  for (let i = 0; i < logs.length; i++) {
    if (logs[i].dateStr === todayStr) todayLogsCount += 1;
  }
  const engagement = computeEngagementSnapshot(logs, todayStr, currentHour);
  const sleepGap = computeSleepGapComparison(logs);
  return { engagement, sleepGap, todayLogsCount };
}

/**
 * Deterministic Red Flag + Turkish offline NLP + FOOD_DATABASE matching (executes in Web Worker).
 */
export function computeOfflineParsedEntry(rawText: string): OfflineParsedEntryBundle {
  const redFlag = detectRedFlags(rawText);
  const offline = parseTextOfflineFallback(rawText);
  return {
    foods: offline.foods.map(matchFoodItem),
    timeHHMM: offline.timeHHMM,
    symptoms: offline.symptoms,
    notesSummary: offline.notesSummary,
    redFlag,
  };
}

/**
 * Batch ingredient scanner for Open Food Facts results (executes in Web Worker).
 */
export function computeIngredientScanBatch(
  items: readonly IngredientScanInput[]
): IngredientScanOutput[] {
  const results: IngredientScanOutput[] = new Array(items.length);
  for (let i = 0; i < items.length; i++) {
    results[i] = scanIngredientsForTriggers(items[i].ingredientsText, items[i].fat100g);
  }
  return results;
}
