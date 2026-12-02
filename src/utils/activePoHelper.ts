import { PurchaseOrder } from '../types';

export const ACTIVE_PO_STATUSES: ReadonlySet<PurchaseOrder['status']> = new Set([
  'Draft',
  'Diajukan',
  'Diproses',
  'Dikirim'
]);

export interface ActivePoItemEntry {
  poId: string;
  poNumber: string;
  status: PurchaseOrder['status'];
  date: string;
  supplierName: string;
  qtyBesar: number;
  satuanBesar: string;
  qtyKecil: number;
  satuanKecil: string;
}

export interface MedicineActivePoInfo {
  entries: ActivePoItemEntry[];
  totalQtyBesar: number;
  totalQtyKecil: number;
  primarySatuanBesar: string;
  primarySatuanKecil: string;
  poCount: number;
  latest: ActivePoItemEntry;
}

export interface ActivePoLookupIndex {
  byId: Map<string, MedicineActivePoInfo>;
  byName: Map<string, MedicineActivePoInfo>;
}

export function isActivePurchaseOrderStatus(status?: PurchaseOrder['status']): boolean {
  if (!status) return false;
  return ACTIVE_PO_STATUSES.has(status);
}

function appendEntry(map: Map<string, MedicineActivePoInfo>, key: string, entry: ActivePoItemEntry) {
  if (!key) return;
  const existing = map.get(key);
  if (!existing) {
    map.set(key, {
      entries: [entry],
      totalQtyBesar: entry.qtyBesar,
      totalQtyKecil: entry.qtyKecil,
      primarySatuanBesar: entry.satuanBesar,
      primarySatuanKecil: entry.satuanKecil,
      poCount: 1,
      latest: entry
    });
    return;
  }

  // Avoid duplicate aggregation for the same PO + same key
  const uniquePoIds = new Set(existing.entries.map((e) => e.poId));
  existing.entries.push(entry);
  existing.totalQtyBesar += entry.qtyBesar;
  existing.totalQtyKecil += entry.qtyKecil;
  uniquePoIds.add(entry.poId);
  existing.poCount = uniquePoIds.size;
  if ((entry.date || '') >= (existing.latest.date || '')) {
    existing.latest = entry;
  }
}

export function buildActivePoByMedicineMap(
  purchaseOrders: PurchaseOrder[] = [],
  excludePoId?: string | null
): ActivePoLookupIndex {
  const byId = new Map<string, MedicineActivePoInfo>();
  const byName = new Map<string, MedicineActivePoInfo>();

  for (const po of purchaseOrders) {
    if (!po || !isActivePurchaseOrderStatus(po.status)) continue;
    if (excludePoId && po.id === excludePoId) continue;

    for (const it of po.items || []) {
      const qtyBesar = Math.max(0, Number(it.qtyBesar) || 0);
      const qtyKecil = Math.max(0, Number(it.qtyKecil) || 0);
      if (qtyBesar <= 0 && qtyKecil <= 0) continue;

      const entry: ActivePoItemEntry = {
        poId: po.id,
        poNumber: po.poNumber || po.id,
        status: po.status,
        date: po.date || '',
        supplierName: po.supplierName || 'PBF',
        qtyBesar,
        satuanBesar: it.satuanBesar || 'Box',
        qtyKecil,
        satuanKecil: it.satuanKecil || 'pcs'
      };

      const cleanId = String(it.medicineId || '').trim();
      const cleanName = String(it.name || '').trim().toLowerCase();
      if (cleanId) appendEntry(byId, cleanId, entry);
      if (cleanName) appendEntry(byName, cleanName, entry);
    }
  }

  return { byId, byName };
}

export function lookupMedicineActivePo(
  index: ActivePoLookupIndex,
  medicineId?: string,
  medicineName?: string
): MedicineActivePoInfo | undefined {
  const cleanId = String(medicineId || '').trim();
  if (cleanId) {
    const byIdMatch = index.byId.get(cleanId);
    if (byIdMatch) return byIdMatch;
  }
  const cleanName = String(medicineName || '').trim().toLowerCase();
  if (cleanName) {
    return index.byName.get(cleanName);
  }
  return undefined;
}

export function formatActivePoTooltip(info: MedicineActivePoInfo): string {
  const header = `Obat ini sudah masuk dalam ${info.poCount} Pesanan Pembelian (PO) aktif:`;
  const lines = info.entries.map(
    (e) =>
      `• ${e.poNumber} (${e.status}) · ${e.supplierName} · +${e.qtyBesar} ${e.satuanBesar} (${e.qtyKecil} ${e.satuanKecil}) · Tgl ${e.date || '-'}`
  );
  return `${header}\n${lines.join('\n')}`;
}
