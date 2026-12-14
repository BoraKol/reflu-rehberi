import { normalizeTurkishForMatch } from '../lib/turkish';
import type {
  IngredientTriggerMatch,
  OpenFoodFactsProduct,
} from '../types/reflux';
import {
  HIGH_FAT_THRESHOLD_G_PER_100G,
  scanIngredientsForTriggers,
} from './triggerEngine';

export interface ProductIngredientBullet {
  id: string;
  label: string;
  isRisk: boolean;
  triggers: IngredientTriggerMatch[];
  frequency: number;
}

export interface GeneralProductProfile {
  displayTitle: string;
  mode: 'barcode' | 'search';
  analyzedCount: number;
  totalFoundCount: number;
  hasIngredients: boolean;
  /** High-risk / potential reflux trigger ingredients (sorted first for visual emphasis). */
  riskBullets: ProductIngredientBullet[];
  /** Standard non-trigger ingredients listed cleanly as bullets. */
  standardBullets: ProductIngredientBullet[];
  /** Deduplicated clinical trigger summaries across all analyzed labels. */
  aggregatedTriggers: IngredientTriggerMatch[];
  avgFat100g: number | null;
  highFatFlag: boolean;
  /** Underlying labeled source products (available in optional collapsible drawer). */
  sourceProducts: OpenFoodFactsProduct[];
}

const INGREDIENTS_PREFIX_REGEX =
  /^.*?\b(?:i[çc]indekiler|ingredients|zutaten|ingr[ée]dients|ingredientes)\s*:\s*/i;

function capitalizeTr(text: string): string {
  if (!text) return '';
  const first = text[0].toLocaleUpperCase('tr-TR');
  return first + text.slice(1);
}

/**
 * Splits a raw ingredient label into clean bullet items while keeping
 * parenthetical groups (e.g., "Asitlik Düzenleyici (Sitrik Asit, Malik Asit)") intact.
 */
export function splitIngredientsToBullets(rawText: string | null | undefined): string[] {
  if (!rawText) return [];
  const stripped = rawText
    .replace(/\r?\n+/g, ' ')
    .replace(INGREDIENTS_PREFIX_REGEX, '')
    .trim();

  if (!stripped) return [];

  const items: string[] = [];
  let current = '';
  let depth = 0;

  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (ch === '(' || ch === '[') {
      depth += 1;
      current += ch;
    } else if (ch === ')' || ch === ']') {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if ((ch === ',' || ch === ';' || ch === '•') && depth === 0) {
      const cleaned = cleanBulletItem(current);
      if (cleaned) items.push(cleaned);
      current = '';
    } else {
      current += ch;
    }
  }

  const tail = cleanBulletItem(current);
  if (tail) items.push(tail);

  return items;
}

function cleanBulletItem(raw: string): string {
  const cleaned = raw
    .replace(/^[\s\-–—•*.,:;]+/, '')
    .replace(/[\s*.,:;]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (cleaned.length < 2 || cleaned.length > 160) return '';
  // Skip standalone allergen/storage disclaimers that are not actual ingredients
  const norm = normalizeTurkishForMatch(cleaned);
  if (
    norm.startsWith('eser miktarda') ||
    norm.startsWith('iz miktarda') ||
    norm.startsWith('serin ve kuru') ||
    norm.startsWith('gunes isigindan') ||
    norm.startsWith('may contain') ||
    norm.startsWith('allergen')
  ) {
    return '';
  }

  return capitalizeTr(cleaned);
}

function formatSearchDisplayTitle(query: string, mode: 'barcode' | 'search', products: OpenFoodFactsProduct[]): string {
  if (mode === 'barcode' && products[0]) {
    return products[0].productName;
  }
  return query
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => capitalizeTr(w.toLocaleLowerCase('tr-TR')))
    .join(' ');
}

/**
 * Synthesizes a single generalized, bulleted ingredient & reflux risk summary
 * from matched Open Food Facts products (dropping empty "İçindekiler eksik" clutter).
 */
export function synthesizeGeneralProductProfile(
  query: string,
  mode: 'barcode' | 'search',
  products: OpenFoodFactsProduct[]
): GeneralProductProfile {
  const labeledProducts = products.filter((p) => !p.ingredientsMissing && Boolean(p.ingredientsText));
  const sourceProducts = labeledProducts.length > 0 ? labeledProducts : products.slice(0, 1);

  const bulletMap = new Map<
    string,
    {
      label: string;
      frequency: number;
      triggers: IngredientTriggerMatch[];
    }
  >();

  // Synthesize from up to 4 richest labeled products so the list stays concise and representative
  const sampleForIngredients = labeledProducts.slice(0, 4);
  for (let pIdx = 0; pIdx < sampleForIngredients.length; pIdx++) {
    const prod = sampleForIngredients[pIdx];
    const bullets = splitIngredientsToBullets(prod.ingredientsText);
    const seenInProduct = new Set<string>();

    for (let i = 0; i < bullets.length; i++) {
      const label = bullets[i];
      const key = normalizeTurkishForMatch(label);
      if (!key || seenInProduct.has(key)) continue;
      seenInProduct.add(key);

      const existing = bulletMap.get(key);
      if (existing) {
        existing.frequency += 1;
        // Prefer slightly cleaner/Turkish-accented casing if shorter and clean
        if (label.length < existing.label.length && /[çğıöşüÇĞİÖŞÜ]/.test(label)) {
          existing.label = label;
        }
      } else {
        const scanned = scanIngredientsForTriggers(label, null);
        bulletMap.set(key, {
          label,
          frequency: 1,
          triggers: scanned.triggers,
        });
      }
    }
  }

  // Deduplicate aggregated clinical triggers across labeled products
  const triggerById = new Map<string, IngredientTriggerMatch>();
  for (let i = 0; i < labeledProducts.length; i++) {
    for (let t = 0; t < labeledProducts[i].triggers.length; t++) {
      const tr = labeledProducts[i].triggers[t];
      if (!triggerById.has(tr.triggerId)) {
        triggerById.set(tr.triggerId, tr);
      }
    }
  }

  // Compute representative fat/100g across products with numeric fat
  const fatValues = sourceProducts
    .map((p) => p.fat100g)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avgFat100g =
    fatValues.length > 0
      ? Number((fatValues.reduce((s, v) => s + v, 0) / fatValues.length).toFixed(1))
      : null;
  const highFatFlag = avgFat100g !== null && avgFat100g > HIGH_FAT_THRESHOLD_G_PER_100G;

  if (highFatFlag && avgFat100g !== null && !triggerById.has('high-fat-100g')) {
    triggerById.set('high-fat-100g', {
      triggerId: 'high-fat-100g',
      label: `Yüksek Yağ İçeriği (Ort. ${avgFat100g.toFixed(1)} g / 100 g)`,
      mechanism: 'HIGH_FAT_SLOW_EMPTYING',
      matchedTerm: `${avgFat100g.toFixed(1)}g yağ`,
      snippet: `100 g üründe ortalama ${avgFat100g.toFixed(1)} g yağ`,
      reason: 'Yüksek yağ oranı mide boşalmasını geciktirerek reflü riskini artırabilir.',
    });
  }

  const riskBullets: ProductIngredientBullet[] = [];
  const standardBullets: ProductIngredientBullet[] = [];

  for (const [key, entry] of bulletMap.entries()) {
    const bullet: ProductIngredientBullet = {
      id: key,
      label: entry.label,
      isRisk: entry.triggers.length > 0,
      triggers: entry.triggers,
      frequency: entry.frequency,
    };
    if (bullet.isRisk) {
      riskBullets.push(bullet);
    } else {
      standardBullets.push(bullet);
    }
  }

  riskBullets.sort((a, b) => b.frequency - a.frequency);
  standardBullets.sort((a, b) => b.frequency - a.frequency);

  return {
    displayTitle: formatSearchDisplayTitle(query, mode, sourceProducts),
    mode,
    analyzedCount: labeledProducts.length,
    totalFoundCount: products.length,
    hasIngredients: riskBullets.length > 0 || standardBullets.length > 0,
    riskBullets,
    standardBullets: standardBullets.slice(0, 28),
    aggregatedTriggers: Array.from(triggerById.values()),
    avgFat100g,
    highFatFlag,
    sourceProducts: labeledProducts.slice(0, 5),
  };
}
