import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Barcode,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ListChecks,
  Loader2,
  ShieldAlert,
  X,
} from 'lucide-react';
import { MECHANISM_LABELS } from '../../data/foodDatabase';
import { validatePackagedProductQuery } from '../../engine/productQueryGuard';
import { synthesizeGeneralProductProfile } from '../../engine/productSummary';
import { HIGH_FAT_THRESHOLD_G_PER_100G } from '../../engine/triggerEngine';
import { searchPackagedProducts } from '../../services/openFoodFacts';
import type { OpenFoodFactsProduct } from '../../types/reflux';
import { useToast } from '../ToastProvider';

const SAMPLE_QUERIES = [
  'jelibon',
  'domates çorbası',
  'soğuk çay',
  'bitter çikolata',
  'kraker',
] as const;

export const PackagedProductScanner = memo(function PackagedProductScanner() {
  const { notify } = useToast();
  const [offQuery, setOffQuery] = useState('');
  const [searchedQuery, setSearchedQuery] = useState('');
  const [searchMode, setSearchMode] = useState<'barcode' | 'search'>('search');
  const [offLoading, setOffLoading] = useState(false);
  const [offNotice, setOffNotice] = useState<string | null>(null);
  const [offResults, setOffResults] = useState<OpenFoodFactsProduct[]>([]);
  const [offSearchedOnce, setOffSearchedOnce] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleSearch = useCallback(
    async (queryOverride?: string) => {
      const raw = queryOverride ?? offQuery;
      if (queryOverride !== undefined) setOffQuery(queryOverride);

      // Client-side guard: show error toast for non-food, numbers, symbols, or gibberish without throwing
      const validation = validatePackagedProductQuery(raw);
      if (!validation.valid) {
        setOffNotice(null);
        setOffResults([]);
        setOffSearchedOnce(false);
        notify({
          title: validation.toastTitle,
          description: validation.toastDescription,
          variant: 'error',
          durationMs: 5000,
          tag: 'reflu-product-query-invalid',
        });
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setOffLoading(true);
      setOffNotice(null);
      setOffSearchedOnce(true);
      setShowSources(false);

      try {
        const res = await searchPackagedProducts(validation.cleaned, controller.signal);
        if (controller.signal.aborted) return;

        setSearchedQuery(validation.cleaned);
        setSearchMode(res.mode);
        setOffResults(res.products);
        setOffLoading(false);

        if (res.warningTitle) {
          setOffNotice(res.serviceUnavailable ? (res.warningDescription ?? null) : null);
          notify({
            title: res.warningTitle,
            description: res.warningDescription,
            variant: res.notFoundAsFood ? 'error' : 'warning',
            durationMs: 5000,
            tag: 'reflu-product-search-warn',
          });
        } else if (res.products.length === 0) {
          notify({
            title: 'Geçerli bir yiyecek veya içecek bulunamadı',
            description:
              'Lütfen geçerli bir paketli yiyecek/içecek adı veya 8–14 haneli barkod numarası deneyin.',
            variant: 'error',
          });
        } else {
          const profile = synthesizeGeneralProductProfile(
            validation.cleaned,
            res.mode,
            res.products
          );
          if (!profile.hasIngredients) {
            setOffResults([]);
            notify({
              title: 'Ürün detayı bulunamadı',
              description:
                'Bu ürün için kayıtlı açık içindekiler etiketi bulunamadı. Farklı bir ürün adı veya barkod deneyebilirsiniz.',
              variant: 'error',
            });
          } else if (profile.aggregatedTriggers.length > 0) {
            notify({
              title: `${profile.displayTitle} incelendi`,
              description: `${profile.aggregatedTriggers.length} olası reflü tetikleyicisi koyu renkle öne çıkarıldı.`,
              variant: 'warning',
            });
          } else {
            notify({
              title: `${profile.displayTitle} incelendi`,
              description: 'Genel içindekiler listesi maddeler halinde sıralandı.',
              variant: 'success',
            });
          }
        }
      } catch {
        if (controller.signal.aborted) return;
        setOffLoading(false);
        notify({
          title: 'Arama tamamlanamadı',
          description:
            'Ürün veritabanına şu an ulaşılamadı. Lütfen birkaç saniye sonra tekrar deneyin.',
          variant: 'warning',
        });
      }
    },
    [offQuery, notify]
  );

  const generalProfile = useMemo(() => {
    if (offResults.length === 0 || !searchedQuery) return null;
    const profile = synthesizeGeneralProductProfile(searchedQuery, searchMode, offResults);
    return profile.hasIngredients ? profile : null;
  }, [offResults, searchedQuery, searchMode]);

  return (
    <div className="space-y-5">
      <section className="bg-white border border-[#DCE7F3] rounded-2xl p-4 sm:p-6 space-y-4 shadow-[0_8px_24px_-18px_rgba(15,35,58,0.14)]">
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-[#0F233A]">
            Paketli Ürün İçindekiler Kontrolü
          </h2>
          <p className="text-sm text-[#455D75] leading-relaxed">
            Merak ettiğiniz paketli yiyecek/içecek adını veya barkodunu yazıp{' '}
            <kbd className="px-1.5 py-0.5 rounded border border-[#C6D9ED] bg-[#F7FBFF] font-mono text-[11px] text-[#0F233A]">
              Enter
            </kbd>{' '}
            tuşuna basın. Ürünün genel içindekiler maddeleri derlenir ve sitrik asit (E330), domates salçası, kafein, kakao, nane, acı biber, sirke, karbondioksit veya yüksek yağ (&gt;{HIGH_FAT_THRESHOLD_G_PER_100G} g/100 g) gibi olası reflü riskleri koyu vurguyla öne çıkarılır.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSearch();
          }}
          className="flex flex-col sm:flex-row gap-2.5"
        >
          <div className="relative flex-1">
            <Barcode
              className="w-4 h-4 text-[#688099] absolute left-3.5 top-1/2 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              type="search"
              enterKeyHint="search"
              maxLength={120}
              value={offQuery}
              onChange={(e) => setOffQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !offLoading) {
                  e.preventDefault();
                  void handleSearch();
                }
              }}
              placeholder="Ürün adı (örn: jelibon, domates çorbası, soğuk çay) veya barkod yazıp Enter'a basın..."
              aria-label="Paketli ürün adı veya barkod numarası"
              className="w-full min-h-11 pl-10 pr-10 py-2.5 rounded-xl border border-[#C6D9ED] text-base sm:text-sm text-[#0F233A] placeholder:text-[#8BA0B5] focus:outline-none focus:border-[#1D6FD6]"
            />
            {offQuery && (
              <button
                type="button"
                onClick={() => setOffQuery('')}
                aria-label="Ürün aramasını temizle"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-[#688099] hover:text-[#0F233A] hover:bg-[#F4F8FC] cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={offLoading}
            className="inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-xl bg-[#1D6FD6] text-white text-sm font-medium hover:bg-[#1659B3] disabled:opacity-50 whitespace-nowrap cursor-pointer"
          >
            {offLoading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
            İçindekileri Tara
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[#688099]">Hızlı deneme:</span>
          {SAMPLE_QUERIES.map((sample) => (
            <button
              key={sample}
              type="button"
              onClick={() => void handleSearch(sample)}
              className="min-h-8 px-2.5 py-1 rounded-lg bg-[#F0F6FC] text-[#155CC0] hover:bg-[#DCEBFE] transition-colors cursor-pointer"
            >
              {sample}
            </button>
          ))}
        </div>
      </section>

      {offNotice && (
        <div
          role="status"
          className="flex items-start gap-3 p-4 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-sm text-[#92400E]"
        >
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <p>{offNotice}</p>
        </div>
      )}

      {!offLoading && offSearchedOnce && !offNotice && !generalProfile && (
        <div className="bg-white border border-[#DCE7F3] rounded-2xl p-6 sm:p-8 text-center text-sm text-[#455D75]">
          Eşleşen paketli gıda bulunamadı. Gerçek bir yiyecek/içecek adı (örn: jelibon, domates çorbası) veya 8–14 haneli barkod numarası deneyebilirsiniz.
        </div>
      )}

      {/* UNIFIED GENERAL PRODUCT INGREDIENT & RISK SUMMARY CARD */}
      {generalProfile && (
        <article
          data-testid="general-product-summary"
          className="bg-white border border-[#DCE7F3] rounded-2xl overflow-hidden shadow-[0_14px_34px_-22px_rgba(15,35,58,0.18)]"
        >
          {/* Top Status Accent Strip */}
          <div
            className={`h-1.5 w-full ${
              generalProfile.aggregatedTriggers.length > 0
                ? 'bg-gradient-to-r from-[#7F1D1D] via-[#B91C1C] to-[#D97706]'
                : generalProfile.hasIngredients
                  ? 'bg-gradient-to-r from-[#047857] via-[#10B981] to-[#0EA5E9]'
                  : 'bg-[#CBD5E1]'
            }`}
            aria-hidden="true"
          />

          <div className="p-5 sm:p-6 space-y-6">
            {/* Header */}
            <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pb-4 border-b border-[#E6EFF8]">
              <div className="space-y-1 min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#155CC0]">
                  {generalProfile.mode === 'barcode'
                    ? 'Barkod Etiket Analizi'
                    : 'Genel Ürün İçerik Profili'}
                </p>
                <h3 className="text-xl font-bold tracking-tight text-[#0F233A] break-words">
                  {generalProfile.displayTitle}
                </h3>
                <p className="text-xs text-[#688099]">
                  {generalProfile.analyzedCount > 0
                    ? `${generalProfile.analyzedCount} doğrulanmış ürün etiketinden genel içindekiler derlendi`
                    : 'Bu ürün için açık içindekiler etiketi bulunamadı'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums shrink-0">
                {generalProfile.avgFat100g !== null && (
                  <span
                    className={`px-2.5 py-1 rounded-lg font-mono font-semibold border ${
                      generalProfile.highFatFlag
                        ? 'bg-[#7F1D1D] text-white border-[#7F1D1D]'
                        : 'bg-[#F0F6FC] text-[#455D75] border-[#DCE7F3]'
                    }`}
                  >
                    Ort. Yağ: {generalProfile.avgFat100g.toFixed(1)} g / 100 g
                  </span>
                )}
                {!generalProfile.hasIngredients ? (
                  <span className="px-2.5 py-1 rounded-lg bg-[#F0F6FC] border border-[#DCE7F3] text-[#455D75] font-medium">
                    İçindekiler eksik
                  </span>
                ) : generalProfile.aggregatedTriggers.length === 0 ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-[#047857] font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Yaygın reflü tetikleyicisi eşleşmedi
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#7F1D1D] text-white font-semibold shadow-2xs">
                    <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
                    {generalProfile.aggregatedTriggers.length} olası reflü riski
                  </span>
                )}
              </div>
            </header>

            {!generalProfile.hasIngredients ? (
              <div className="p-4 rounded-xl bg-[#F7FBFF] border border-[#DCE7F3] text-sm text-[#455D75]">
                Bu ürün için açık içindekiler etiketi verisi bulunamadı. Eksik etiket verisi için tahmini risk skoru üretilmez; daha spesifik bir ürün adı veya barkod numarası deneyebilirsiniz.
              </div>
            ) : (
              <>
                {/* DARKER HIGH-CONTRAST POSSIBLE RISK SECTION */}
                {generalProfile.aggregatedTriggers.length > 0 && (
                  <section
                    aria-label="Olası reflü tetikleyici riskleri"
                    className="rounded-2xl bg-[#450A0A] text-[#FEF2F2] border border-[#7F1D1D] p-4 sm:p-5 space-y-3.5 shadow-[0_10px_28px_-14px_rgba(127,29,29,0.55)]"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#991B1B]/60">
                      <h4 className="inline-flex items-center gap-2 text-xs sm:text-sm font-bold text-white tracking-tight">
                        <AlertTriangle className="w-4 h-4 text-[#FCA5A5] shrink-0" aria-hidden="true" />
                        Olası Reflü Riskleri (Dikkat Edilmesi Gereken Bileşenler)
                      </h4>
                      <span className="text-[11px] font-medium text-[#FECACA]">
                        Genel fizyolojik mekanizma · Tıbbi tavsiye değildir
                      </span>
                    </div>

                    <ul className="space-y-2.5">
                      {generalProfile.aggregatedTriggers.map((tr) => (
                        <li
                          key={tr.triggerId}
                          className="p-3.5 rounded-xl bg-[#7F1D1D]/70 border border-[#B91C1C]/70 space-y-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs sm:text-sm font-bold text-white">
                              • {tr.label}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-[#450A0A] border border-[#B91C1C] text-[11px] font-semibold text-[#FECACA]">
                              {MECHANISM_LABELS[tr.mechanism].label}
                            </span>
                          </div>
                          <p className="text-xs text-[#FEE2E2] leading-relaxed">
                            {tr.reason}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* BULLETED GENERAL INGREDIENTS LIST (RISKY ITEMS IN DARKER BOLD TONE) */}
                <section aria-label="Genel içindekiler listesi" className="space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="inline-flex items-center gap-2 text-sm font-semibold text-[#0F233A]">
                      <ListChecks className="w-4 h-4 text-[#1D6FD6]" aria-hidden="true" />
                      Genel İçindekiler Maddeleri
                    </h4>
                    <span className="text-xs text-[#688099] font-mono tabular-nums">
                      {generalProfile.riskBullets.length + generalProfile.standardBullets.length} madde
                    </span>
                  </div>

                  <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {/* Risky ingredient bullets pinned first in darker, high-emphasis tone */}
                    {generalProfile.riskBullets.map((item) => (
                      <li
                        key={`risk-${item.id}`}
                        className="flex items-start justify-between gap-2.5 px-3.5 py-2.5 rounded-xl bg-[#7F1D1D] text-white border border-[#991B1B] shadow-2xs"
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          <AlertTriangle
                            className="w-3.5 h-3.5 text-[#FCA5A5] shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="text-xs sm:text-sm font-bold text-white leading-snug break-words">
                              {item.label}
                            </p>
                            <p className="text-[11px] text-[#FECACA] mt-0.5">
                              {item.triggers
                                .map((t) => MECHANISM_LABELS[t.mechanism].label)
                                .join(' · ')}
                            </p>
                          </div>
                        </div>
                        <span className="px-1.5 py-0.5 rounded bg-[#450A0A] text-[10px] font-bold text-[#FECACA] uppercase tracking-wide shrink-0">
                          Risk
                        </span>
                      </li>
                    ))}

                    {/* Standard non-trigger ingredients in clean calm tone */}
                    {generalProfile.standardBullets.map((item) => (
                      <li
                        key={`std-${item.id}`}
                        className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-[#F7FBFF] border border-[#E2EEF9] text-[#0F233A]"
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full bg-[#8BA0B5] shrink-0 mt-1.5"
                          aria-hidden="true"
                        />
                        <span className="text-xs sm:text-sm text-[#334155] leading-snug break-words">
                          {item.label}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>

                {/* Optional Collapsible Source Labels Drawer */}
                {generalProfile.sourceProducts.length > 0 && (
                  <div className="pt-3 border-t border-[#E6EFF8]">
                    <button
                      type="button"
                      onClick={() => setShowSources((v) => !v)}
                      aria-expanded={showSources}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#155CC0] hover:text-[#1D6FD6] cursor-pointer"
                    >
                      <span>
                        Referans alınan ürün etiketlerini {showSources ? 'gizle' : 'gör'} (
                        {generalProfile.sourceProducts.length})
                      </span>
                      {showSources ? (
                        <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                      )}
                    </button>

                    {showSources && (
                      <ul className="mt-3 space-y-2.5">
                        {generalProfile.sourceProducts.map((src) => (
                          <li
                            key={`${src.code}-${src.productName}`}
                            className="p-3 rounded-xl bg-[#FAFBFD] border border-[#E6EFF8] text-xs space-y-1"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-[#0F233A]">
                                {src.productName}
                              </span>
                              <span className="font-mono text-[11px] text-[#688099]">
                                {src.brands}
                                {src.code ? ` · ${src.code}` : ''}
                              </span>
                            </div>
                            <p className="text-[11px] text-[#455D75] leading-relaxed break-words">
                              {src.ingredientsText}
                            </p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        </article>
      )}
    </div>
  );
});
