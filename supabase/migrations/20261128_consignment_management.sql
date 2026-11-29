-- ============================================================================
-- MIGRASI MODUL PENGELOLAAN PRODUK KONSINYASI (LATISHA ENTERPRISE)
-- Sifat: 100% NON-DESTRUCTIVE, ADITIF & IDEMPOTENT (Aman dijalankan berulang)
-- Jalankan pada SQL Editor di Dashboard Supabase Anda
-- ============================================================================

-- 1. Penambahan kolom kepemilikan & penitip opsional pada tabel `master_obat`
--    Seluruh produk eksisting otomatis bertipe 'MILIK_SENDIRI' (perilaku default tetap identik)
ALTER TABLE public.master_obat
  ADD COLUMN IF NOT EXISTS tipe_kepemilikan TEXT NOT NULL DEFAULT 'MILIK_SENDIRI',
  ADD COLUMN IF NOT EXISTS penitip_id TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS penitip_nama TEXT DEFAULT '',
  ADD COLUMN IF NOT EXISTS penitip_tipe TEXT DEFAULT 'SUPPLIER',
  ADD COLUMN IF NOT EXISTS harga_setor_konsinyasi NUMERIC DEFAULT 0,
  ADD COLUMN IF NOT EXISTS komisi_persen_konsinyasi NUMERIC DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_master_obat_tipe_kepemilikan'
  ) THEN
    ALTER TABLE public.master_obat
      ADD CONSTRAINT chk_master_obat_tipe_kepemilikan
      CHECK (tipe_kepemilikan IN ('MILIK_SENDIRI', 'KONSINYASI'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_master_obat_tipe_kepemilikan
  ON public.master_obat (tipe_kepemilikan);

CREATE INDEX IF NOT EXISTS idx_master_obat_penitip_id
  ON public.master_obat (penitip_id)
  WHERE penitip_id IS NOT NULL AND penitip_id <> '';

-- 2. Tabel Nota Penerimaan Barang Titipan (`konsinyasi_penerimaan`)
CREATE TABLE IF NOT EXISTS public.konsinyasi_penerimaan (
  id TEXT PRIMARY KEY,
  nota_no TEXT NOT NULL,
  tanggal TEXT NOT NULL,
  penitip_id TEXT DEFAULT '',
  penitip_nama TEXT NOT NULL,
  penitip_tipe TEXT NOT NULL DEFAULT 'SUPPLIER',
  ketentuan_retur TEXT DEFAULT '',
  batas_retur TEXT DEFAULT '',
  catatan TEXT DEFAULT '',
  petugas TEXT DEFAULT '',
  branch_id TEXT DEFAULT 'cabang-pusat',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_qty_kecil NUMERIC NOT NULL DEFAULT 0,
  total_nilai_setor NUMERIC NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'AKTIF',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_konsinyasi_penerimaan_tanggal
  ON public.konsinyasi_penerimaan (tanggal DESC);
CREATE INDEX IF NOT EXISTS idx_konsinyasi_penerimaan_penitip
  ON public.konsinyasi_penerimaan (penitip_id, penitip_nama);

ALTER TABLE public.konsinyasi_penerimaan ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "latisha_farma_access_konsinyasi_penerimaan" ON public.konsinyasi_penerimaan;
CREATE POLICY "latisha_farma_access_konsinyasi_penerimaan"
  ON public.konsinyasi_penerimaan
  FOR ALL USING (true) WITH CHECK (true);

-- 3. Tabel Ledger Kewajiban / Penjualan Konsinyasi (`konsinyasi_penjualan_ledger`)
--    Terisi otomatis saat item berstatus KONSINYASI terjual di POS Kasir Multi-Tier
CREATE TABLE IF NOT EXISTS public.konsinyasi_penjualan_ledger (
  id TEXT PRIMARY KEY,
  transaction_id TEXT NOT NULL,
  transaction_date TEXT NOT NULL,
  customer_name TEXT DEFAULT '',
  medicine_id TEXT NOT NULL,
  medicine_name TEXT NOT NULL,
  penitip_id TEXT DEFAULT '',
  penitip_nama TEXT NOT NULL,
  qty NUMERIC NOT NULL DEFAULT 0,
  unit TEXT DEFAULT '',
  batch_no TEXT DEFAULT '',
  exp_date TEXT DEFAULT '',
  sell_price_unit NUMERIC NOT NULL DEFAULT 0,
  gross_sale_total NUMERIC NOT NULL DEFAULT 0,
  setor_unit NUMERIC NOT NULL DEFAULT 0,
  setor_total NUMERIC NOT NULL DEFAULT 0,
  commission_total NUMERIC NOT NULL DEFAULT 0,
  payment_status TEXT NOT NULL DEFAULT 'Belum Lunas',
  paid_amount NUMERIC NOT NULL DEFAULT 0,
  remaining_amount NUMERIC NOT NULL DEFAULT 0,
  settlement_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  status_transaksi TEXT NOT NULL DEFAULT 'AKTIF',
  branch_id TEXT DEFAULT 'cabang-pusat',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_konsinyasi_ledger_trx
  ON public.konsinyasi_penjualan_ledger (transaction_id);
CREATE INDEX IF NOT EXISTS idx_konsinyasi_ledger_penitip
  ON public.konsinyasi_penjualan_ledger (penitip_id, penitip_nama);
CREATE INDEX IF NOT EXISTS idx_konsinyasi_ledger_status
  ON public.konsinyasi_penjualan_ledger (payment_status);

ALTER TABLE public.konsinyasi_penjualan_ledger ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "latisha_farma_access_konsinyasi_penjualan_ledger" ON public.konsinyasi_penjualan_ledger;
CREATE POLICY "latisha_farma_access_konsinyasi_penjualan_ledger"
  ON public.konsinyasi_penjualan_ledger
  FOR ALL USING (true) WITH CHECK (true);

-- 4. Tabel Riwayat Pelunasan ke Penitip (`konsinyasi_pelunasan`)
CREATE TABLE IF NOT EXISTS public.konsinyasi_pelunasan (
  id TEXT PRIMARY KEY,
  settlement_no TEXT NOT NULL,
  payment_date TEXT NOT NULL,
  penitip_id TEXT DEFAULT '',
  penitip_nama TEXT NOT NULL,
  amount NUMERIC NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'Transfer Bank',
  reference_no TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  ledger_entry_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  petugas TEXT DEFAULT '',
  branch_id TEXT DEFAULT 'cabang-pusat',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_konsinyasi_pelunasan_date
  ON public.konsinyasi_pelunasan (payment_date DESC);
CREATE INDEX IF NOT EXISTS idx_konsinyasi_pelunasan_penitip
  ON public.konsinyasi_pelunasan (penitip_id, penitip_nama);

ALTER TABLE public.konsinyasi_pelunasan ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "latisha_farma_access_konsinyasi_pelunasan" ON public.konsinyasi_pelunasan;
CREATE POLICY "latisha_farma_access_konsinyasi_pelunasan"
  ON public.konsinyasi_pelunasan
  FOR ALL USING (true) WITH CHECK (true);

-- 5. Tabel Retur Konsinyasi (`konsinyasi_retur`)
CREATE TABLE IF NOT EXISTS public.konsinyasi_retur (
  id TEXT PRIMARY KEY,
  return_no TEXT NOT NULL,
  tanggal TEXT NOT NULL,
  waktu TEXT DEFAULT '',
  penitip_id TEXT DEFAULT '',
  penitip_nama TEXT NOT NULL,
  receipt_id TEXT DEFAULT '',
  receipt_no TEXT DEFAULT '',
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_qty_kecil NUMERIC NOT NULL DEFAULT 0,
  total_nilai_setor NUMERIC NOT NULL DEFAULT 0,
  reason TEXT DEFAULT '',
  petugas TEXT DEFAULT '',
  branch_id TEXT DEFAULT 'cabang-pusat',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_konsinyasi_retur_tanggal
  ON public.konsinyasi_retur (tanggal DESC);
CREATE INDEX IF NOT EXISTS idx_konsinyasi_retur_penitip
  ON public.konsinyasi_retur (penitip_id, penitip_nama);

ALTER TABLE public.konsinyasi_retur ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "latisha_farma_access_konsinyasi_retur" ON public.konsinyasi_retur;
CREATE POLICY "latisha_farma_access_konsinyasi_retur"
  ON public.konsinyasi_retur
  FOR ALL USING (true) WITH CHECK (true);
