import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Clock, Plus, Search, Trash2, X } from 'lucide-react';
import { Medicine } from '../types';
import { demoGetItem, demoSetItem } from '../utils/demoSandbox';

const STORAGE_KEYS = {
  CUSTOM_SATUAN_BESAR: 'latisha_custom_satuan_besar',
  CUSTOM_SATUAN_KECIL: 'latisha_custom_satuan_kecil',
  ZAT_AKTIF_HISTORY: 'latisha_zat_aktif_history'
} as const;

const UNITS_UPDATED_EVENT = 'latisha_medicine_units_updated';
const ZAT_AKTIF_HISTORY_UPDATED_EVENT = 'latisha_zat_aktif_history_updated';

export const DEFAULT_SATUAN_BESAR_OPTIONS = [
  'Box',
  'Dus',
  'Karton',
  'Botol',
  'Tube',
  'Pack',
  'Kaleng',
  'Strip',
  'Blister',
  'Pot',
  'Pcs',
  'Flacon',
  'Vial',
  'Ampul',
  'Sachet',
  'Roll',
  'Set'
] as const;

export const DEFAULT_SATUAN_KECIL_OPTIONS = [
  'Tablet',
  'Kaplet',
  'Kapsul',
  'Strip',
  'Blister',
  'Botol',
  'Tube',
  'Sachet',
  'Ampul',
  'Vial',
  'Pcs',
  'Bungkus',
  'Pot',
  'Suppositoria',
  'Patch',
  'Plester',
  'ml',
  'gram',
  'Tetes'
] as const;

function readStringArray(storageKey: string): string[] {
  try {
    const raw = demoGetItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function writeStringArray(storageKey: string, list: string[], eventName: string): void {
  try {
    demoSetItem(storageKey, JSON.stringify(list));
    window.dispatchEvent(new Event(eventName));
  } catch {}
}

export function recordActiveIngredientHistory(rawValue?: string | null): void {
  const cleaned = String(rawValue || '').trim();
  if (!cleaned || cleaned === '-') return;
  const existing = readStringArray(STORAGE_KEYS.ZAT_AKTIF_HISTORY);
  const lower = cleaned.toLowerCase();
  const next = [cleaned, ...existing.filter((item) => item.trim().toLowerCase() !== lower)].slice(
    0,
    300
  );
  writeStringArray(STORAGE_KEYS.ZAT_AKTIF_HISTORY, next, ZAT_AKTIF_HISTORY_UPDATED_EVENT);
}

// Lightweight Levenshtein distance for "kata yang sama atau mirip" fuzzy suggestions
function editDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > 2) return Math.abs(m - n);
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const curr = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    prev = curr;
  }
  return prev[n];
}

function scoreSimilarity(candidate: string, query: string): number {
  const candLower = candidate.toLowerCase();
  const qLower = query.trim().toLowerCase();
  if (!qLower) return 10;
  if (candLower === qLower) return 100;
  if (candLower.startsWith(qLower)) return 90;
  if (candLower.includes(qLower)) return 80;

  const qTokens = qLower.split(/\s+/).filter(Boolean);
  const candWords = candLower.split(/[\s/+,-]+/).filter(Boolean);

  if (qTokens.length > 0 && qTokens.every((t) => candLower.includes(t))) {
    return 72;
  }

  // Fuzzy word similarity (e.g. "parasetamol" <-> "paracetamol", "amoksisilin" <-> "amoxicillin")
  let matchedTokens = 0;
  for (const qt of qTokens) {
    if (candLower.includes(qt)) {
      matchedTokens++;
      continue;
    }
    if (qt.length >= 4) {
      const maxAllowed = qt.length >= 7 ? 2 : 1;
      const hasSimilarWord = candWords.some((cw) => {
        if (cw.startsWith(qt.slice(0, 3)) && editDistance(qt, cw.slice(0, qt.length + 1)) <= maxAllowed) {
          return true;
        }
        return editDistance(qt, cw) <= maxAllowed;
      });
      if (hasSimilarWord) matchedTokens++;
    }
  }

  if (matchedTokens === qTokens.length && matchedTokens > 0) return 60;
  if (matchedTokens > 0) return 30 + matchedTokens * 10;
  return 0;
}

// ============================================================================
// 1. AUTOCOMPLETE DROPDOWN + TOMBOL (+) UNTUK SATUAN BESAR & SATUAN TERKECIL
// ============================================================================

export interface MedicineUnitAutocompleteFieldProps {
  kind: 'besar' | 'kecil';
  value: string;
  onChange: (nextVal: string) => void;
  medicines: Medicine[];
  placeholder?: string;
}

export const MedicineUnitAutocompleteField: React.FC<MedicineUnitAutocompleteFieldProps> = ({
  kind,
  value,
  onChange,
  medicines,
  placeholder
}) => {
  const storageKey =
    kind === 'besar' ? STORAGE_KEYS.CUSTOM_SATUAN_BESAR : STORAGE_KEYS.CUSTOM_SATUAN_KECIL;
  const defaultList =
    kind === 'besar' ? DEFAULT_SATUAN_BESAR_OPTIONS : DEFAULT_SATUAN_KECIL_OPTIONS;

  const [customUnits, setCustomUnits] = useState<string[]>(() => readStringArray(storageKey));
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const [isAddingUnit, setIsAddingUnit] = useState(false);
  const [newUnitInput, setNewUnitInput] = useState('');
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const syncCustom = () => setCustomUnits(readStringArray(storageKey));
    window.addEventListener(UNITS_UPDATED_EVENT, syncCustom);
    window.addEventListener('storage', syncCustom);
    return () => {
      window.removeEventListener(UNITS_UPDATED_EVENT, syncCustom);
      window.removeEventListener('storage', syncCustom);
    };
  }, [storageKey]);

  useEffect(() => {
    if (!isDropdownOpen && !isAddingUnit) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsDropdownOpen(false);
        setIsAddingUnit(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsDropdownOpen(false);
        setIsAddingUnit(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isDropdownOpen, isAddingUnit]);

  const customLowerSet = useMemo(
    () => new Set(customUnits.map((u) => u.trim().toLowerCase())),
    [customUnits]
  );

  const allUnits = useMemo(() => {
    const seen = new Map<string, string>();
    const addOpt = (raw?: string) => {
      const clean = String(raw || '').trim();
      if (!clean || clean === '-') return;
      const key = clean.toLowerCase();
      if (!seen.has(key)) seen.set(key, clean);
    };
    defaultList.forEach(addOpt);
    customUnits.forEach(addOpt);
    medicines.forEach((m) => {
      if (kind === 'besar') {
        addOpt(m.satuanBesar);
      } else {
        addOpt(m.satuanKecil);
        addOpt(m.unit);
      }
    });
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b));
  }, [defaultList, customUnits, medicines, kind]);

  const trimmedVal = value.trim();
  const queryLower = trimmedVal.toLowerCase();

  const filteredUnits = useMemo(() => {
    if (!queryLower) return allUnits;
    return allUnits
      .filter((u) => u.toLowerCase().includes(queryLower))
      .sort((a, b) => {
        const aStarts = a.toLowerCase().startsWith(queryLower) ? 0 : 1;
        const bStarts = b.toLowerCase().startsWith(queryLower) ? 0 : 1;
        if (aStarts !== bStarts) return aStarts - bStarts;
        return a.localeCompare(b);
      });
  }, [allUnits, queryLower]);

  const exactMatch = useMemo(
    () => (queryLower ? allUnits.find((u) => u.toLowerCase() === queryLower) || null : null),
    [allUnits, queryLower]
  );

  useEffect(() => {
    setHighlightedIdx(0);
  }, [queryLower, isDropdownOpen]);

  const handleConfirmAddUnit = useCallback(
    (overrideName?: string) => {
      const cleaned = (typeof overrideName === 'string' ? overrideName : newUnitInput).trim();
      if (!cleaned) return;
      const lower = cleaned.toLowerCase();
      const existing = allUnits.find((u) => u.toLowerCase() === lower);
      const finalUnit = existing || cleaned;
      if (!existing) {
        const nextCustom = [
          ...customUnits.filter((u) => u.trim().toLowerCase() !== lower),
          finalUnit
        ];
        setCustomUnits(nextCustom);
        writeStringArray(storageKey, nextCustom, UNITS_UPDATED_EVENT);
      }
      onChange(finalUnit);
      setNewUnitInput('');
      setIsAddingUnit(false);
      setIsDropdownOpen(false);
    },
    [allUnits, customUnits, newUnitInput, onChange, storageKey]
  );

  const handleDeleteCustomUnit = useCallback(
    (unitName: string) => {
      const lower = unitName.trim().toLowerCase();
      const nextCustom = customUnits.filter((u) => u.trim().toLowerCase() !== lower);
      setCustomUnits(nextCustom);
      writeStringArray(storageKey, nextCustom, UNITS_UPDATED_EVENT);
    },
    [customUnits, storageKey]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isDropdownOpen) {
        setIsDropdownOpen(true);
      } else if (filteredUnits.length > 0) {
        setHighlightedIdx((prev) => (prev + 1) % filteredUnits.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isDropdownOpen) {
        setIsDropdownOpen(true);
      } else if (filteredUnits.length > 0) {
        setHighlightedIdx((prev) => (prev <= 0 ? filteredUnits.length - 1 : prev - 1));
      }
    } else if (e.key === 'Enter' && isDropdownOpen) {
      e.preventDefault();
      if (filteredUnits.length > 0) {
        const picked = filteredUnits[highlightedIdx] || filteredUnits[0];
        if (picked) {
          onChange(picked);
          setIsDropdownOpen(false);
        }
      } else if (trimmedVal) {
        handleConfirmAddUnit(trimmedVal);
      }
    } else if (e.key === 'Escape') {
      setIsDropdownOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center gap-1.5">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={inputRef}
            type="text"
            autoComplete="off"
            placeholder={
              placeholder ||
              (kind === 'besar' ? 'Cari / pilih: Box, Dus...' : 'Cari / pilih: Strip, Tablet...')
            }
            value={value}
            onFocus={() => {
              setIsAddingUnit(false);
              setIsDropdownOpen(true);
            }}
            onChange={(e) => {
              onChange(e.target.value);
              if (!isDropdownOpen) setIsDropdownOpen(true);
            }}
            onKeyDown={handleKeyDown}
            className="w-full pl-8 pr-12 py-2.5 border rounded-xl font-bold bg-white focus:ring-2 focus:ring-sky-500 outline-none text-slate-800 placeholder:text-slate-400 placeholder:font-semibold"
          />
          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
            {value && (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setIsDropdownOpen(true);
                  inputRef.current?.focus();
                }}
                aria-label={`Bersihkan ${kind === 'besar' ? 'Satuan Besar' : 'Satuan Terkecil'}`}
                className="p-0.5 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setIsAddingUnit(false);
                setIsDropdownOpen((prev) => !prev);
                if (!isDropdownOpen) inputRef.current?.focus();
              }}
              aria-label={`Buka daftar ${kind === 'besar' ? 'Satuan Besar' : 'Satuan Terkecil'}`}
              className="p-0.5 text-slate-400 hover:text-sky-600 rounded cursor-pointer"
            >
              <ChevronDown
                className={`w-4 h-4 transition-transform duration-150 ${
                  isDropdownOpen ? 'rotate-180 text-sky-600' : ''
                }`}
              />
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            setIsDropdownOpen(false);
            setIsAddingUnit((prev) => {
              const next = !prev;
              if (next) {
                setNewUnitInput(exactMatch ? '' : trimmedVal);
              }
              return next;
            });
          }}
          title={
            kind === 'besar'
              ? 'Tambah jenis Satuan Besar baru'
              : 'Tambah jenis Satuan Terkecil baru'
          }
          aria-label={
            kind === 'besar'
              ? 'Tambah jenis Satuan Besar baru'
              : 'Tambah jenis Satuan Terkecil baru'
          }
          className={`p-2.5 rounded-xl border font-bold flex items-center justify-center shrink-0 transition cursor-pointer ${
            isAddingUnit
              ? 'bg-sky-600 text-white border-sky-600 shadow-sm'
              : 'bg-sky-50 hover:bg-sky-100 text-sky-700 border-sky-200'
          }`}
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      {/* Inline Add New Unit Box */}
      {isAddingUnit && (
        <div className="mt-1.5 p-2 rounded-xl bg-sky-50 border border-sky-200 flex items-center gap-1.5 shadow-sm">
          <input
            type="text"
            autoFocus
            placeholder={
              kind === 'besar'
                ? 'Nama satuan besar baru (mis. Karton)'
                : 'Nama satuan kecil baru (mis. Penfill)'
            }
            value={newUnitInput}
            onChange={(e) => setNewUnitInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleConfirmAddUnit();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setIsAddingUnit(false);
              }
            }}
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-bold bg-white border border-sky-200 rounded-lg focus:ring-2 focus:ring-sky-500 outline-none text-slate-800"
          />
          <button
            type="button"
            disabled={!newUnitInput.trim()}
            onClick={() => handleConfirmAddUnit()}
            className="px-2.5 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-40 text-white font-extrabold text-[11px] cursor-pointer shrink-0 transition"
          >
            Simpan
          </button>
          <button
            type="button"
            onClick={() => setIsAddingUnit(false)}
            aria-label="Batal tambah satuan"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-sky-100 cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Autocomplete Dropdown */}
      {isDropdownOpen && !isAddingUnit && (
        <div
          role="listbox"
          aria-label={kind === 'besar' ? 'Daftar Satuan Besar' : 'Daftar Satuan Terkecil'}
          className="absolute left-0 right-0 top-full mt-1.5 z-[70] bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
        >
          <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between text-[10px] font-bold text-slate-500">
            <span>
              {kind === 'besar' ? 'Daftar Satuan Besar' : 'Daftar Satuan Kecil'} ({allUnits.length})
            </span>
            {trimmedVal && (
              <span className="text-sky-700 font-extrabold">{filteredUnits.length} cocok</span>
            )}
          </div>
          <div className="max-h-48 overflow-y-auto custom-scrollbar py-1">
            {filteredUnits.length === 0 ? (
              <div className="px-3 py-2.5 text-center space-y-2">
                <p className="text-[11px] text-slate-400">
                  Satuan &ldquo;{trimmedVal}&rdquo; belum ada di daftar.
                </p>
                {trimmedVal && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleConfirmAddUnit(trimmedVal);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 text-sky-700 font-extrabold text-[11px] border border-sky-200 transition cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    Tambah &ldquo;{trimmedVal}&rdquo; ke daftar
                  </button>
                )}
              </div>
            ) : (
              <>
                {filteredUnits.map((unitOpt, idx) => {
                  const isSelected = unitOpt.toLowerCase() === queryLower;
                  const isHighlighted = idx === highlightedIdx;
                  const isCustom = customLowerSet.has(unitOpt.toLowerCase());
                  return (
                    <div
                      key={unitOpt}
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setHighlightedIdx(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        onChange(unitOpt);
                        setIsDropdownOpen(false);
                      }}
                      className={`px-3 py-1.5 flex items-center justify-between gap-2 text-xs font-bold cursor-pointer transition ${
                        isSelected
                          ? 'bg-sky-50 text-sky-800'
                          : isHighlighted
                          ? 'bg-slate-50 text-slate-800'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span className="truncate flex items-center gap-1.5">
                        <span>{unitOpt}</span>
                        {isCustom && (
                          <span className="px-1.5 py-0.2 rounded text-[9px] font-black bg-sky-100 text-sky-700">
                            Kustom
                          </span>
                        )}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        {isSelected && <Check className="w-3.5 h-3.5 text-sky-600" />}
                        {isCustom && (
                          <button
                            type="button"
                            title={`Hapus satuan kustom "${unitOpt}"`}
                            onMouseDown={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              handleDeleteCustomUnit(unitOpt);
                            }}
                            className="p-0.5 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                {trimmedVal && !exactMatch && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleConfirmAddUnit(trimmedVal);
                    }}
                    className="w-full px-3 py-2 text-left bg-sky-50/70 hover:bg-sky-100 text-sky-700 text-[11px] font-extrabold flex items-center gap-1.5 border-t border-slate-100 cursor-pointer transition"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span>Tambah &ldquo;{trimmedVal}&rdquo; sebagai satuan baru</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

// ============================================================================
// 2. AUTOCOMPLETE RIWAYAT TEKS ZAT AKTIF & KEKUATAN (SAMA ATAU MIRIP)
// ============================================================================

export interface ActiveIngredientHistoryInputProps {
  value: string;
  onChange: (nextVal: string) => void;
  medicines: Medicine[];
  required?: boolean;
  placeholder?: string;
}

export const ActiveIngredientHistoryInput: React.FC<ActiveIngredientHistoryInputProps> = ({
  value,
  onChange,
  medicines,
  required = true,
  placeholder = 'Contoh: Paracetamol 500 mg'
}) => {
  const [typedHistory, setTypedHistory] = useState<string[]>(() =>
    readStringArray(STORAGE_KEYS.ZAT_AKTIF_HISTORY)
  );
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const syncHistory = () => setTypedHistory(readStringArray(STORAGE_KEYS.ZAT_AKTIF_HISTORY));
    window.addEventListener(ZAT_AKTIF_HISTORY_UPDATED_EVENT, syncHistory);
    window.addEventListener('storage', syncHistory);
    return () => {
      window.removeEventListener(ZAT_AKTIF_HISTORY_UPDATED_EVENT, syncHistory);
      window.removeEventListener('storage', syncHistory);
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsOpen(false);
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  const combinedSuggestions = useMemo(() => {
    const map = new Map<string, { text: string; source: 'history' | 'master' }>();
    typedHistory.forEach((txt) => {
      const clean = txt.trim();
      if (!clean || clean === '-') return;
      const key = clean.toLowerCase();
      if (!map.has(key)) map.set(key, { text: clean, source: 'history' });
    });
    medicines.forEach((m) => {
      const clean = String(m.kekuatan || '').trim();
      if (!clean || clean === '-') return;
      const key = clean.toLowerCase();
      if (!map.has(key)) map.set(key, { text: clean, source: 'master' });
    });
    return Array.from(map.values());
  }, [typedHistory, medicines]);

  const trimmedVal = value.trim();

  const matchedSuggestions = useMemo(() => {
    if (!trimmedVal) {
      return combinedSuggestions.slice(0, 30);
    }
    return combinedSuggestions
      .map((item) => {
        const baseScore = scoreSimilarity(item.text, trimmedVal);
        return {
          ...item,
          score: baseScore > 0 ? baseScore + (item.source === 'history' ? 5 : 0) : 0
        };
      })
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || a.text.localeCompare(b.text))
      .slice(0, 30);
  }, [combinedSuggestions, trimmedVal]);

  useEffect(() => {
    setHighlightedIdx(0);
  }, [trimmedVal, isOpen]);

  const handleSelectSuggestion = (text: string) => {
    onChange(text);
    recordActiveIngredientHistory(text);
    setIsOpen(false);
  };

  const handleRemoveHistoryItem = (text: string) => {
    const lower = text.trim().toLowerCase();
    const next = typedHistory.filter((item) => item.trim().toLowerCase() !== lower);
    setTypedHistory(next);
    writeStringArray(STORAGE_KEYS.ZAT_AKTIF_HISTORY, next, ZAT_AKTIF_HISTORY_UPDATED_EVENT);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
      } else if (matchedSuggestions.length > 0) {
        setHighlightedIdx((prev) => (prev + 1) % matchedSuggestions.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
      } else if (matchedSuggestions.length > 0) {
        setHighlightedIdx((prev) =>
          prev <= 0 ? matchedSuggestions.length - 1 : prev - 1
        );
      }
    } else if (e.key === 'Enter' && isOpen && matchedSuggestions.length > 0) {
      const picked = matchedSuggestions[highlightedIdx];
      if (picked) {
        e.preventDefault();
        handleSelectSuggestion(picked.text);
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <input
          type="text"
          required={required}
          autoComplete="off"
          placeholder={placeholder}
          value={value}
          onFocus={() => setIsOpen(true)}
          onBlur={() => {
            if (value.trim()) {
              recordActiveIngredientHistory(value);
            }
          }}
          onChange={(e) => {
            onChange(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
          className="w-full pl-2.5 pr-12 py-2.5 border rounded-xl font-mono font-bold bg-white focus:ring-2 focus:ring-sky-500 outline-none text-slate-800 placeholder:text-slate-400 placeholder:font-sans placeholder:font-semibold"
        />
        <div className="absolute right-2 flex items-center gap-0.5">
          {value && (
            <button
              type="button"
              onClick={() => {
                onChange('');
                setIsOpen(true);
              }}
              aria-label="Bersihkan Zat Aktif & Kekuatan"
              className="p-0.5 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setIsOpen((prev) => !prev)}
            aria-label="Tampilkan riwayat Zat Aktif & Kekuatan"
            className="p-0.5 text-slate-400 hover:text-sky-600 rounded cursor-pointer"
          >
            <ChevronDown
              className={`w-4 h-4 transition-transform duration-150 ${
                isOpen ? 'rotate-180 text-sky-600' : ''
              }`}
            />
          </button>
        </div>
      </div>

      {isOpen && matchedSuggestions.length > 0 && (
        <div
          role="listbox"
          aria-label="Riwayat Zat Aktif & Kekuatan"
          className="absolute left-0 right-0 top-full mt-1.5 z-[70] bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden"
        >
          <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-100 flex items-center justify-between text-[10px] font-bold text-slate-500">
            <span className="flex items-center gap-1">
              <Clock className="w-3 h-3 text-sky-600" />
              Riwayat &amp; Saran Zat Aktif
            </span>
            <span className="text-sky-700 font-extrabold">{matchedSuggestions.length} saran</span>
          </div>
          <div className="max-h-52 overflow-y-auto custom-scrollbar divide-y divide-slate-100">
            {matchedSuggestions.map((item, idx) => {
              const isSelected = item.text.toLowerCase() === trimmedVal.toLowerCase();
              const isHighlighted = idx === highlightedIdx;
              return (
                <div
                  key={`${item.source}-${item.text}`}
                  role="option"
                  aria-selected={isSelected}
                  onMouseEnter={() => setHighlightedIdx(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    handleSelectSuggestion(item.text);
                  }}
                  className={`px-3 py-2 flex items-center justify-between gap-2 cursor-pointer transition ${
                    isSelected
                      ? 'bg-sky-50'
                      : isHighlighted
                      ? 'bg-slate-50'
                      : 'bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <Clock
                      className={`w-3.5 h-3.5 shrink-0 ${
                        item.source === 'history' ? 'text-sky-500' : 'text-slate-300'
                      }`}
                    />
                    <span className="font-mono font-bold text-xs text-slate-800 truncate">
                      {item.text}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                        item.source === 'history'
                          ? 'bg-sky-100 text-sky-700'
                          : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {item.source === 'history' ? 'Riwayat' : 'Master'}
                    </span>
                    {item.source === 'history' && (
                      <button
                        type="button"
                        title="Hapus dari riwayat ketikan"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          handleRemoveHistoryItem(item.text);
                        }}
                        className="p-0.5 text-slate-400 hover:text-rose-600 rounded cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
