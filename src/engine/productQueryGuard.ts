import { normalizeTurkishForMatch } from '../lib/turkish';

export type ProductQueryValidationResult =
  | {
      valid: true;
      mode: 'barcode' | 'search';
      cleaned: string;
    }
  | {
      valid: false;
      reason:
        | 'empty'
        | 'invalid_number'
        | 'invalid_symbols'
        | 'gibberish'
        | 'non_food';
      toastTitle: string;
      toastDescription: string;
    };

const VALID_BARCODE_REGEX = /^\d{8,14}$/;
const REPEATED_DIGITS_BARCODE_REGEX = /^(\d)\1+$/;
const PURE_DIGITS_REGEX = /^[\d\s\-._]+$/;

function isValidGs1CheckDigit(digits: string): boolean {
  // Enforce standard GS1 / EAN-8 / UPC-A (12) / EAN-13 / GTIN-14 check digit
  if (![8, 12, 13, 14].includes(digits.length)) return true;
  let sum = 0;
  let weight = 3;
  for (let i = digits.length - 2; i >= 0; i--) {
    sum += Number(digits[i]) * weight;
    weight = weight === 3 ? 1 : 3;
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === Number(digits[digits.length - 1]);
}

function isSequentialDigits(digits: string): boolean {
  return '01234567890123456789'.includes(digits) || '98765432109876543210'.includes(digits);
}
const HAS_LETTER_REGEX = /[a-zçğıöşüA-ZÇĞİÖŞÜ]/;
const VOWEL_REGEX = /[aeıioöuüyAEIİOÖUÜY]/;
const REPEATED_CHAR_REGEX = /(.)\1{3,}/;
const REPEATED_PAIR_REGEX = /^([a-z]{2})\1{3,}$/;
const SIX_CONSONANTS_REGEX = /[bcdfghjklmnpqrstvwxz]{6,}/;
const ALLOWED_ALPHANUMERIC_FOOD_TOKEN =
  /^(?:\d+(?:ml|cl|lt|l|g|gr|kg|mg|kcal|%)|e\d{3,4}|3in1|3u1|2in1|2u1|7up|b\d{1,2}|c\d{1,2}|d\d{1,2}|0|100)$/;

const ALLOWED_TWO_LETTER_FOODS = new Set(['su', 'et', 'un']);

const KEYBOARD_SMASH_SEQUENCES = [
  'asdfg',
  'sdfgh',
  'dfghj',
  'fghjk',
  'ghjkl',
  'qwert',
  'werty',
  'ertyu',
  'rtyui',
  'tyuio',
  'yuiop',
  'zxcvb',
  'xcvbn',
  'cvbnm',
  'qazws',
  'wsxed',
  'edcrf',
  'fgert',
  'hjklm',
  'poiuyt',
  'lkjhg',
  'mnbvc',
] as const;

/**
 * Common non-food words / test inputs that should immediately show a gentle
 * warning toast instead of hitting the external packaged-food API.
 */
const NON_FOOD_EXACT_WORDS = new Set<string>([
  'araba',
  'otomobil',
  'kamyon',
  'otobus',
  'bisiklet',
  'motosiklet',
  'ucak',
  'gemi',
  'tren',
  'telefon',
  'bilgisayar',
  'laptop',
  'tablet',
  'klavye',
  'monitor',
  'televizyon',
  'kulaklik',
  'sarj',
  'kablo',
  'priz',
  'pil',
  'masa',
  'sandalye',
  'koltuk',
  'yatak',
  'yastik',
  'battaniye',
  'hali',
  'perde',
  'dolap',
  'kapi',
  'pencere',
  'duvar',
  'kalem',
  'defter',
  'kitap',
  'silgi',
  'canta',
  'ayakkabi',
  'pantolon',
  'gomlek',
  'tisort',
  'ceket',
  'corap',
  'sapka',
  'gozluk',
  'saat',
  'deterjan',
  'sampuan',
  'sabun',
  'dis macunu',
  'parfum',
  'deodorant',
  'camasir suyu',
  'yumusatici',
  'krem',
  'losyon',
  'ilac',
  'test',
  'deneme',
  'ornek',
  'merhaba',
  'selam',
  'naber',
  'nasilsin',
  'gunaydin',
  'iyi aksamlar',
  'hello',
  'hi',
  'hey',
  'foo',
  'bar',
  'baz',
  'lorem',
  'ipsum',
  'null',
  'undefined',
  'admin',
  'asdf',
  'qwerty',
  'zxcv',
  'hehe',
  'haha',
  'hahaha',
  'lol',
  'slm',
  'mrb',
  // Common person names, cities, animals & non-edible nouns
  'ali',
  'veli',
  'ahmet',
  'mehmet',
  'mustafa',
  'hasan',
  'huseyin',
  'ibrahim',
  'ismail',
  'osman',
  'yusuf',
  'omer',
  'murat',
  'burak',
  'emre',
  'bora',
  'can',
  'cem',
  'kerem',
  'kaan',
  'arda',
  'eren',
  'enes',
  'furkan',
  'berk',
  'berkay',
  'baran',
  'serkan',
  'volkan',
  'onur',
  'tolga',
  'sinan',
  'ugur',
  'yasin',
  'fatih',
  'okan',
  'erkan',
  'kemal',
  'halil',
  'ramazan',
  'ayse',
  'fatma',
  'zeynep',
  'elif',
  'merve',
  'ece',
  'selin',
  'gizem',
  'melis',
  'tugba',
  'busra',
  'esra',
  'gamze',
  'kubra',
  'seda',
  'dilara',
  'beyza',
  'irem',
  'asli',
  'ceren',
  'damla',
  'duygu',
  'ezgi',
  'hande',
  'hilal',
  'ilayda',
  'ipek',
  'leyla',
  'melike',
  'mine',
  'nur',
  'ozge',
  'pelin',
  'pinar',
  'rabia',
  'sena',
  'sevgi',
  'seyma',
  'sibel',
  'simge',
  'sude',
  'tugce',
  'yagmur',
  'yasemin',
  'yaren',
  'deniz',
  'istanbul',
  'ankara',
  'izmir',
  'bursa',
  'antalya',
  'adana',
  'konya',
  'kedi',
  'kopek',
  'kus',
  'okul',
  'ev',
  'ofis',
  'hastane',
  'park',
  'sokak',
  'cadde',
  'sehir',
  'ulke',
  'dunya',
  'insan',
  'adam',
  'kadin',
  'cocuk',
  'anne',
  'baba',
  'kardes',
  'arkadas',
  'doktor',
  'ogretmen',
  'muhendis',
  'futbol',
  'basketbol',
  'muzik',
  'film',
  'oyun',
  'para',
  'banka',
  'kart',
  'sifre',
]);

function isGibberishToken(token: string): boolean {
  if (token.length === 0) return false;
  if (ALLOWED_ALPHANUMERIC_FOOD_TOKEN.test(token)) return false;

  // Repeated character spam (e.g., "aaaaa", "jjjjj")
  if (REPEATED_CHAR_REGEX.test(token)) return true;

  // Repeated 2-char gibberish (e.g., "abababab")
  if (REPEATED_PAIR_REGEX.test(token)) return true;

  // Keyboard smash substrings
  for (let i = 0; i < KEYBOARD_SMASH_SEQUENCES.length; i++) {
    if (token.includes(KEYBOARD_SMASH_SEQUENCES[i])) return true;
  }

  // Long run of consonants with no vowels (e.g., "kjsdhf", "bcdfgh")
  if (SIX_CONSONANTS_REGEX.test(token)) return true;

  const lettersOnly = token.replace(/[^a-z]/g, '');
  const digitsOnly = token.replace(/[^0-9]/g, '');

  // Word >= 5 letters with zero vowels is almost certainly gibberish
  if (lettersOnly.length >= 5 && !VOWEL_REGEX.test(lettersOnly)) {
    return true;
  }

  // Random letter+digit mash (e.g., "abc1234xyz", "12a34b")
  if (lettersOnly.length > 0 && digitsOnly.length > 0) {
    if (digitsOnly.length >= 3 || (lettersOnly.length >= 2 && digitsOnly.length >= 2)) {
      return true;
    }
  }

  return false;
}

/**
 * Pure domain guard for Packaged Product Scanner input.
 * Accepts valid packaged food/beverage names or 8–14 digit barcodes (EAN/UPC).
 * Rejects random numbers, symbols, keyboard gibberish, and obvious non-food words
 * with a friendly Turkish warning message suitable for a toast notification.
 */
export function validatePackagedProductQuery(
  rawQuery: string
): ProductQueryValidationResult {
  const cleaned = rawQuery.trim().slice(0, 120);
  if (!cleaned) {
    return {
      valid: false,
      reason: 'empty',
      toastTitle: 'Ürün adı veya barkod girin',
      toastDescription:
        'Kontrol etmek istediğiniz paketli gıda/içecek adını (örn: jelibon, domates çorbası) veya 8–14 haneli barkod numarasını yazın.',
    };
  }

  // Compact barcode check (allow spaces/hyphens inside barcodes like "869 0504 015505")
  const compactDigits = cleaned.replace(/[\s-]/g, '');
  if (VALID_BARCODE_REGEX.test(compactDigits)) {
    if (
      REPEATED_DIGITS_BARCODE_REGEX.test(compactDigits) ||
      isSequentialDigits(compactDigits) ||
      !isValidGs1CheckDigit(compactDigits)
    ) {
      return {
        valid: false,
        reason: 'invalid_number',
        toastTitle: 'Geçersiz barkod numarası',
        toastDescription:
          'Girdiğiniz sayı geçerli bir ürün barkodu değil. Lütfen ambalaj üzerindeki gerçek barkodu (örn: 8690504015505) veya ürün adını girin.',
      };
    }
    return {
      valid: true,
      mode: 'barcode',
      cleaned: compactDigits,
    };
  }

  // Pure numeric input that is NOT a valid 8–14 digit barcode (e.g., "123", "42", "9999999999999999")
  if (/\d/.test(cleaned) && PURE_DIGITS_REGEX.test(cleaned)) {
    return {
      valid: false,
      reason: 'invalid_number',
      toastTitle: 'Geçersiz sayısal giriş',
      toastDescription:
        'Yalnızca sayı girdiyseniz geçerli bir barkod 8–14 haneli olmalıdır (örn: 8690504015505). Aksi halde paketli yiyecek veya içecek adı yazın.',
    };
  }

  // Must contain letters and be at least 3 chars (except real 2-letter foods like "su", "et", "un")
  const normalized = normalizeTurkishForMatch(cleaned);
  if (
    !HAS_LETTER_REGEX.test(cleaned) ||
    normalized.length < 2 ||
    (normalized.length === 2 && !ALLOWED_TWO_LETTER_FOODS.has(normalized))
  ) {
    return {
      valid: false,
      reason: 'invalid_symbols',
      toastTitle: 'Geçerli bir gıda adı yazın',
      toastDescription:
        'Lütfen paketli bir yiyecek/içecek adı (örn: jelibon, soğuk çay, kraker) veya 8–14 haneli barkod girin.',
    };
  }

  // Obvious non-food words / greeting / test inputs
  const tokens = normalized.split(/\s+/).filter(Boolean);
  if (
    NON_FOOD_EXACT_WORDS.has(normalized) ||
    (tokens.length > 0 && tokens.every((t) => NON_FOOD_EXACT_WORDS.has(t)))
  ) {
    return {
      valid: false,
      reason: 'non_food',
      toastTitle: 'Yiyecek veya içecek adı algılanmadı',
      toastDescription:
        'Bu alan yalnızca paketli gıda ve içeceklerin (örn: jelibon, çikolata, çorba, kraker) içindekiler etiketini kontrol etmek içindir.',
    };
  }

  // Gibberish / keyboard smash / nonsense detection
  const hasAnyValidFoodWord = tokens.some(
    (t) => !isGibberishToken(t) && /[a-z]{2,}/.test(t)
  );
  const allOrMostlyGibberish =
    tokens.length === 0 ||
    tokens.some((t) => isGibberishToken(t)) ||
    !hasAnyValidFoodWord;

  if (allOrMostlyGibberish) {
    return {
      valid: false,
      reason: 'gibberish',
      toastTitle: 'Anlamlı bir ürün adı girin',
      toastDescription:
        'Girdiğiniz ifade geçerli bir paketli yiyecek/içecek adı gibi görünmüyor. Lütfen gerçek bir ürün adı (örn: jelibon, bisküvi, gazoz) veya barkod yazın.',
    };
  }

  return {
    valid: true,
    mode: 'search',
    cleaned,
  };
}
