import { memo, useDeferredValue, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Layers,
  Lightbulb,
  Moon,
  Search,
  Utensils,
  Wind,
  X,
} from 'lucide-react';
import { KNOWLEDGE_CARDS } from '../data/knowledgeCards';
import { normalizeTurkishForMatch } from '../lib/turkish';
import type { KnowledgeCard } from '../types/reflux';
import { PageHeader } from './ui/PageHeader';

type KnowledgeCategoryFilter = 'Tümü' | KnowledgeCard['category'];

const CATEGORY_META: Record<
  KnowledgeCategoryFilter,
  {
    icon: typeof Layers;
    badgeClass: string;
    accentBar: string;
    calloutClass: string;
    calloutTitleClass: string;
  }
> = {
  Tümü: {
    icon: Layers,
    badgeClass: 'bg-[#EBF4FF] text-[#155CC0] border-[#CBE0FA]',
    accentBar: 'bg-[#1D6FD6]',
    calloutClass: 'bg-[#F4F9FF] border-[#DCEBFE]',
    calloutTitleClass: 'text-[#155CC0]',
  },
  'Sessiz Reflü': {
    icon: Wind,
    badgeClass: 'bg-[#EBF4FF] text-[#155CC0] border-[#CBE0FA]',
    accentBar: 'bg-[#1D6FD6]',
    calloutClass: 'bg-[#F4F9FF] border-[#DCEBFE]',
    calloutTitleClass: 'text-[#155CC0]',
  },
  'Beslenme Mekaniği': {
    icon: Utensils,
    badgeClass: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]',
    accentBar: 'bg-[#D97706]',
    calloutClass: 'bg-[#FFFDF5] border-[#FDE68A]/80',
    calloutTitleClass: 'text-[#B45309]',
  },
  'Uyku & Duruş': {
    icon: Moon,
    badgeClass: 'bg-[#F0FDFA] text-[#0F766E] border-[#99F6E4]',
    accentBar: 'bg-[#0D9488]',
    calloutClass: 'bg-[#F2FBF9] border-[#CCFBF1]',
    calloutTitleClass: 'text-[#0F766E]',
  },
  'Doktora Ne Zaman?': {
    icon: AlertTriangle,
    badgeClass: 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]',
    accentBar: 'bg-[#B91C1C]',
    calloutClass: 'bg-[#FEF2F2]/75 border-[#FECACA]',
    calloutTitleClass: 'text-[#991B1B]',
  },
};

const CATEGORIES: ReadonlyArray<KnowledgeCategoryFilter> = [
  'Tümü',
  'Sessiz Reflü',
  'Beslenme Mekaniği',
  'Uyku & Duruş',
  'Doktora Ne Zaman?',
];

export const KnowledgeView = memo(function KnowledgeView() {
  const [selectedCategory, setSelectedCategory] =
    useState<KnowledgeCategoryFilter>('Tümü');
  const [searchQuery, setSearchQuery] = useState('');
  const deferredQuery = useDeferredValue(searchQuery);
  const firstCardRef = useRef<HTMLDivElement | null>(null);

  const categoryCounts = useMemo(() => {
    const counts: Record<KnowledgeCategoryFilter, number> = {
      Tümü: KNOWLEDGE_CARDS.length,
      'Sessiz Reflü': 0,
      'Beslenme Mekaniği': 0,
      'Uyku & Duruş': 0,
      'Doktora Ne Zaman?': 0,
    };
    for (let i = 0; i < KNOWLEDGE_CARDS.length; i++) {
      counts[KNOWLEDGE_CARDS[i].category] += 1;
    }
    return counts;
  }, []);

  const visibleCards = useMemo(() => {
    const q = normalizeTurkishForMatch(deferredQuery);
    return KNOWLEDGE_CARDS.filter((card) => {
      if (selectedCategory !== 'Tümü' && card.category !== selectedCategory) {
        return false;
      }
      if (!q) return true;
      const haystack = normalizeTurkishForMatch(
        `${card.title} ${card.shortSummary} ${card.dailyApplication} ${card.category}`
      );
      return haystack.includes(q);
    });
  }, [selectedCategory, deferredQuery]);

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Genel Bilgilendirme Notları · Tıbbi tavsiye yerine geçmez"
        title="Bilgi Kartları"
      />

      {/* Unified Filter & Instant Search Bar */}
      <div className="bg-white border border-[#DCE7F3] rounded-2xl p-4 sm:p-5 space-y-4 shadow-[0_8px_24px_-18px_rgba(15,35,58,0.14)]">
        <div className="relative">
          <Search
            className="w-4 h-4 text-[#688099] absolute left-3.5 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            enterKeyHint="search"
            maxLength={100}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (visibleCards.length > 0) {
                  firstCardRef.current?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'start',
                  });
                }
              }
            }}
            placeholder="Konu veya kavram ara (örn: pepsin, yastık, kahve, yutma güçlüğü) ve Enter'a basın..."
            aria-label="Bilgi kartlarında ara"
            className="w-full min-h-11 pl-10 pr-10 py-2.5 rounded-xl border border-[#C6D9ED] bg-white text-base sm:text-sm text-[#0F233A] placeholder:text-[#8BA0B5] focus:outline-none focus:border-[#1D6FD6]"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Aramayı temizle"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 rounded-md text-[#688099] hover:text-[#0F233A] hover:bg-[#F4F8FC] cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <div
          role="tablist"
          aria-label="Bilgi kartı kategorileri"
          className="flex flex-wrap items-center gap-2"
        >
          {CATEGORIES.map((cat) => {
            const Icon = CATEGORY_META[cat].icon;
            const active = selectedCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedCategory(cat)}
                className={`inline-flex items-center gap-1.5 min-h-9 px-3.5 py-2 rounded-xl text-xs font-medium transition-all whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#1D6FD6] text-white shadow-xs'
                    : 'bg-[#F7FBFF] border border-[#DCE7F3] text-[#455D75] hover:text-[#0F233A] hover:border-[#BBD6F7] hover:bg-[#EBF4FF]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{cat}</span>
                <span
                  className={`ml-0.5 px-1.5 py-0.2 rounded-md font-mono tabular-nums text-[10px] font-semibold ${
                    active ? 'bg-white/20 text-white' : 'bg-white text-[#688099]'
                  }`}
                >
                  {categoryCounts[cat]}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {visibleCards.length === 0 ? (
        <div className="bg-white border border-[#DCE7F3] rounded-2xl p-8 text-center space-y-3">
          <p className="text-sm font-semibold text-[#0F233A]">
            Aramanızla eşleşen bilgi kartı bulunamadı
          </p>
          <p className="text-xs text-[#688099]">
            Farklı bir anahtar kelime deneyebilir veya tüm kategorileri yeniden listeleyebilirsiniz.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setSelectedCategory('Tümü');
            }}
            className="inline-flex items-center gap-1.5 min-h-9 px-4 py-2 rounded-lg bg-[#EBF4FF] text-[#155CC0] text-xs font-medium hover:bg-[#DCEBFE] cursor-pointer"
          >
            Filtreleri Temizle
          </button>
        </div>
      ) : (
        <div ref={firstCardRef} className="grid grid-cols-1 gap-4 sm:gap-5 scroll-mt-20">
          {visibleCards.map((card, index) => {
            const meta = CATEGORY_META[card.category];
            const CatIcon = meta.icon;

            return (
              <article
                key={card.id}
                className={`group relative rounded-2xl border bg-white overflow-hidden transition-all duration-200 hover:shadow-[0_14px_30px_-18px_rgba(15,35,58,0.18)] ${
                  card.isRedFlagCard
                    ? 'border-[#FECACA]'
                    : 'border-[#DCE7F3] hover:border-[#BBD6F7]'
                }`}
              >
                {/* Left Color-Coded Accent Strip */}
                <div
                  className={`absolute inset-y-0 left-0 w-1 ${meta.accentBar}`}
                  aria-hidden="true"
                />

                <div className="pl-5 pr-4 sm:pl-7 sm:pr-6 py-5 sm:py-6 space-y-4 sm:space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E6EFF8]">
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {card.isRedFlagCard ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#991B1B] text-white font-semibold">
                            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                            Kırmızı Bayraklar · Güvenlik Rehberi
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border font-semibold ${meta.badgeClass}`}
                          >
                            <CatIcon className="w-3.5 h-3.5" aria-hidden="true" />
                            {card.category}
                          </span>
                        )}
                      </div>
                      <h2 className="text-base sm:text-lg font-semibold tracking-tight text-[#0F233A]">
                        {card.title}
                      </h2>
                    </div>

                    <span className="font-mono tabular-nums text-[11px] font-medium px-2 py-0.5 rounded-md bg-[#F7FBFF] border border-[#E6EFF8] text-[#688099] shrink-0">
                      #{String(index + 1).padStart(2, '0')}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5 items-stretch">
                    {/* Left Column: Concept Summary */}
                    <div className="p-4 rounded-xl bg-[#FAFBFD] border border-[#E6EFF8] space-y-2">
                      <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#455D75]">
                        <BookOpen className="w-3.5 h-3.5 text-[#688099]" aria-hidden="true" />
                        Kısa Özet
                      </h3>
                      <p className="text-sm text-[#0F233A] leading-relaxed">
                        {card.shortSummary}
                      </p>
                    </div>

                    {/* Right Column: Actionable Daily Takeaway Callout */}
                    <div
                      className={`p-4 rounded-xl border space-y-2 ${meta.calloutClass}`}
                    >
                      <h3
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold ${meta.calloutTitleClass}`}
                      >
                        <Lightbulb className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        Günlük Hayatta Ne İşe Yarar?
                      </h3>
                      <p className="text-sm text-[#0F233A] leading-relaxed">
                        {card.dailyApplication}
                      </p>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
});
