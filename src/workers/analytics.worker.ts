/// <reference lib="webworker" />

import type { TrendRangeOption } from '../engine/chartWindow';
import {
  computeDashboardBundle,
  computeDetectiveBundle,
  computeDoctorReportBundle,
  computeIngredientScanBatch,
  computeOfflineParsedEntry,
  type IngredientScanInput,
} from '../engine/reportEngine';
import type { RefluxLogEntry } from '../types/reflux';

export type AnalyticsWorkerRequest =
  | {
      id: number;
      type: 'COMPUTE_DETECTIVE';
      logs: RefluxLogEntry[];
      trendRange: TrendRangeOption;
    }
  | {
      id: number;
      type: 'COMPUTE_DOCTOR_REPORT';
      logs: RefluxLogEntry[];
    }
  | {
      id: number;
      type: 'COMPUTE_DASHBOARD';
      logs: RefluxLogEntry[];
      todayStr: string;
      currentHour: number;
    }
  | {
      id: number;
      type: 'PARSE_OFFLINE_LOG';
      rawText: string;
    }
  | {
      id: number;
      type: 'SCAN_INGREDIENTS_BATCH';
      items: IngredientScanInput[];
    }
  | {
      id: number;
      type: 'DOWNSCALE_IMAGE';
      file: Blob;
      maxEdgePx: number;
    };

export type AnalyticsWorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };

async function downscaleInWorker(blob: Blob, maxEdgePx: number): Promise<Blob> {
  if (
    typeof createImageBitmap !== 'function' ||
    typeof OffscreenCanvas === 'undefined'
  ) {
    return blob;
  }
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, maxEdgePx / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && blob.size < 1_500_000) return blob;

    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(bitmap.width * scale)),
      Math.max(1, Math.round(bitmap.height * scale))
    );
    const ctx = canvas.getContext('2d');
    if (!ctx) return blob;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const encoded = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
    canvas.width = 0;
    canvas.height = 0;
    return encoded;
  } catch {
    return blob;
  } finally {
    bitmap?.close();
  }
}

const workerScope = self as DedicatedWorkerGlobalScope;

workerScope.onmessage = async (event: MessageEvent<AnalyticsWorkerRequest>) => {
  const msg = event.data;
  if (!msg || typeof msg.id !== 'number') return;

  try {
    let result: unknown;
    switch (msg.type) {
      case 'COMPUTE_DETECTIVE':
        result = computeDetectiveBundle(msg.logs, msg.trendRange);
        break;
      case 'COMPUTE_DOCTOR_REPORT':
        result = computeDoctorReportBundle(msg.logs);
        break;
      case 'COMPUTE_DASHBOARD':
        result = computeDashboardBundle(msg.logs, msg.todayStr, msg.currentHour);
        break;
      case 'PARSE_OFFLINE_LOG':
        result = computeOfflineParsedEntry(msg.rawText);
        break;
      case 'SCAN_INGREDIENTS_BATCH':
        result = computeIngredientScanBatch(msg.items);
        break;
      case 'DOWNSCALE_IMAGE':
        result = await downscaleInWorker(msg.file, msg.maxEdgePx);
        break;
      default:
        throw new Error('unsupported_worker_task');
    }
    const response: AnalyticsWorkerResponse = { id: msg.id, ok: true, result };
    workerScope.postMessage(response);
  } catch (err) {
    const response: AnalyticsWorkerResponse = {
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : 'worker_compute_failed',
    };
    workerScope.postMessage(response);
  }
};
