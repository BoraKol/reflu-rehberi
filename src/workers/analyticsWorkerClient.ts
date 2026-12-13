import type { TrendRangeOption } from '../engine/chartWindow';
import {
  computeDashboardBundle,
  computeDetectiveBundle,
  computeDoctorReportBundle,
  computeIngredientScanBatch,
  computeOfflineParsedEntry,
  type DashboardAnalyticsBundle,
  type DetectiveAnalyticsBundle,
  type DoctorReportBundle,
  type IngredientScanInput,
  type IngredientScanOutput,
  type OfflineParsedEntryBundle,
} from '../engine/reportEngine';
import type { RefluxLogEntry } from '../types/reflux';
import type {
  AnalyticsWorkerRequest,
  AnalyticsWorkerResponse,
} from './analytics.worker';

interface PendingTask {
  resolve: (value: unknown) => void;
  reject: (reason: Error) => void;
  channel?: string;
}

const IDLE_TERMINATE_MS = 120_000;

let workerInstance: Worker | null = null;
let workerDisabled = false;
let nextRequestId = 1;
let idleTimer: ReturnType<typeof setTimeout> | null = null;

const pendingTasks = new Map<number, PendingTask>();
const activeChannelTaskId = new Map<string, number>();

export class WorkerSupersededError extends Error {
  constructor() {
    super('worker_request_superseded');
    this.name = 'WorkerSupersededError';
  }
}

function clearIdleTimer(): void {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function scheduleIdleTermination(): void {
  clearIdleTimer();
  if (pendingTasks.size > 0 || !workerInstance) return;
  idleTimer = setTimeout(() => {
    if (pendingTasks.size === 0) {
      terminateAnalyticsWorker();
    }
  }, IDLE_TERMINATE_MS);
}

/**
 * Releases the dedicated worker thread and frees 100% of its heap memory.
 * Called automatically after idle timeout and explicitly on user sign-out.
 */
export function terminateAnalyticsWorker(): void {
  clearIdleTimer();
  if (workerInstance) {
    workerInstance.terminate();
    workerInstance = null;
  }
  if (pendingTasks.size > 0) {
    const err = new WorkerSupersededError();
    for (const task of pendingTasks.values()) {
      task.reject(err);
    }
    pendingTasks.clear();
  }
  activeChannelTaskId.clear();
}

export function isDedicatedWorkerAvailable(): boolean {
  return !workerDisabled && typeof Worker !== 'undefined';
}

function getOrSpawnWorker(): Worker | null {
  if (!isDedicatedWorkerAvailable()) return null;
  if (workerInstance) {
    clearIdleTimer();
    return workerInstance;
  }

  try {
    const worker = new Worker(new URL('./analytics.worker.ts', import.meta.url), {
      type: 'module',
      name: 'reflurehber-analytics',
    });

    worker.onmessage = (event: MessageEvent<AnalyticsWorkerResponse>) => {
      const msg = event.data;
      if (!msg || typeof msg.id !== 'number') return;
      const task = pendingTasks.get(msg.id);
      if (!task) return;
      pendingTasks.delete(msg.id);
      if (task.channel && activeChannelTaskId.get(task.channel) === msg.id) {
        activeChannelTaskId.delete(task.channel);
      }

      if (msg.ok) {
        task.resolve(msg.result);
      } else {
        task.reject(new Error(msg.error || 'worker_failed'));
      }
      scheduleIdleTermination();
    };

    worker.onerror = () => {
      // Permanently fall back to synchronous execution if worker script fails to boot
      workerDisabled = true;
      terminateAnalyticsWorker();
    };

    workerInstance = worker;
    return worker;
  } catch {
    workerDisabled = true;
    return null;
  }
}

function dispatchToWorker<T>(
  buildRequest: (id: number) => AnalyticsWorkerRequest,
  fallback: () => T | Promise<T>,
  channel?: string
): Promise<T> {
  const worker = getOrSpawnWorker();
  if (!worker) {
    return Promise.resolve().then(fallback);
  }

  // Latest-request-wins per channel: drop superseded calculations immediately
  if (channel) {
    const prevId = activeChannelTaskId.get(channel);
    if (prevId !== undefined) {
      const prevTask = pendingTasks.get(prevId);
      if (prevTask) {
        pendingTasks.delete(prevId);
        prevTask.reject(new WorkerSupersededError());
      }
    }
  }

  const id = nextRequestId++;
  if (channel) {
    activeChannelTaskId.set(channel, id);
  }

  return new Promise<T>((resolve, reject) => {
    pendingTasks.set(id, {
      resolve: (val) => resolve(val as T),
      reject,
      channel,
    });
    try {
      worker.postMessage(buildRequest(id));
    } catch {
      pendingTasks.delete(id);
      if (channel && activeChannelTaskId.get(channel) === id) {
        activeChannelTaskId.delete(channel);
      }
      Promise.resolve().then(fallback).then(resolve, reject);
    }
  });
}

export function computeDetectiveInWorker(
  logs: RefluxLogEntry[],
  trendRange: TrendRangeOption
): Promise<DetectiveAnalyticsBundle> {
  return dispatchToWorker(
    (id) => ({ id, type: 'COMPUTE_DETECTIVE', logs, trendRange }),
    () => computeDetectiveBundle(logs, trendRange),
    'detective-analytics'
  );
}

export function computeDoctorReportInWorker(
  logs: RefluxLogEntry[]
): Promise<DoctorReportBundle> {
  return dispatchToWorker(
    (id) => ({ id, type: 'COMPUTE_DOCTOR_REPORT', logs }),
    () => computeDoctorReportBundle(logs),
    'doctor-report'
  );
}

export function computeDashboardInWorker(
  logs: RefluxLogEntry[],
  todayStr: string,
  currentHour: number
): Promise<DashboardAnalyticsBundle> {
  return dispatchToWorker(
    (id) => ({ id, type: 'COMPUTE_DASHBOARD', logs, todayStr, currentHour }),
    () => computeDashboardBundle(logs, todayStr, currentHour),
    'dashboard-analytics'
  );
}

export function parseOfflineLogInWorker(
  rawText: string
): Promise<OfflineParsedEntryBundle> {
  return dispatchToWorker(
    (id) => ({ id, type: 'PARSE_OFFLINE_LOG', rawText }),
    () => computeOfflineParsedEntry(rawText),
    'offline-parse'
  );
}

export function scanIngredientsBatchInWorker(
  items: IngredientScanInput[]
): Promise<IngredientScanOutput[]> {
  return dispatchToWorker(
    (id) => ({ id, type: 'SCAN_INGREDIENTS_BATCH', items }),
    () => computeIngredientScanBatch(items),
    'ingredient-scan'
  );
}

export function downscaleImageInWorker(
  file: Blob,
  maxEdgePx: number
): Promise<Blob> {
  return dispatchToWorker(
    (id) => ({ id, type: 'DOWNSCALE_IMAGE', file, maxEdgePx }),
    () => file
  );
}
