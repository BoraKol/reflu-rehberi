/**
 * Single source of truth for Turkish-aware ASCII folding & regex utilities (DRY).
 * Every character mapping is strictly 1-to-1 so character indices in
 * `normalizeTurkishKeepLength` align 1-to-1 with the original string.
 */
export function normalizeTurkishKeepLength(input: string): string {
  return input
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .toLowerCase()
    .replace(/ç/g, 'c')
    .replace(/ğ/g, 'g')
    .replace(/ö/g, 'o')
    .replace(/ş/g, 's')
    .replace(/ü/g, 'u');
}

export function normalizeTurkishForMatch(input: string): string {
  return normalizeTurkishKeepLength(input).replace(/\s+/g, ' ').trim();
}

export function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const CLAUSE_BREAK_REGEX = /[.,;!?]|\b(?:ama|fakat|ancak|lakin|fakat|sonra|ardindan|uzerine|yoksa)\b/;
const SYMPTOM_NEGATION_AFTER_REGEX =
  /\b(?:yok|yoktu|yoktur|olmadi|olmiyor|olmuyor|yasamadim|hissetmedim|degil|degildi|gecti|kalmadi|kesildi|bulunmuyor|gormedim)\b/;
const FOOD_NEGATION_AFTER_REGEX =
  /\b(?:yemedim|icmedim|tuketmedim|olmadan|yok|yoktu|haric|koymadim|eklemedim|cikardim|degil)\b/;

/**
 * Checks whether a regex match inside a normalized Turkish sentence is explicitly
 * negated within the same short clause (e.g., "mide yanmasi olmadi", "yutma guclugu yok",
 * "domates olmadan"). Never crosses punctuation or contrasting conjunctions ("ama", "sonra").
 */
export function isNegatedInClause(
  normalizedText: string,
  matchStart: number,
  matchEnd: number,
  kind: 'symptom' | 'food' = 'symptom'
): boolean {
  const afterWindowRaw = normalizedText.slice(matchEnd, matchEnd + 36);
  const clauseBreakIdx = afterWindowRaw.search(CLAUSE_BREAK_REGEX);
  const afterClause =
    clauseBreakIdx === -1 ? afterWindowRaw : afterWindowRaw.slice(0, clauseBreakIdx);

  const afterRegex =
    kind === 'food' ? FOOD_NEGATION_AFTER_REGEX : SYMPTOM_NEGATION_AFTER_REGEX;
  return afterRegex.test(afterClause);
}
