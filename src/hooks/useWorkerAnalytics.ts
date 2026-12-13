import { startTransition, useEffect, useState } from 'react';
import type { TrendRangeOption } from '../engine/chartWindow';
import {
  computeDashboardBundle,
  computeDetectiveBundle,
  computeDoctorReportBundle,
  type DashboardAnalyticsBundle,
  type DetectiveAnalyticsBundle,
  type DoctorReportBundle,
} from '../engine/reportEngine';
import type { RefluxLogEntry } from '../types/reflux';
import {
  computeDashboardInWorker,
  computeDetectiveInWorker,
  computeDoctorReportInWorker,
  isDedicatedWorkerAvailable,
  WorkerSupersededError,
} from '../workers/analyticsWorkerClient';

const EMPTY_SLEEP_GAP = {
  shortGapCount: 0,
  shortGapAvgSeverity: null,
  shortGapSymptomRate: null,
  safeGapCount: 0,
  safeGapAvgSeverity: null,
  safeGapSymptomRate: null,
  avgMealToSleepMinutes: null,
};

const EMPTY_DETECTIVE: DetectiveAnalyticsBundle = {
  observedPatterns: [],
  pendingPatterns: [],
  dailyTrends: [],
  sleepGap: EMPTY_SLEEP_GAP,
};

const EMPTY_DOCTOR_REPORT: DoctorReportBundle = {
  observedPatterns: [],
  sleepGap: EMPTY_SLEEP_GAP,
  symptomBreakdown: [],
  redFlagLogs: [],
  dateRangeLabel: 'Kayıt aralığı yok',
};

/**
 * Offloads DetectiveView's pattern correlation, trend bucketing, and sleep-gap math
 * to the dedicated Web Worker so the main UI thread stays exclusively focused on
 * rendering, scrolling, and user interactions.
 */
export function useDetectiveAnalytics(
  logs: RefluxLogEntry[],
  trendRange: TrendRangeOption
): { data: DetectiveAnalyticsBundle; isComputing: boolean } {
  const [data, setData] = useState<DetectiveAnalyticsBundle>(() =>
    logs.length === 0 || !isDedicatedWorkerAvailable()
      ? computeDetectiveBundle(logs, trendRange)
      : EMPTY_DETECTIVE
  );
  const [isComputing, setIsComputing] = useState(
    () => logs.length > 0 && isDedicatedWorkerAvailable()
  );

  useEffect(() => {
    if (logs.length === 0) {
      setData(EMPTY_DETECTIVE);
      setIsComputing(false);
      return;
    }

    let cancelled = false;
    setIsComputing(true);

    computeDetectiveInWorker(logs, trendRange)
      .then((result) => {
        if (cancelled) return;
        startTransition(() => {
          setData(result);
          setIsComputing(false);
        });
      })
      .catch((err) => {
        if (cancelled || err instanceof WorkerSupersededError) return;
        // Graceful fallback if worker fails unexpectedly
        startTransition(() => {
          setData(computeDetectiveBundle(logs, trendRange));
          setIsComputing(false);
        });
      });

    return () => {
      cancelled = true;
    };
  }, [logs, trendRange]);

  return { data, isComputing };
}

/**
 * Offloads DoctorReportView's pattern, symptom breakdown, red-flag, and sleep-gap
 * synthesis to the dedicated Web Worker.
 */
export function useDoctorReportAnalytics(
  logs: RefluxLogEntry[]
): { data: DoctorReportBundle; isComputing: boolean } {
  const [data, setData] = useState<DoctorReportBundle>(() =>
    logs.length === 0 || !isDedicatedWorkerAvailable()
      ? computeDoctorReportBundle(logs)
      : EMPTY_DOCTOR_REPORT
  );
  const [isComputing, setIsComputing] = useState(
    () => logs.length > 0 && isDedicatedWorkerAvailable()
  );

  useEffect(() => {
    if (logs.length === 0) {
      setData(EMPTY_DOCTOR_REPORT);
      setIsComputing(false);
      return;
    }

    let cancelled = false;
    setIsComputing(true);

    computeDoctorReportInWorker(logs)
      .then((result) => {
        if (cancelled) return;
        startTransition(() => {
          setData(result);
          setIsComputing(false);
        });
      })
      .catch((err) => {
        if (cancelled || err instanceof WorkerSupersededError) return;
        startTransition(() => {
          setData(computeDoctorReportBundle(logs));
          setIsComputing(false);
        });
      });

    return () => {
      cancelled = true;
    };
  }, [logs]);

  return { data, isComputing };
}

/**
 * Offloads DashboardView's engagement snapshot, 7-day rhythm, streak, and sleep-gap
 * analytics to the dedicated Web Worker.
 */
export function useDashboardAnalytics(
  logs: RefluxLogEntry[],
  todayStr: string,
  currentHour: number
): DashboardAnalyticsBundle {
  const [data, setData] = useState<DashboardAnalyticsBundle>(() =>
    computeDashboardBundle(
      logs.length > 0 && isDedicatedWorkerAvailable() ? [] : logs,
      todayStr,
      currentHour
    )
  );

  useEffect(() => {
    if (logs.length === 0) {
      setData(computeDashboardBundle([], todayStr, currentHour));
      return;
    }

    let cancelled = false;
    computeDashboardInWorker(logs, todayStr, currentHour)
      .then((result) => {
        if (cancelled) return;
        startTransition(() => {
          setData(result);
        });
      })
      .catch((err) => {
        if (cancelled || err instanceof WorkerSupersededError) return;
        startTransition(() => {
          setData(computeDashboardBundle(logs, todayStr, currentHour));
        });
      });

    return () => {
      cancelled = true;
    };
  }, [logs, todayStr, currentHour]);

  return data;
}
