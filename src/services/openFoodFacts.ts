import { validatePackagedProductQuery } from '../engine/productQueryGuard';
import { escapeRegex, normalizeTurkishForMatch } from '../lib/turkish';
import type { OpenFoodFactsProduct } from '../types/reflux';
import { scanIngredientsBatchInWorker } from '../workers/analyticsWorkerClient';

interface RawOffProduct {
  code?: string;
  product_name?: string;
  product_name_tr?: string;
  brands?: string;
  ingredients_text_tr?: string;
  ingredients_text?: string;
  image_small_url?: string;
  image_front_small_url?: string;
  nutriments?: {
    fat_100g?: number | string;
  };
}

export interface SearchProductsResult {
  products: OpenFoodFactsProduct[];
  mode: 'barcode' | 'search';
  /** Gentle warning (invalid input, no match, or temporary upstream delay — never throws). */
  warningTitle?: string;
  warningDescription?: string;
  /** True when the input did not match any genuine food/beverage product. */
  notFoundAsFood?: boolean;
  /** True when the upstream service itself was temporarily unreachable. */
  serviceUnavailable?: boolean;
}

const REQUEST_TIMEOUT_MS = 10_000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const MAX_CACHE_ENTRIES = 50;
const OFF_FIELDS =
  'code,product_name,product_name_tr,brands,ingredients_text,ingredients_text_tr,image_front_small_url,image_small_url,nutriments';

interface CacheEntry {
  result: SearchProductsResult;
  expiresAt: number;
}

/** Bounded in-memory LRU/TTL cache so repeated lookups avoid redundant network calls. */
const searchCache = new Map<string, CacheEntry>();

function readCache(key: string): SearchProductsResult | null {
  const entry = searchCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    searchCache.delete(key);
    return null;
  }
  searchCache.delete(key);
  searchCache.set(key, entry);
  return entry.result;
}

function writeCache(key: string, result: SearchProductsResult): void {
  if (result.serviceUnavailable) return;
  if (searchCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = searchCache.keys().next().value;
    if (oldestKey !== undefined) searchCache.delete(oldestKey);
  }
  searchCache.set(key, { result, expiresAt: Date.now() + CACHE_TTL_MS });
}

export function clearOpenFoodFactsCache(): void {
  searchCache.clear();
}

/**
 * SECURITY: only allow HTTPS image URLs from exact OpenFoodFacts domains
 * (prevents javascript:, data:, tracking-pixel, or evil-openfoodfacts.org spoofing).
 */
export function sanitizeOffImageUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'openfoodfacts.org' && !host.endsWith('.openfoodfacts.org')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function extractBaseOffProduct(raw: RawOffProduct) {
  const productName = (raw.product_name_tr || raw.product_name || 'İsimsiz Ürün').trim();
  const brands = (raw.brands || 'Marka bilgisi yok').trim();
  const ingredientsText =
    (raw.ingredients_text_tr && raw.ingredients_text_tr.trim()) ||
    (raw.ingredients_text && raw.ingredients_text.trim()) ||
    null;

  const fatRaw = raw.nutriments?.fat_100g;
  const fat100g =
    fatRaw !== undefined &&
    fatRaw !== null &&
    fatRaw !== '' &&
    Number.isFinite(Number(fatRaw))
      ? Number(fatRaw)
      : null;

  return {
    code: String(raw.code || ''),
    productName,
    brands,
    ingredientsText,
    fat100g,
    imageUrl: sanitizeOffImageUrl(raw.image_front_small_url || raw.image_small_url),
    hasTurkishIngredients: Boolean(raw.ingredients_text_tr && raw.ingredients_text_tr.trim()),
  };
}

/** Offloads ingredient trigger scanning across all products to the dedicated Web Worker. */
async function mapRawOffProductsOffThread(
  rawProducts: RawOffProduct[]
): Promise<OpenFoodFactsProduct[]> {
  if (rawProducts.length === 0) return [];
  const extracted = rawProducts.map(extractBaseOffProduct);

  // Prioritize products that actually have ingredient labels (and Turkish labels first)
  extracted.sort((a, b) => {
    const aScore = (a.ingredientsText ? 2 : 0) + (a.hasTurkishIngredients ? 1 : 0);
    const bScore = (b.ingredientsText ? 2 : 0) + (b.hasTurkishIngredients ? 1 : 0);
    return bScore - aScore;
  });

  const topSlice = extracted.slice(0, 8);
  const scanned = await scanIngredientsBatchInWorker(
    topSlice.map((p) => ({
      ingredientsText: p.ingredientsText,
      fat100g: p.fat100g,
    }))
  );

  return topSlice.map((base, idx) => ({
    code: base.code,
    productName: base.productName,
    brands: base.brands,
    ingredientsText: base.ingredientsText,
    fat100g: base.fat100g,
    imageUrl: base.imageUrl,
    triggers: scanned[idx]?.triggers ?? [],
    highFatFlag: scanned[idx]?.highFatFlag ?? false,
    ingredientsMissing: !base.ingredientsText,
  }));
}

/**
 * Ensures a returned Open Food Facts product genuinely matches the user's food
 * query on word boundaries (prevents false substring matches like "ali" -> "Aliments"
 * or arbitrary person/city names returning unrelated stub products).
 */
function matchesQueryAsFoodWord(query: string, prod: RawOffProduct): boolean {
  const tokens = normalizeTurkishForMatch(query)
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return false;

  const haystack = normalizeTurkishForMatch(
    `${prod.product_name_tr ?? ''} ${prod.product_name ?? ''} ${prod.brands ?? ''}`
  );
  if (!haystack) return false;

  return tokens.some((token) => {
    const boundaryRe = new RegExp(`(?:^|\\s)${escapeRegex(token)}(?:\\s|$)`);
    if (boundaryRe.test(haystack)) return true;
    // Allow Turkish inflected stem prefix match for longer food words (>= 4 chars, e.g. "çorba" -> "çorbası")
    if (token.length >= 4) {
      const stemRe = new RegExp(`(?:^|\\s)${escapeRegex(token)}`);
      return stemRe.test(haystack);
    }
    return false;
  });
}
export function isLikelyBarcode(query: string): boolean {
  return /^\d{8,14}$/.test(query.trim().replace(/[\s-]/g, ''));
}

async function fetchJsonWithTimeout(
  url: string,
  externalSignal?: AbortSignal
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      return { ok: false, status: res.status, data: null };
    }
    const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    return { ok: Boolean(data), status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

export async function searchPackagedProducts(
  query: string,
  externalSignal?: AbortSignal
): Promise<SearchProductsResult> {
  // 1. Validate query first — reject numbers, symbols, gibberish, and non-food words gracefully
  const validation = validatePackagedProductQuery(query);
  if (!validation.valid) {
    return {
      products: [],
      mode: 'search',
      warningTitle: validation.toastTitle,
      warningDescription: validation.toastDescription,
    };
  }

  const { cleaned, mode } = validation;
  const cacheKey = `${mode}:${cleaned.toLowerCase()}`;
  const cached = readCache(cacheKey);
  if (cached) return cached;

  if (mode === 'barcode') {
    const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(
      cleaned
    )}.json?fields=${OFF_FIELDS}`;
    const res = await fetchJsonWithTimeout(url, externalSignal);

    if (externalSignal?.aborted) {
      return { products: [], mode };
    }

    // Open Food Facts returns HTTP 404 when a barcode simply doesn't exist in the database
    if (res.status === 404 || (res.ok && (res.data?.status !== 1 || !res.data?.product))) {
      return {
        products: [],
        mode,
        notFoundAsFood: true,
        warningTitle: 'Ürün bulunamadı',
        warningDescription: `"${cleaned}" barkoduyla kayıtlı bir paketli gıda bulunamadı. Barkodu kontrol edebilir veya ürün adını yazabilirsiniz.`,
      };
    }

    if (!res.ok || !res.data) {
      return {
        products: [],
        mode,
        serviceUnavailable: true,
        warningTitle: 'Ürün veritabanı geçici olarak yoğun',
        warningDescription:
          'Open Food Facts şu an geçici olarak yanıt vermedi. Birkaç saniye sonra tekrar deneyebilirsiniz.',
      };
    }

    const rawBarcodeProduct = res.data.product as RawOffProduct;
    const hasName = Boolean(
      (rawBarcodeProduct.product_name_tr && rawBarcodeProduct.product_name_tr.trim()) ||
        (rawBarcodeProduct.product_name && rawBarcodeProduct.product_name.trim())
    );
    const hasIngredients = Boolean(
      (rawBarcodeProduct.ingredients_text_tr && rawBarcodeProduct.ingredients_text_tr.trim()) ||
        (rawBarcodeProduct.ingredients_text && rawBarcodeProduct.ingredients_text.trim())
    );

    if (!hasName || !hasIngredients) {
      return {
        products: [],
        mode,
        notFoundAsFood: true,
        warningTitle: 'Ürün detayı bulunamadı',
        warningDescription: `"${cleaned}" barkodu için doğrulanmış ürün adı veya içindekiler etiketi bulunamadı. Ürün adını yazarak aramayı deneyebilirsiniz.`,
      };
    }

    const products = await mapRawOffProductsOffThread([
      { ...rawBarcodeProduct, code: cleaned },
    ]);
    const result: SearchProductsResult = { products, mode };
    writeCache(cacheKey, result);
    return result;
  }

  // Text search: use world.openfoodfacts.org with minimal `fields` (small payload)
  // and automatically fail over to tr.openfoodfacts.org (plus one brief retry on transient 503).
  const encoded = encodeURIComponent(cleaned);
  const endpoints = [
    `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encoded}&search_simple=1&action=process&json=1&page_size=20&fields=${OFF_FIELDS}`,
    `https://tr.openfoodfacts.org/cgi/search.pl?search_terms=${encoded}&search_simple=1&action=process&json=1&page_size=20&fields=${OFF_FIELDS}`,
    `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encoded}&search_simple=1&action=process&json=1&page_size=12&fields=${OFF_FIELDS}`,
  ];

  let payload: Record<string, unknown> | null = null;
  for (let i = 0; i < endpoints.length; i++) {
    if (externalSignal?.aborted) return { products: [], mode };
    if (i === 2) {
      await new Promise((r) => setTimeout(r, 500));
    }
    const res = await fetchJsonWithTimeout(endpoints[i], externalSignal);
    if (res.ok && res.data) {
      payload = res.data;
      break;
    }
  }

  if (externalSignal?.aborted) {
    return { products: [], mode };
  }

  if (!payload) {
    return {
      products: [],
      mode,
      serviceUnavailable: true,
      warningTitle: 'Ürün veritabanı geçici olarak yoğun',
      warningDescription:
        'Open Food Facts arama servisi şu an geçici olarak yanıt vermedi. Birkaç saniye sonra tekrar deneyebilirsiniz.',
    };
  }

  const rawProducts: RawOffProduct[] = Array.isArray(payload.products)
    ? (payload.products as RawOffProduct[])
    : [];
  const validProducts = rawProducts.filter(
    (p) =>
      Boolean(
        (p.product_name_tr && p.product_name_tr.trim()) ||
          (p.product_name && p.product_name.trim())
      ) && matchesQueryAsFoodWord(cleaned, p)
  );

  // Require at least one labeled product in generic text search so random non-food
  // words (e.g., person names or cities) never render an empty "İçindekiler eksik" card.
  const labeledMatches = validProducts.filter((p) =>
    Boolean(
      (p.ingredients_text_tr && p.ingredients_text_tr.trim()) ||
        (p.ingredients_text && p.ingredients_text.trim())
    )
  );

  if (labeledMatches.length === 0) {
    return {
      products: [],
      mode,
      notFoundAsFood: true,
      warningTitle: 'Geçerli bir yiyecek veya içecek bulunamadı',
      warningDescription: `"${cleaned}" bir paketli yiyecek/içecek ürünü olarak eşleşmedi. Lütfen gerçek bir gıda adı (örn: jelibon, domates çorbası, soğuk çay) veya 8–14 haneli barkod girin.`,
    };
  }

  const mapped = await mapRawOffProductsOffThread(labeledMatches);
  const result: SearchProductsResult = { products: mapped, mode };
  writeCache(cacheKey, result);
  return result;
}
