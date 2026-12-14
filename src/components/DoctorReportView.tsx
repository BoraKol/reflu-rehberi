import { memo, useCallback, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileText,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import { MIN_SAMPLE_SIZE } from '../engine/correlationEngine';
import { useDoctorReportAnalytics } from '../hooks/useWorkerAnalytics';
import { getTodayLocalDateStr } from '../lib/time';
import type {
  AppPersistedState,
  AssessmentRecord,
  RefluxLogEntry,
} from '../types/reflux';
import { DataBackupNotice } from './DataBackupNotice';
import { useToast } from './ToastProvider';
import { PageHeader } from './ui/PageHeader';

const PROFILE_META: Record<
  AssessmentRecord['profileType'],
  { label: string; badgeClass: string; desc: string }
> = {
  LPR_DOMINANT: {
    label: 'Sessiz Reflü (LPR) Ağırlıklı',
    badgeClass: 'bg-[#EBF4FF] text-[#155CC0] border-[#BBD6F7]',
    desc: 'Boğaz ve ses ekseni öne çıkıyor',
  },
  MIXED: {
    label: 'Karma (GERD + LPR)',
    badgeClass: 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]',
    desc: 'Hem mide hem boğaz ekseninde yük',
  },
  GERD_DOMINANT: {
    label: 'Klasik Reflü (GERD) Ağırlıklı',
    badgeClass: 'bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]',
    desc: 'Mide yanması / ekşime ekseni öne çıkıyor',
  },
  LOW_SYMPTOM: {
    label: 'Düşük Belirti Düzeyi',
    badgeClass: 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]',
    desc: 'Her iki eksende eşik altı seyir',
  },
};

const INITIAL_REPORT_PATTERN_LIMIT = 20;
const REPORT_PATTERN_STEP = 25;
const INITIAL_RED_FLAG_LIMIT = 15;
const RED_FLAG_STEP = 20;

interface DoctorReportViewProps {
  state: AppPersistedState;
  onOpenPrivacyPolicy?: () => void;
}

function SectionHeading({ number, title, subtitle }: { number: number; title: string; subtitle?: string }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="w-6 h-6 rounded-lg bg-[#EBF4FF] border border-[#CBE0FA] text-[#155CC0] font-mono text-xs font-bold flex items-center justify-center shrink-0"
        >
          {number}
        </span>
        <h3 className="text-xs sm:text-sm font-bold text-[#0F233A] tracking-tight">
          {title}
        </h3>
      </div>
      {subtitle && <span className="text-[11px] text-[#688099]">{subtitle}</span>}
    </div>
  );
}

export const DoctorReportView = memo(function DoctorReportView({
  state,
  onOpenPrivacyPolicy,
}: DoctorReportViewProps) {
  const { notify } = useToast();
  const { logs, assessments } = state;
  const [patternLimit, setPatternLimit] = useState(INITIAL_REPORT_PATTERN_LIMIT);
  const [redFlagLimit, setRedFlagLimit] = useState(INITIAL_RED_FLAG_LIMIT);

  const latestAssessment: AssessmentRecord | null = assessments[0] ?? null;

  const { data: reportAnalytics } = useDoctorReportAnalytics(logs);
  const {
    observedPatterns,
    sleepGap,
    symptomBreakdown,
    redFlagLogs,
    dateRangeLabel,
  } = reportAnalytics;

  const visiblePatterns = useMemo(
    () => observedPatterns.slice(0, patternLimit),
    [observedPatterns, patternLimit]
  );

  const visibleRedFlags = useMemo(
    () => redFlagLogs.slice(0, redFlagLimit),
    [redFlagLogs, redFlagLimit]
  );

  const todayDisplay = useMemo(() => getTodayLocalDateStr(), []);

  const handlePrint = useCallback(() => {
    notify({
      title: 'Yazdırma penceresi açılıyor',
      description: 'Raporu A4 olarak yazdırabilir veya PDF kaydedebilirsiniz.',
      variant: 'info',
    });
    window.print();
  }, [notify]);

  const handleShowMorePatterns = useCallback(() => {
    setPatternLimit((prev) => prev + REPORT_PATTERN_STEP);
  }, []);

  const handleShowMoreRedFlags = useCallback(() => {
    setRedFlagLimit((prev) => prev + RED_FLAG_STEP);
  }, []);

  const rsiPct = latestAssessment ? Math.min(100, Math.round((latestAssessment.rsiTotal / 45) * 100)) : 0;
  const rsiHigh = Boolean(latestAssessment && latestAssessment.rsiTotal > 13);
  const gerdPct = latestAssessment ? Math.min(100, Math.round((latestAssessment.gerdqBurdenScore / 18) * 100)) : 0;
  const gerdHigh = Boolean(latestAssessment && latestAssessment.gerdqBurdenScore >= 6);
  const profileInfo = latestAssessment ? PROFILE_META[latestAssessment.profileType] : null;

  return (
    <div className="space-y-6">
      {/* Screen-only action bar */}
      <PageHeader
        className="no-print"
        kicker="Tek Sayfalık A4 Yazdırılabilir Kişisel Gözlem Özeti"
        title="Doktor Raporu"
        actions={
          <button
            type="button"
            onClick={handlePrint}
            className="inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-xl bg-[#1D6FD6] text-white text-sm font-medium hover:bg-[#1659B3] shadow-xs transition-colors whitespace-nowrap cursor-pointer w-full sm:w-auto"
          >
            <Printer className="w-4 h-4" aria-hidden="true" />
            A4 Yazdır / PDF Kaydet
          </button>
        }
      />

      {/* Screen-only privacy policy & unencrypted local JSON backup control */}
      <DataBackupNotice
        state={state}
        onOpenPrivacyPolicy={onOpenPrivacyPolicy}
      />

      {/* PRINTABLE A4 SHEET */}
      <article
        aria-label="Kişisel gözlem özeti"
        className="print-report-sheet bg-white border border-[#DCE7F3] rounded-2xl overflow-hidden shadow-[0_14px_34px_-22px_rgba(15,35,58,0.18)]"
      >
        {/* Top Clinical Accent Ribbon */}
        <div
          className="h-1.5 w-full bg-gradient-to-r from-[#1D6FD6] via-[#3B82F6] to-[#0EA5E9]"
          aria-hidden="true"
        />

        <div className="p-5 sm:p-7 lg:p-8 space-y-7">
          {/* Header */}
          <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-[#DCE7F3]">
            <div className="space-y-1.5">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#EBF4FF] border border-[#CBE0FA] text-[11px] font-semibold text-[#155CC0]">
                <FileText className="w-3.5 h-3.5" aria-hidden="true" />
                ReflüRehber · Kişisel Günlük Gözlem Özeti
              </div>
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-[#0F233A]">
                Kişisel Öğün ve Belirti Takip Özeti
              </h2>
            </div>

            <div className="flex flex-wrap sm:flex-col items-start sm:items-end gap-1.5 text-xs font-mono tabular-nums">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#F7FBFF] border border-[#E2EEF9] text-[#0F233A]">
                <Calendar className="w-3.5 h-3.5 text-[#1D6FD6]" aria-hidden="true" />
                {todayDisplay}
              </span>
              <span className="text-[#455D75]">
                Aralık: <strong className="text-[#0F233A]">{dateRangeLabel}</strong>
              </span>
              <span className="text-[#455D75]">
                Toplam Kayıt: <strong className="text-[#0F233A]">{logs.length}</strong>
              </span>
            </div>
          </header>

          {/* 1. Clinical Screening Scores */}
          <section className="space-y-3.5">
            <SectionHeading
              number={1}
              title="Belirti Değerlendirme Özeti (Sessiz Reflü & Klasik Reflü)"
              subtitle={latestAssessment ? `Son değerlendirme: ${latestAssessment.dateStr}` : undefined}
            />

            {latestAssessment && profileInfo ? (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 text-xs">
                {/* RSI Card with Threshold Gauge */}
                <div className="p-4 rounded-xl bg-[#F7FBFF] border border-[#DCE7F3] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[#455D75]">RSI Puanı (LPR)</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                        rsiHigh
                          ? 'bg-[#FFFBEB] text-[#B45309] border-[#FDE68A]'
                          : 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
                      }`}
                    >
                      {rsiHigh ? 'Eşik Üstü (>13)' : 'Eşik Altı (≤13)'}
                    </span>
                  </div>
                  <p className="font-mono tabular-nums text-2xl font-bold text-[#0F233A]">
                    {latestAssessment.rsiTotal}
                    <span className="text-sm font-medium text-[#688099]"> / 45</span>
                  </p>
                  <div className="relative h-2 w-full rounded-full bg-[#E2EEF9] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        rsiHigh ? 'bg-[#D97706]' : 'bg-[#10B981]'
                      }`}
                      style={{ width: `${Math.max(4, rsiPct)}%` }}
                    />
                    {/* Threshold marker at 13/45 (~29%) */}
                    <span
                      title="RSI >13 eşik çizgisi"
                      className="absolute top-0 bottom-0 w-0.5 bg-[#0F233A]/40"
                      style={{ left: '29%' }}
                    />
                  </div>
                  <p className="text-[11px] text-[#688099]">
                    Referans eşik: &gt;13 puan · Boğaz/LPR ekseni
                  </p>
                </div>

                {/* GERD Burden Card with Gauge */}
                <div className="p-4 rounded-xl bg-[#F7FBFF] border border-[#DCE7F3] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[#455D75]">Haftalık GERD Yükü</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                        gerdHigh
                          ? 'bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]'
                          : 'bg-[#ECFDF5] text-[#047857] border-[#A7F3D0]'
                      }`}
                    >
                      {gerdHigh ? 'Belirgin Sıklık' : 'Düşük Sıklık'}
                    </span>
                  </div>
                  <p className="font-mono tabular-nums text-2xl font-bold text-[#0F233A]">
                    {latestAssessment.gerdqBurdenScore}
                    <span className="text-sm font-medium text-[#688099]"> / 18</span>
                  </p>
                  <div className="h-2 w-full rounded-full bg-[#E2EEF9] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        gerdHigh ? 'bg-[#EA580C]' : 'bg-[#1D6FD6]'
                      }`}
                      style={{ width: `${Math.max(latestAssessment.gerdqBurdenScore > 0 ? 6 : 0, gerdPct)}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-[#688099] font-mono tabular-nums">
                    Yutma güçlüğü (RSI #4): <strong className="text-[#0F233A]">{latestAssessment.rsiSwallowingScore}/5</strong>
                  </p>
                </div>

                {/* Dominant Profile Card */}
                <div className="p-4 rounded-xl bg-[#F7FBFF] border border-[#DCE7F3] flex flex-col justify-between gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-[#455D75]">Öne Çıkan Belirti Profili</span>
                    <Activity className="w-4 h-4 text-[#1D6FD6]" aria-hidden="true" />
                  </div>
                  <div className="space-y-1.5">
                    <span
                      className={`inline-flex items-center px-2.5 py-1 rounded-lg border text-xs font-semibold ${profileInfo.badgeClass}`}
                    >
                      {profileInfo.label}
                    </span>
                    <p className="text-[11px] text-[#455D75]">{profileInfo.desc}</p>
                  </div>
                  <p className="text-[11px] text-[#688099] font-mono tabular-nums">
                    Tamamlanan değerlendirme: {assessments.length}
                  </p>
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-[#F7FBFF] border border-dashed border-[#C6D9ED] flex items-center gap-3 text-xs text-[#455D75]">
                <ClipboardList className="w-4 h-4 text-[#1D6FD6] shrink-0" aria-hidden="true" />
                <span>Henüz tamamlanmış RSI / GERD taraması bulunmamaktadır.</span>
              </div>
            )}
          </section>

          {/* 2. GERD vs LPR Symptom Breakdown & 3. Sleep Interval */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <section className="space-y-3">
              <SectionHeading number={2} title="GERD ve LPR Belirti Dağılımı" />

              {symptomBreakdown.length === 0 ? (
                <div className="p-4 rounded-xl bg-[#F7FBFF] border border-[#DCE7F3] flex items-start gap-3 text-xs text-[#455D75] min-h-[126px]">
                  <div className="w-8 h-8 rounded-lg bg-white border border-[#DCE7F3] text-[#1D6FD6] flex items-center justify-center shrink-0">
                    <Activity className="w-4 h-4" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <p className="font-semibold text-[#0F233A]">Günlükte kayıtlı belirti yok</p>
                    <p className="text-[#688099] leading-relaxed">
                      Hızlı Kayıt bölümünden öğün ve belirti notu eklediğinizde GERD/LPR dağılım tablosu burada otomatik oluşur.
                    </p>
                  </div>
                </div>
              ) : (
                <div className="p-3.5 rounded-xl bg-[#F7FBFF] border border-[#DCE7F3] overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#C6D9ED] text-[#688099]">
                        <th className="py-1.5 pr-2 font-semibold">Belirti</th>
                        <th className="py-1.5 px-2 font-semibold">Eksen</th>
                        <th className="py-1.5 px-2 font-semibold text-right">Sıklık</th>
                        <th className="py-1.5 pl-2 font-semibold text-right">Ort. Şiddet</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6EFF8]">
                      {symptomBreakdown.map((row) => (
                        <tr key={row.code}>
                          <td className="py-2 pr-2 text-[#0F233A] font-medium">
                            {row.meta.shortLabel}
                          </td>
                          <td className="py-2 px-2">
                            <span
                              className={`inline-flex px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                row.meta.axis === 'LPR'
                                  ? 'bg-[#EBF4FF] text-[#155CC0]'
                                  : 'bg-[#FFFBEB] text-[#B45309]'
                              }`}
                            >
                              {row.meta.axis}
                            </span>
                          </td>
                          <td className="py-2 px-2 text-right font-mono tabular-nums font-semibold text-[#0F233A]">
                            {row.count}
                          </td>
                          <td className="py-2 pl-2 text-right font-mono tabular-nums text-[#0F233A]">
                            {row.avgSeverity} / 5
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="space-y-3">
              <SectionHeading number={3} title="Ortalama Yemek–Uyku Aralığı" />

              <div className="p-4 rounded-xl bg-[#F7FBFF] border border-[#DCE7F3] space-y-3 text-xs min-h-[126px] flex flex-col justify-between">
                <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#E2EEF9]">
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#455D75]">
                    <Clock className="w-3.5 h-3.5 text-[#1D6FD6]" aria-hidden="true" />
                    Genel Ortalama Aralık
                  </span>
                  <span className="font-mono tabular-nums text-sm font-bold text-[#0F233A]">
                    {sleepGap.avgMealToSleepMinutes !== null
                      ? `${Math.floor(sleepGap.avgMealToSleepMinutes / 60)} sa ${
                          sleepGap.avgMealToSleepMinutes % 60
                        } dk`
                      : 'Henüz kayıt yok'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="p-2.5 rounded-lg bg-white border border-[#FECACA]/70 space-y-1">
                    <p className="text-[11px] font-semibold text-[#B91C1C]">
                      &lt; 3 saat ({sleepGap.shortGapCount} gece)
                    </p>
                    <p className="font-mono tabular-nums font-semibold text-[#0F233A]">
                      {sleepGap.shortGapSymptomRate !== null
                        ? `%${sleepGap.shortGapSymptomRate} belirti`
                        : '—'}
                    </p>
                    {sleepGap.shortGapAvgSeverity !== null && (
                      <p className="text-[10px] text-[#688099] font-mono tabular-nums">
                        Ort. şiddet: {sleepGap.shortGapAvgSeverity}/5
                      </p>
                    )}
                  </div>

                  <div className="p-2.5 rounded-lg bg-white border border-[#A7F3D0]/80 space-y-1">
                    <p className="text-[11px] font-semibold text-[#047857]">
                      ≥ 3 saat ({sleepGap.safeGapCount} gece)
                    </p>
                    <p className="font-mono tabular-nums font-semibold text-[#0F233A]">
                      {sleepGap.safeGapSymptomRate !== null
                        ? `%${sleepGap.safeGapSymptomRate} belirti`
                        : '—'}
                    </p>
                    {sleepGap.safeGapAvgSeverity !== null && (
                      <p className="text-[10px] text-[#688099] font-mono tabular-nums">
                        Ort. şiddet: {sleepGap.safeGapAvgSeverity}/5
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* 4. Observed Personal Triggers (Strict X/Y Ratios) */}
          <section className="space-y-3">
            <SectionHeading
              number={4}
              title="Gözlemlenen Kişisel Tetikleyici Örüntüleri"
              subtitle={`Yalnızca ≥${MIN_SAMPLE_SIZE} kayıt içeren gözlemler listelenir`}
            />

            {observedPatterns.length === 0 ? (
              <div className="p-4 rounded-xl bg-[#F7FBFF] border border-[#DCE7F3] text-xs text-[#688099]">
                Aynı besin veya alışkanlık için henüz en az {MIN_SAMPLE_SIZE} kayda ulaşılmadığından kişisel tetikleyici örüntüsü oluşmamıştır.
              </div>
            ) : (
              <>
                <div className="p-3.5 rounded-xl bg-[#F7FBFF] border border-[#DCE7F3] overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-[#C6D9ED] text-[#688099]">
                        <th className="py-1.5 pr-3 font-semibold">Etken / Besin</th>
                        <th className="py-1.5 px-3 font-semibold text-right">
                          Belirtili / Toplam Gün
                        </th>
                        <th className="py-1.5 pl-3 font-semibold text-right">Oran</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E6EFF8]">
                      {visiblePatterns.map((p) => (
                        <tr key={p.id}>
                          <td className="py-2 pr-3 font-medium text-[#0F233A]">
                            {p.label}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-[#455D75]">
                            {p.symptomOccurrences} / {p.totalOccurrences}
                          </td>
                          <td className="py-2 pl-3 text-right">
                            <div className="inline-flex items-center justify-end gap-2">
                              <div className="hidden sm:block w-16 h-1.5 rounded-full bg-[#E2EEF9] overflow-hidden">
                                <div
                                  className={`h-full rounded-full ${
                                    p.ratioPercent >= 65
                                      ? 'bg-[#B91C1C]'
                                      : p.ratioPercent >= 35
                                        ? 'bg-[#D97706]'
                                        : 'bg-[#047857]'
                                  }`}
                                  style={{ width: `${p.ratioPercent}%` }}
                                />
                              </div>
                              <span className="font-mono tabular-nums font-semibold text-[#0F233A]">
                                %{p.ratioPercent}
                              </span>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {observedPatterns.length > patternLimit && (
                  <button
                    type="button"
                    onClick={handleShowMorePatterns}
                    className="no-print text-xs font-medium text-[#155CC0] hover:underline cursor-pointer"
                  >
                    Daha fazla örüntü göster ({observedPatterns.length - patternLimit} kaldı)
                  </button>
                )}
              </>
            )}
          </section>

          {/* 5. Logged Red Flag Events */}
          <section className="space-y-3">
            <SectionHeading
              number={5}
              title="Kaydedilen Kırmızı Bayrak (Alarm Belirtisi) Olayları"
            />
            {redFlagLogs.length === 0 ? (
              <div className="p-3.5 rounded-xl bg-[#ECFDF5]/60 border border-[#A7F3D0] flex items-center gap-2.5 text-xs text-[#047857]">
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="font-medium">
                  Kayıtlı kırmızı bayrak (alarm belirtisi) olayı bulunmamaktadır.
                </span>
              </div>
            ) : (
              <>
                <ul className="space-y-2">
                  {visibleRedFlags.map((log: RefluxLogEntry) => (
                    <li
                      key={log.id}
                      className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs space-y-1"
                    >
                      <p className="inline-flex items-center gap-1.5 font-semibold text-[#991B1B] font-mono tabular-nums">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        {log.dateStr} · {log.timeHHMM} —{' '}
                        {log.redFlag?.signals.map((s) => s.label).join(', ')}
                      </p>
                      <p className="text-[#0F233A]">{log.rawText}</p>
                    </li>
                  ))}
                </ul>
                {redFlagLogs.length > redFlagLimit && (
                  <button
                    type="button"
                    onClick={handleShowMoreRedFlags}
                    className="no-print text-xs font-medium text-[#155CC0] hover:underline cursor-pointer"
                  >
                    Daha fazla alarm olayı göster ({redFlagLogs.length - redFlagLimit} kaldı)
                  </button>
                )}
              </>
            )}
          </section>

          {/* Mandatory Non-Diagnostic Personal Summary Footer */}
          <footer className="pt-4 border-t border-[#DCE7F3] flex items-start gap-2.5 text-[11px] text-[#455D75] leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-[#1D6FD6] shrink-0 mt-0.5" aria-hidden="true" />
            <p className="font-medium text-[#0F233A]">
              Bu özet tıbbi tavsiye, tanı veya yönlendirme içermez; yalnızca sizin ReflüRehber uygulamasına kaydettiğiniz kişisel günlük notlarının düzenli dökümüdür.
            </p>
          </footer>
        </div>
      </article>
    </div>
  );
});
