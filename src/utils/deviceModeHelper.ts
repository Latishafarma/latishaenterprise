export type DeviceClass = 'phone' | 'tablet' | 'desktop';

/**
 * Mengklasifikasikan perangkat fisik pengguna secara akurat:
 * - 'phone'   : HP (Android Mobile, iPhone, Windows Phone, atau mode desktop-site di HP berlayar kecil sentuh)
 * - 'tablet'  : Tablet (iPad, iPadOS Safari, Android Tablet tanpa token "Mobile", perangkat sentuh berlayar >= 600px)
 * - 'desktop' : Komputer / Laptop (termasuk laptop layar sentuh dengan pointer fine / mouse / trackpad)
 */
export function detectDeviceClass(): DeviceClass {
  if (typeof window === 'undefined') return 'desktop';

  const ua = String(window.navigator?.userAgent || '');
  const maxTouchPoints = Number(window.navigator?.maxTouchPoints || 0);

  // 1. User-Agent HP eksplisit
  if (/Android.*Mobile|iPhone|iPod|Windows Phone|BlackBerry|Opera Mini|IEMobile/i.test(ua)) {
    return 'phone';
  }

  // 2. User-Agent Tablet eksplisit (iPad, iPadOS, Android Tablet tanpa token "Mobile")
  if (
    /iPad|Tablet|PlayBook|Silk|Kindle/i.test(ua) ||
    (/Macintosh/i.test(ua) && maxTouchPoints > 1) ||
    (/Android/i.test(ua) && !/Mobile/i.test(ua))
  ) {
    return 'tablet';
  }

  // 3. Deteksi pointer & dimensi layar fisik (menangani mode "Situs Desktop" di browser HP)
  const hasCoarsePointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false;
  const hasFinePointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: fine)').matches
      : false;

  if (!hasFinePointer && (hasCoarsePointer || maxTouchPoints > 0)) {
    const sw = Number(window.screen?.width || 0);
    const sh = Number(window.screen?.height || 0);
    const screenShortEdge = sw > 0 && sh > 0 ? Math.min(sw, sh) : 0;
    const viewportShortEdge = Math.min(
      window.innerWidth || 0,
      window.innerHeight || window.innerWidth || 0
    );

    if (
      (screenShortEdge > 0 && screenShortEdge < 600) ||
      (screenShortEdge === 0 && viewportShortEdge > 0 && viewportShortEdge < 600)
    ) {
      return 'phone';
    }
    return 'tablet';
  }

  return 'desktop';
}

export function isPhoneDevice(): boolean {
  return detectDeviceClass() === 'phone';
}

export function isTabletOrDesktopDevice(): boolean {
  return detectDeviceClass() !== 'phone';
}

/**
 * Membersihkan parameter URL mode mobile (?view=mobile-staff) bila dibuka di Tablet/Komputer
 * agar sesi browser komputer tidak terjebak pada tampilan mobile akibat URL lama.
 */
export function stripStaleMobileUrlParamOnTabletOrDesktop(): void {
  if (typeof window === 'undefined') return;
  if (isPhoneDevice()) return;
  try {
    const url = new URL(window.location.href);
    const viewParam = (url.searchParams.get('view') || '').toLowerCase();
    if (
      viewParam === 'mobile-staff' ||
      viewParam === 'mobile-lapangan' ||
      viewParam === 'mobile'
    ) {
      url.searchParams.delete('view');
      window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    }
  } catch {}
}
