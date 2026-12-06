/**
 * Utilitas pengurutan kronologis (Terbaru -> Terlama) berdasarkan tanggal/bulan/tahun dan jam transaksi.
 * Mendukung format lokal Indonesia (D/M/YYYY, HH.mm.ss), ISO (YYYY-MM-DD HH:mm:ss / YYYY-MM-DDTHH:mm:ssZ),
 * serta field tanggal & jam terpisah (seperti Arsip RME dan Faktur Pembelian).
 */

export interface ParsedTransactionDateTime {
  /** YYYYMMDD integer (0 bila tidak valid) — selalu menjadi kunci utama urutan agar tanggal lama tetap berada di posisinya */
  dateKey: number;
  /** Detik dalam hari (0..86399), atau -1 bila tidak memiliki komponen jam */
  timeSeconds: number;
}

const parseClockToSeconds = (raw?: string | null): number => {
  if (!raw) return -1;
  const s = String(raw).trim();
  // Match HH:mm(:ss)? or HH.mm(.ss)?
  const m = s.match(/(?:^|[\s,T])(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?/);
  if (!m) return -1;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  const ss = m[3] !== undefined ? Number(m[3]) : 0;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59 || ss < 0 || ss > 59) return -1;
  return hh * 3600 + mm * 60 + ss;
};

export const parseTransactionDateTime = (
  rawDate?: string | null,
  rawTime?: string | null
): ParsedTransactionDateTime => {
  const s = String(rawDate || '').trim();
  let dateKey = 0;
  let timeSeconds = -1;

  if (s) {
    // 1. ISO with explicit timezone (e.g. 2026-12-05T10:15:30.000Z or +07:00) -> convert to local clock
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
      const dt = new Date(s);
      if (!Number.isNaN(dt.getTime())) {
        dateKey = dt.getFullYear() * 10000 + (dt.getMonth() + 1) * 100 + dt.getDate();
        timeSeconds = dt.getHours() * 3600 + dt.getMinutes() * 60 + dt.getSeconds();
      }
    }

    // 2. YYYY-MM-DD or YYYY/MM/DD (with optional time)
    if (dateKey === 0) {
      const ymd = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(.*)$/);
      if (ymd) {
        const y = Number(ymd[1]);
        const mo = Number(ymd[2]);
        const d = Number(ymd[3]);
        if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
          dateKey = y * 10000 + mo * 100 + d;
          timeSeconds = parseClockToSeconds(ymd[4]);
        }
      }
    }

    // 3. Indonesian DD/MM/YYYY or D/M/YYYY or DD-MM-YYYY (with optional ", HH.mm.ss" or " HH:mm")
    if (dateKey === 0) {
      const dmy = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})(.*)$/);
      if (dmy) {
        const d = Number(dmy[1]);
        const mo = Number(dmy[2]);
        const y = Number(dmy[3]);
        if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
          dateKey = y * 10000 + mo * 100 + d;
          timeSeconds = parseClockToSeconds(dmy[4]);
        }
      }
    }

    // 4. Fallback Date.parse for unusual string formats
    if (dateKey === 0) {
      const dt = new Date(s);
      if (!Number.isNaN(dt.getTime())) {
        dateKey = dt.getFullYear() * 10000 + (dt.getMonth() + 1) * 100 + dt.getDate();
        timeSeconds = dt.getHours() * 3600 + dt.getMinutes() * 60 + dt.getSeconds();
      }
    }
  }

  // Apply separate time field (e.g. RMERecord.time) if date string did not include clock time
  if (timeSeconds < 0 && rawTime) {
    timeSeconds = parseClockToSeconds(rawTime);
  }

  return { dateKey, timeSeconds };
};

/**
 * Comparator descending (Terbaru -> Terlama):
 * 1. Bandingkan tanggal transaksi (YYYYMMDD) — tanggal terbaru selalu di atas meskipun baru diinput belakangan.
 * 2. Jika tanggal sama persis, bandingkan jam transaksi (detik dalam hari).
 * 3. Jika tanggal & jam sama persis (mis. faktur tanpa jam), gunakan tie-breaker opsional (mis. processedAt / id).
 */
export const compareTransactionDateTimeDesc = (
  a: { date?: string | null; time?: string | null; tieBreaker?: string | null },
  b: { date?: string | null; time?: string | null; tieBreaker?: string | null }
): number => {
  const pa = parseTransactionDateTime(a.date, a.time);
  const pb = parseTransactionDateTime(b.date, b.time);

  if (pb.dateKey !== pa.dateKey) {
    return pb.dateKey - pa.dateKey;
  }

  if (pb.timeSeconds !== pa.timeSeconds) {
    return pb.timeSeconds - pa.timeSeconds;
  }

  const ta = String(a.tieBreaker || '');
  const tb = String(b.tieBreaker || '');
  if (tb !== ta) {
    return tb.localeCompare(ta, undefined, { numeric: true });
  }
  return 0;
};
