import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw, RotateCcw, ShieldAlert, Sparkles } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  isChunkUpdateError: boolean;
}

function detectsChunkUpdateError(error: Error): boolean {
  const msg = `${error.name} ${error.message}`.toLowerCase();
  return (
    msg.includes('dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('chunkloaderror') ||
    msg.includes('loading chunk')
  );
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, isChunkUpdateError: false };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      isChunkUpdateError: detectsChunkUpdateError(error),
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // SECURITY: never emit raw runtime errors or component stacks in production
    if (import.meta.env.DEV) {
      console.error('ReflüRehber ErrorBoundary:', error, info.componentStack);
    }
  }

  handleRetry = () => {
    this.setState({ hasError: false, isChunkUpdateError: false });
  };

  render() {
    if (this.state.hasError) {
      const { isChunkUpdateError } = this.state;

      return (
        <div className="min-h-dvh bg-[#F4F8FC] flex items-center justify-center p-4 sm:p-6">
          <div className="animate-modal-enter max-w-md w-full bg-white border border-[#DCE7F3] rounded-2xl shadow-[0_24px_56px_-18px_rgba(15,35,58,0.16)] overflow-hidden">
            <div
              className="h-1.5 w-full bg-gradient-to-r from-[#1D6FD6] via-[#3B82F6] to-[#0EA5E9]"
              aria-hidden="true"
            />
            <div className="p-6 sm:p-8 space-y-5 text-center">
              <div className="relative w-14 h-14 mx-auto flex items-center justify-center">
                <div
                  className="absolute inset-0 rounded-2xl bg-[#EBF4FF] rotate-6"
                  aria-hidden="true"
                />
                <div className="relative w-14 h-14 rounded-2xl bg-[#F0F7FF] border border-[#CBE0FA] text-[#1D6FD6] flex items-center justify-center">
                  {isChunkUpdateError ? (
                    <Sparkles className="w-6 h-6" aria-hidden="true" />
                  ) : (
                    <ShieldAlert className="w-6 h-6" aria-hidden="true" />
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-[#155CC0]">
                  {isChunkUpdateError ? 'Yeni Sürüm Hazır' : 'ReflüRehber Güvenli Kurtarma'}
                </p>
                <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-[#0F233A]">
                  {isChunkUpdateError
                    ? 'Uygulama yeni sürüme güncellendi'
                    : 'Geçici bir görünüm veya bağlantı kesintisi oluştu'}
                </h1>
                <p className="text-sm text-[#455D75] leading-relaxed">
                  {isChunkUpdateError
                    ? 'En güncel arayüz ve güvenlik iyileştirmelerini yüklemek için sayfayı yenilemeniz yeterli. Hesabınızdaki kayıtlarınız güvende.'
                    : 'İşlem geçici bir ağ, tarayıcı eklentisi veya oturum yenileme nedeniyle durdu. Kayıtlarınız etkilenmedi — tekrar deneyebilir veya sayfayı yenileyebilirsiniz.'}
                </p>
              </div>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
                {!isChunkUpdateError && (
                  <button
                    type="button"
                    onClick={this.handleRetry}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-11 px-4 py-2.5 rounded-xl border border-[#DCE7F3] bg-white text-sm font-medium text-[#0F233A] hover:bg-[#F4F8FC] transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4 text-[#1D6FD6]" aria-hidden="true" />
                    Tekrar Dene
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-11 px-5 py-2.5 rounded-xl bg-[#1D6FD6] text-white text-sm font-medium hover:bg-[#1659B3] shadow-xs transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" aria-hidden="true" />
                  Sayfayı Yenile
                </button>
              </div>

              <p className="text-[11px] text-[#688099] pt-2 border-t border-[#E6EFF8]">
                Tarayıcıda sağlık verisi saklanmaz · Kişisel kayıtlarınız yalnızca hesabınızda tutulur.
              </p>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
