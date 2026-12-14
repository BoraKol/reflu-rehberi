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

const TURKISH_HEADER_REGEX = /\b(?:tr\s+)?i[çc]indekiler\s*:\s*/i;
const ANY_LEADING_HEADER_REGEX =
  /^.*?\b(?:i[çc]indekiler|ingredients|zutaten|ingr[ée]dients|ingredi[ëe]nten|ingredientes|ingredienti)\s*:\s*/i;

/**
 * Detects a secondary foreign-language ingredient section embedded inside the
 * same packaging text (e.g. "... Parlatıcı (Balmumu). GB Ingredients: Sugar...").
 */
const SECONDARY_FOREIGN_SECTION_REGEX =
  /(?:[.;|/]\s*|\s+)(?:(?:GB|EN|UK|US|DE|FR|NL|BE|ES|IT|PT|PL|RO|BG|GR|RU|AR|SE|NO|DK|FI|CZ|HU|AZ|KZ)\s*[:/-]?\s*)?(?:ingredients|zutaten|ingr[ée]dients|ingredi[ëe]nten|ingredientes|ingredienti|sk[łl]adniki|sastojci|состав|съставки)\s*:/i;

const TURKISH_FOOD_WORDS_REGEX =
  /\b(?:seker|glukoz|glikoz|nisasta|suyu|tuz|yag|aroma|asitlik|duzenleyici|renklendirici|parlatici|jelatin|kivam|bugday|misir|sut|kakao|domates|salca|sitrik|elma|bitkisel|meyve|sebze|konsantre)\b/;
const FOREIGN_NOISE_WORDS_REGEX =
  /\b(?:suiker|voedingszuren|gemodificeerde|kleurstoffen|zuurteregelaar|zucker|wasser|zutaten|farine|sucre|azucar|flavourings|gelatine|acidity\s+regulator|modified\s+corn\s+starch|glucose\s+syrup)\b/;

function capitalizeTr(text: string): string {
  if (!text) return '';
  const first = text[0].toLocaleUpperCase('tr-TR');
  return first + text.slice(1);
}

/**
 * Extracts only the Turkish (or primary single-language) segment of an ingredient
 * label, stripping leading brand headers and cutting off trailing foreign-language
 * translations (e.g., `. GB Ingredients: ...`, `. DE Zutaten: ...`).
 */
export function extractPrimaryIngredientSection(rawText: string | null | undefined): string {
  if (!rawText) return '';
  let text = rawText.replace(/\r?\n+/g, ' ').trim();
  if (!text) return '';

  // 1. If a Turkish "İçindekiler:" header exists, start right after it
  const trHeader = TURKISH_HEADER_REGEX.exec(text);
  if (trHeader && trHeader.index !== undefined) {
    text = text.slice(trHeader.index + trHeader[0].length).trim();
  } else {
    text = text.replace(ANY_LEADING_HEADER_REGEX, '').trim();
  }

  // 2. Cut off any trailing secondary foreign-language block (e.g. ". GB Ingredients: ...")
  const secondary = SECONDARY_FOREIGN_SECTION_REGEX.exec(text);
  if (secondary && secondary.index !== undefined && secondary.index > 0) {
    text = text.slice(0, secondary.index).trim();
  }

  // 3. Also cut off trailing country-code header without colon (e.g. ". GB Ingredients")
  text = text.replace(/\.\s*(?:GB|EN|UK|DE|FR|NL|AR)\b.*$/i, '').trim();

  return text;
}

/**
 * Returns true if the cleaned ingredient text is written in Turkish so we avoid
 * mixing Dutch/German/English product labels when Turkish labels are available.
 */
export function isTurkishIngredientText(rawText: string | null | undefined): boolean {
  const section = extractPrimaryIngredientSection(rawText);
  if (!section) return false;
  const norm = normalizeTurkishForMatch(section);
  const hasTurkishChars = /[çğıİöşüÇĞÖŞÜ]/.test(section);
  const hasTurkishWords = TURKISH_FOOD_WORDS_REGEX.test(norm);
  const hasForeignNoise = FOREIGN_NOISE_WORDS_REGEX.test(norm);
  if (hasTurkishWords && !hasForeignNoise) return true;
  if (hasTurkishChars && !hasForeignNoise) return true;
  return false;
}

/**
 * Splits a raw ingredient label into clean single-language bullet items while keeping
 * balanced parenthetical groups (e.g., "Asitlik Düzenleyici (Sitrik Asit, Malik Asit)") intact.
 * Resilient to broken/unclosed OCR parentheses so trailing ingredients are never dropped.
 */
export function splitIngredientsToBullets(rawText: string | null | undefined): string[] {
  const stripped = extractPrimaryIngredientSection(rawText);
  if (!stripped) return [];

  const rawChunks: string[] = [];
  let current = '';
  let depth = 0;

  for (let i = 0; i < stripped.length; i++) {
    const ch = stripped[i];
    if (ch === '(' || ch === '[') {
      // Only enter nested mode if a matching closing bracket appears before another opening bracket (within 70 chars)
      const closeCh = ch === '(' ? ')' : ']';
      const nextClose = stripped.indexOf(closeCh, i + 1);
      const nextOpen = stripped.indexOf(ch, i + 1);
      if (
        nextClose !== -1 &&
        nextClose - i <= 70 &&
        (nextOpen === -1 || nextClose < nextOpen)
      ) {
        depth += 1;
      }
      current += ch;
    } else if (ch === ')' || ch === ']') {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if ((ch === ',' || ch === ';' || ch === '•') && depth === 0) {
      if (current.trim()) rawChunks.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) rawChunks.push(current.trim());

  const items: string[] = [];
  for (let i = 0; i < rawChunks.length; i++) {
    const chunk = rawChunks[i];
    // If an OCR chunk is still overly long (> 160 chars), split unconditionally on commas/semicolons
    if (chunk.length > 160) {
      const subParts = chunk.split(/[,;•]+/);
      for (let j = 0; j < subParts.length; j++) {
        const cleaned = cleanBulletItem(subParts[j]);
        if (cleaned) items.push(cleaned);
      }
    } else {
      const cleaned = cleanBulletItem(chunk);
      if (cleaned) items.push(cleaned);
    }
  }

  return items;
}

function cleanBulletItem(raw: string): string {
  const cleaned = raw
    .replace(/^[\s\-–—•*.,:;]+/, '')
    .replace(/[\s*.,:;]+$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (cleaned.length < 2 || cleaned.length > 160) return '';
  // Skip OCR nutrition/weight fragments that lack a real ingredient word (e.g., "25 g 0")
  if (!/[a-zçğıöşüA-ZÇĞİÖŞÜ]{2,}/.test(cleaned)) return '';
  const norm = normalizeTurkishForMatch(cleaned);
  if (
    norm.startsWith('eser miktarda') ||
    norm.startsWith('iz miktarda') ||
    norm.startsWith('serin ve kuru') ||
    norm.startsWith('gunes isigindan') ||
    norm.startsWith('may contain') ||
    norm.startsWith('allergen') ||
    norm.startsWith('ingredients') ||
    norm.startsWith('gb ingredients')
  ) {
    return '';
  }

  return capitalizeTr(cleaned);
}

function formatSearchDisplayTitle(
  query: string,
  mode: 'barcode' | 'search',
  products: OpenFoodFactsProduct[]
): string {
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
 * Synthesizes a single generalized, single-language (Turkish-first), bulleted
 * ingredient & reflux risk summary from matched Open Food Facts products.
 */
export function synthesizeGeneralProductProfile(
  query: string,
  mode: 'barcode' | 'search',
  products: OpenFoodFactsProduct[]
): GeneralProductProfile {
  const allLabeled = products.filter(
    (p) => !p.ingredientsMissing && Boolean(p.ingredientsText)
  );

  // When Turkish-labeled products exist, use ONLY Turkish labels so foreign
  // duplicates (e.g., Dutch "Voedingszuren" or English "Acidity Regulator") never mix in.
  const turkishLabeled = allLabeled.filter((p) => isTurkishIngredientText(p.ingredientsText));
  const labeledProducts = turkishLabeled.length > 0 ? turkishLabeled : allLabeled;
  const sourceProducts = labeledProducts.length > 0 ? labeledProducts : products.slice(0, 1);

  const bulletMap = new Map<
    string,
    {
      label: string;
      frequency: number;
      triggers: IngredientTriggerMatch[];
    }
  >();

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

  // Deduplicate aggregated clinical triggers across chosen labels
  const triggerById = new Map<string, IngredientTriggerMatch>();
  for (let i = 0; i < labeledProducts.length; i++) {
    const cleanedSection = extractPrimaryIngredientSection(labeledProducts[i].ingredientsText);
    const rescanned = scanIngredientsForTriggers(cleanedSection, labeledProducts[i].fat100g);
    for (let t = 0; t < rescanned.triggers.length; t++) {
      const tr = rescanned.triggers[t];
      if (!triggerById.has(tr.triggerId)) {
        triggerById.set(tr.triggerId, tr);
      }
    }
  }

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

  const rawRiskBullets: ProductIngredientBullet[] = [];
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
      rawRiskBullets.push(bullet);
    } else {
      standardBullets.push(bullet);
    }
  }

  // Deduplicate risk bullets by trigger signature so the same risk (e.g., citric-acid)
  // is never shown twice in different languages or near-duplicate phrasing.
  rawRiskBullets.sort((a, b) => {
    const aTr = /[çğıİöşüÇĞÖŞÜ]/.test(a.label) ? 1 : 0;
    const bTr = /[çğıİöşüÇĞÖŞÜ]/.test(b.label) ? 1 : 0;
    if (bTr !== aTr) return bTr - aTr;
    return b.frequency - a.frequency;
  });

  const seenRiskSig = new Set<string>();
  const riskBullets: ProductIngredientBullet[] = [];
  for (let i = 0; i < rawRiskBullets.length; i++) {
    const b = rawRiskBullets[i];
    const sig = b.triggers
      .map((t) => t.triggerId)
      .sort()
      .join('+');
    if (sig && seenRiskSig.has(sig)) continue;
    if (sig) seenRiskSig.add(sig);
    riskBullets.push(b);
  }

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
