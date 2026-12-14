import { memo, useCallback } from 'react';
import { Download, ShieldCheck } from 'lucide-react';
import type { AppPersistedState } from '../types/reflux';
import { exportStateAsJson } from '../utils/storage';
import { useToast } from './ToastProvider';

interface DataBackupNoticeProps {
  state: AppPersistedState;
  onOpenPrivacyPolicy?: () => void;
}

export const DataBackupNotice = memo(function DataBackupNotice({
  state,
  onOpenPrivacyPolicy,
}: DataBackupNoticeProps) {
  const { notify } = useToast();
  const logCount = state.logs.length;
  const assessmentCount = state.assessments.length;

  const handleDownload = useCallback(() => {
    const filename = exportStateAsJson(state);
    notify({
      title: 'Şifrelenmemiş JSON yedeği indirildi',
      description: `${filename} bilgisayarınıza kaydedildi. Dosya düz metin olduğundan güvenli bir yerde saklamanız önerilir.`,
      variant: 'success',
      durationMs: 5200,
    });
  }, [state, notify]);

  return (
    <aside
      aria-label="Veri gizliliği politikası ve yerel JSON yedekleme"
      className="no-print bg-white border border-[#DCE7F3] rounded-2xl px-4 sm:px-5 py-3.5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 shadow-[0_6px_18px_-14px_rgba(15,35,58,0.16)]"
    >
      <div className="flex items-start gap-3 min-w-0">
        <div className="w-9 h-9 rounded-xl bg-[#EBF4FF] border border-[#CBE0FA] text-[#1D6FD6] flex items-center justify-center shrink-0 mt-0.5">
          <ShieldCheck className="w-4 h-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-semibold text-[#0F233A]">
              Yerel JSON Yedekleme
            </p>
            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#F0F6FC] border border-[#DCE7F3] font-mono tabular-nums text-[11px] font-medium text-[#155CC0]">
              {logCount} kayıt · {assessmentCount} tarama
            </span>
          </div>
          <p className="text-xs text-[#455D75] leading-relaxed">
            {onOpenPrivacyPolicy ? (
              <button
                type="button"
                onClick={onOpenPrivacyPolicy}
                className="font-semibold text-[#155CC0] underline underline-offset-2 hover:text-[#1D6FD6] cursor-pointer"
              >
                Gizlilik politikamız
              </button>
            ) : (
              <span className="font-medium text-[#0F233A]">Gizlilik politikamız</span>
            )}{' '}
            gereği veriler tarayıcıda saklanmaz. Tüm kayıtlarınızı cihazınıza{' '}
            <span className="font-medium text-[#0F233A]">şifrelenmemiş JSON</span> olarak
            indirebilirsiniz; dosyayı güvendiğiniz cihazda saklamanız önerilir.
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={handleDownload}
        className="inline-flex items-center justify-center gap-2 min-h-10 px-4 py-2 rounded-xl border border-[#C6D9ED] bg-[#F7FBFF] text-xs font-semibold text-[#155CC0] hover:bg-[#EBF4FF] hover:border-[#1D6FD6] transition-all whitespace-nowrap shrink-0 self-start sm:self-center cursor-pointer"
      >
        <Download className="w-4 h-4 text-[#1D6FD6]" aria-hidden="true" />
        Verimi İndir
      </button>
    </aside>
  );
});
