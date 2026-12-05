import React, { useMemo } from 'react';
import { AlertTriangle, Layers, Plus, Trash2 } from 'lucide-react';
import { Medicine, MedicineUnitLevel } from '../types';
import { MedicineUnitAutocompleteField } from './MedicineFormSmartFields';
import { detectMasterMedicineRatioIssue } from '../utils/hppConversionGuard';
import { recalculateUnitLevelsFromSteps } from '../utils/unitConversionHelper';

export interface MultiUnitConversionEditorProps {
  satuanBesar: string;
  satuanKecil: string;
  rasioKonversi: number;
  unitLevels?: MedicineUnitLevel[];
  hnaBesar: number;
  hppBesar: number;
  hppKecil: number;
  sellPriceReguler: number;
  medicineName: string;
  medicines: Medicine[];
  onChangeUnits: (patch: {
    satuanBesar: string;
    satuanKecil: string;
    rasioKonversi: number;
    unitLevels: MedicineUnitLevel[];
  }) => void;
  onApplySuggestedRatio?: (ratio: number) => void;
}

export const MultiUnitConversionEditor: React.FC<MultiUnitConversionEditorProps> = ({
  satuanBesar,
  satuanKecil,
  rasioKonversi,
  unitLevels,
  hnaBesar,
  hppBesar,
  hppKecil,
  sellPriceReguler,
  medicineName,
  medicines,
  onChangeUnits,
  onApplySuggestedRatio
}) => {
  const levels: MedicineUnitLevel[] = useMemo(() => {
    if (Array.isArray(unitLevels) && unitLevels.length >= 2) {
      return recalculateUnitLevelsFromSteps(unitLevels);
    }
    const safeRatio = Math.max(1, Math.round(Number(rasioKonversi) || 1));
    return recalculateUnitLevelsFromSteps([
      { unit: satuanBesar || '', stepRatio: safeRatio },
      { unit: satuanKecil || '', stepRatio: 1 }
    ]);
  }, [unitLevels, satuanBesar, satuanKecil, rasioKonversi]);

  const isMultiLevel = levels.length >= 3;
  const totalTopFactor = Math.max(1, levels[0]?.toBaseFactor || 1);
  const topUnitLabel = levels[0]?.unit || satuanBesar || 'Box';
  const baseUnitLabel = levels[levels.length - 1]?.unit || satuanKecil || 'Unit';

  const commitLevels = (nextRaw: Array<{ unit: string; stepRatio: number }>) => {
    const recalculated = recalculateUnitLevelsFromSteps(nextRaw);
    onChangeUnits({
      satuanBesar: recalculated[0]?.unit || '',
      satuanKecil: recalculated[recalculated.length - 1]?.unit || '',
      rasioKonversi: Math.max(1, recalculated[0]?.toBaseFactor || 1),
      unitLevels: recalculated
    });
  };

  const handleUnitNameChange = (idx: number, nextUnitName: string) => {
    const next = levels.map((lvl, i) => (i === idx ? { ...lvl, unit: nextUnitName } : lvl));
    commitLevels(next);
  };

  const handleStepRatioChange = (idx: number, nextStep: number) => {
    const safeStep = Math.max(1, Math.round(Number(nextStep) || 1));
    const next = levels.map((lvl, i) => (i === idx ? { ...lvl, stepRatio: safeStep } : lvl));
    commitLevels(next);
  };

  const handleAddUnitLevel = () => {
    // Sisipkan tingkat satuan baru tepat sebelum Satuan Terkecil (index terakhir)
    const insertIdx = Math.max(1, levels.length - 1);
    const next = [...levels];
    next.splice(insertIdx, 0, {
      unit: '',
      stepRatio: 1,
      toBaseFactor: 1
    });
    commitLevels(next);
  };

  const handleRemoveUnitLevel = (idx: number) => {
    if (levels.length <= 2) return;
    const next = levels.filter((_, i) => i !== idx);
    commitLevels(next);
  };

  const ratioValidation = useMemo(
    () =>
      detectMasterMedicineRatioIssue({
        name: medicineName,
        satuanBesar: topUnitLabel,
        satuanKecil: baseUnitLabel,
        rasioKonversi: totalTopFactor,
        hppBesar: Number(hppBesar) || 0,
        hppKecil: Number(hppKecil) || 0,
        sellPriceReguler: Number(sellPriceReguler) || 0
      }),
    [medicineName, topUnitLabel, baseUnitLabel, totalTopFactor, hppBesar, hppKecil, sellPriceReguler]
  );

  return (
    <div className="p-3.5 sm:p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="font-black text-slate-800 text-[11px] uppercase tracking-wider">
              Satuan &amp; Aturan Konversi
            </span>
            {isMultiLevel && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-100 border border-sky-200 text-sky-800 font-black text-[10px]">
                <Layers className="w-3 h-3" />
                {levels.length} Tingkat
              </span>
            )}
          </div>
          <p className="text-[10px] text-slate-500 mt-0.5">
            Stok sistem disimpan dalam <strong>Satuan Terkecil</strong>. Tekan <strong>+ Satuan</strong> jika perlu konversi 3 tingkat atau lebih (mis. Box → Vial → mL).
          </p>
        </div>

        <button
          type="button"
          onClick={handleAddUnitLevel}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-black text-[11px] shadow-xs transition cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>+ Satuan</span>
        </button>
      </div>

      {!isMultiLevel ? (
        /* Tampilan standar 2 tingkat (ringkas) */
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-bold text-slate-600 mb-1">Satuan Besar</label>
            <MedicineUnitAutocompleteField
              kind="besar"
              value={levels[0]?.unit || ''}
              onChange={(val) => handleUnitNameChange(0, val)}
              medicines={medicines}
              placeholder="Cari / pilih: Box, Dus, Karton"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-600 mb-1">Satuan Terkecil</label>
            <MedicineUnitAutocompleteField
              kind="kecil"
              value={levels[1]?.unit || ''}
              onChange={(val) => handleUnitNameChange(1, val)}
              medicines={medicines}
              placeholder="Cari / pilih: Strip, Tablet, mL"
            />
          </div>
          <div>
            <label className="block font-bold text-slate-600 mb-1">Rasio Konversi</label>
            <input
              type="number"
              min={1}
              value={levels[0]?.stepRatio || 1}
              onChange={(e) => handleStepRatioChange(0, parseInt(e.target.value, 10) || 1)}
              className="w-full p-2.5 border rounded-xl font-mono font-bold bg-white text-sky-700"
            />
          </div>
        </div>
      ) : (
        /* Tampilan konversi bertingkat fleksibel (3, 4+ tingkat) */
        <div className="space-y-2">
          {levels.map((lvl, idx) => {
            const isFirst = idx === 0;
            const isLast = idx === levels.length - 1;
            const nextLvl = !isLast ? levels[idx + 1] : null;
            const levelHpp =
              hppBesar > 0 && totalTopFactor > 0
                ? Math.round((hppBesar * lvl.toBaseFactor) / totalTopFactor)
                : Math.round((hppKecil || 0) * lvl.toBaseFactor);
            const levelHna =
              hnaBesar > 0 && totalTopFactor > 0
                ? Math.round((hnaBesar * lvl.toBaseFactor) / totalTopFactor)
                : 0;

            return (
              <div
                key={`unit-lvl-${idx}`}
                className={`p-2.5 rounded-xl border transition ${
                  isLast
                    ? 'bg-emerald-50/70 border-emerald-200'
                    : isFirst
                    ? 'bg-white border-sky-200 shadow-2xs'
                    : 'bg-white border-slate-200 shadow-2xs'
                }`}
              >
                <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
                  {/* Label Tingkat + Unit Picker */}
                  <div className="md:col-span-5">
                    <div className="flex items-center justify-between gap-1 mb-1">
                      <span
                        className={`text-[10px] font-black uppercase tracking-wide ${
                          isLast
                            ? 'text-emerald-800'
                            : isFirst
                            ? 'text-sky-800'
                            : 'text-slate-700'
                        }`}
                      >
                        {isFirst
                          ? `Tingkat 1 · Satuan Terbesar`
                          : isLast
                          ? `Tingkat ${idx + 1} · Satuan Terkecil (Stok)`
                          : `Tingkat ${idx + 1} · Satuan Turunan`}
                      </span>
                      <span className="text-[10px] font-mono font-bold text-slate-400">
                        = ×{lvl.toBaseFactor.toLocaleString('id-ID')} {baseUnitLabel}
                      </span>
                    </div>
                    <MedicineUnitAutocompleteField
                      kind={isFirst ? 'besar' : 'kecil'}
                      value={lvl.unit}
                      onChange={(val) => handleUnitNameChange(idx, val)}
                      medicines={medicines}
                      placeholder={
                        isFirst
                          ? 'Contoh: Box, Dus, Karton'
                          : isLast
                          ? 'Contoh: mL, Tablet, Kapsul'
                          : 'Contoh: Vial, Strip, Ampul, Botol'
                      }
                    />
                  </div>

                  {/* Konversi ke tingkat di bawahnya */}
                  <div className="md:col-span-4">
                    {!isLast && nextLvl ? (
                      <div>
                        <label className="block text-[10px] font-bold text-slate-600 mb-1 truncate">
                          Isi per 1 {lvl.unit || `Tingkat ${idx + 1}`}
                        </label>
                        <div className="flex items-center gap-1.5">
                          <span className="text-[11px] font-bold text-slate-500 shrink-0">=</span>
                          <input
                            type="number"
                            min={1}
                            value={lvl.stepRatio}
                            onChange={(e) =>
                              handleStepRatioChange(idx, parseInt(e.target.value, 10) || 1)
                            }
                            aria-label={`Konversi tingkat ${idx + 1}`}
                            className="w-24 p-2 border border-sky-200 rounded-xl font-mono font-black bg-sky-50/40 text-sky-800 text-center focus:ring-2 focus:ring-sky-500 outline-none"
                          />
                          <span className="text-xs font-extrabold text-slate-700 truncate">
                            {nextLvl.unit || `Tingkat ${idx + 2}`}
                          </span>
                        </div>
                      </div>
                    ) : (
                      <div className="p-2 rounded-xl bg-emerald-100/70 border border-emerald-200 text-emerald-900 text-[10px] font-bold">
                        Basis stok inventori &amp; mutasi FEFO (Faktor = 1)
                      </div>
                    )}
                  </div>

                  {/* Estimasi HNA / HPP per tingkat + Hapus level */}
                  <div className="md:col-span-3 flex items-center justify-between md:justify-end gap-2">
                    <div className="text-[10px] tabular-nums md:text-right">
                      {levelHna > 0 && (
                        <div className="text-slate-500 font-mono">
                          HNA: <strong className="text-slate-700">Rp {levelHna.toLocaleString('id-ID')}</strong>
                        </div>
                      )}
                      {levelHpp > 0 && (
                        <div className="text-amber-800 font-mono font-bold">
                          HPP: Rp {levelHpp.toLocaleString('id-ID')}/{lvl.unit || 'Unit'}
                        </div>
                      )}
                    </div>
                    {levels.length > 2 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveUnitLevel(idx)}
                        title={`Hapus tingkat "${lvl.unit || idx + 1}"`}
                        aria-label={`Hapus tingkat satuan ${idx + 1}`}
                        className="p-2 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-600 transition cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {/* Ringkasan Rantai Konversi Total */}
          <div className="p-2.5 rounded-xl bg-sky-50 border border-sky-200 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="font-bold text-sky-900 flex flex-wrap items-center gap-1.5">
              <span>Rantai Konversi:</span>
              <span className="font-mono font-black">
                {levels
                  .map((l, i) =>
                    i === 0 ? `1 ${l.unit || '?'}` : `${levels[i - 1].stepRatio} ${l.unit || '?'}`
                  )
                  .join(' = ')}
              </span>
            </div>
            <span className="px-2 py-0.5 rounded-lg bg-white border border-sky-300 font-mono font-black text-sky-800">
              Total: 1 {topUnitLabel} = {totalTopFactor.toLocaleString('id-ID')} {baseUnitLabel}
            </span>
          </div>
        </div>
      )}

      {ratioValidation.isWarning && (
        <div
          className={`p-2.5 rounded-xl border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
            ratioValidation.isBlockingError
              ? 'bg-rose-50 border-rose-300 text-rose-800'
              : 'bg-amber-50 border-amber-300 text-amber-900'
          }`}
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="font-semibold leading-snug">{ratioValidation.message}</span>
          </div>
          {ratioValidation.suggestedRatio && onApplySuggestedRatio && (
            <button
              type="button"
              onClick={() => onApplySuggestedRatio(ratioValidation.suggestedRatio!.ratio)}
              className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-black text-[10px] shrink-0 cursor-pointer transition"
            >
              Terapkan Rasio {ratioValidation.suggestedRatio.ratio}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
