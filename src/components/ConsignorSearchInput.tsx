import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, Check, ChevronDown, Handshake, Search, UserCheck, X } from 'lucide-react';
import { ConsignorPartyType, Mitra, Supplier } from '../types';

export interface ConsignorSelection {
  consignorId: string;
  consignorName: string;
  consignorType: ConsignorPartyType;
}

interface ConsignorOption {
  key: string;
  id: string;
  name: string;
  type: ConsignorPartyType;
  badgeLabel: string;
  subtitle: string;
  searchText: string;
  isDirectory: boolean;
}

export interface ConsignorSearchInputProps {
  value: string;
  selectedId?: string;
  selectedType?: ConsignorPartyType;
  suppliers?: Supplier[];
  mitraList?: Mitra[];
  extraNames?: string[];
  onChange: (selection: ConsignorSelection) => void;
  placeholder?: string;
  required?: boolean;
  disabled?: boolean;
  dropdownDirection?: 'down' | 'up';
  accentColor?: 'violet' | 'sky';
  inputClassName?: string;
  id?: string;
}

export const ConsignorSearchInput: React.FC<ConsignorSearchInputProps> = ({
  value,
  selectedId = '',
  selectedType = 'SUPPLIER',
  suppliers = [],
  mitraList = [],
  extraNames = [],
  onChange,
  placeholder = 'Cari & pilih Supplier / PBF atau Mitra...',
  required = false,
  disabled = false,
  dropdownDirection = 'down',
  accentColor = 'violet',
  inputClassName = '',
  id
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const allOptions = useMemo<ConsignorOption[]>(() => {
    const list: ConsignorOption[] = [];
    const seenLower = new Set<string>();

    (suppliers || []).forEach((s) => {
      const cleanName = String(s?.name || '').trim();
      if (!cleanName) return;
      const lower = cleanName.toLowerCase();
      seenLower.add(lower);
      const subParts: string[] = [];
      if (s.picName) subParts.push(`PIC: ${s.picName}`);
      if (s.phone) subParts.push(s.phone);
      if (s.licenseNo) subParts.push(`Izin: ${s.licenseNo}`);
      list.push({
        key: `SUPPLIER:${s.id || lower}`,
        id: s.id || '',
        name: cleanName,
        type: 'SUPPLIER',
        badgeLabel: 'PBF / Supplier',
        subtitle: subParts.join(' • ') || (s.address ? s.address : 'Master Supplier / PBF'),
        searchText: [
          cleanName,
          s.picName || '',
          s.phone || '',
          s.licenseNo || '',
          s.address || '',
          'supplier pbf distributor'
        ]
          .join(' ')
          .toLowerCase(),
        isDirectory: true
      });
    });

    (mitraList || []).forEach((m) => {
      const cleanName = String(m?.name || '').trim();
      if (!cleanName) return;
      const lower = cleanName.toLowerCase();
      seenLower.add(lower);
      const subParts: string[] = [];
      if (m.category) subParts.push(m.category);
      if (m.picName) subParts.push(`PIC: ${m.picName}`);
      if (m.phone) subParts.push(m.phone);
      list.push({
        key: `MITRA:${m.id || lower}`,
        id: m.id || '',
        name: cleanName,
        type: 'MITRA',
        badgeLabel: 'Mitra',
        subtitle: subParts.join(' • ') || (m.address ? m.address : 'Master Mitra'),
        searchText: [
          cleanName,
          m.category || '',
          m.picName || '',
          m.phone || '',
          m.address || '',
          'mitra faskes klinik'
        ]
          .join(' ')
          .toLowerCase(),
        isDirectory: true
      });
    });

    (extraNames || []).forEach((raw) => {
      const cleanName = String(raw || '').trim();
      if (!cleanName) return;
      const lower = cleanName.toLowerCase();
      if (seenLower.has(lower)) return;
      seenLower.add(lower);
      list.push({
        key: `EXTRA:${lower}`,
        id: '',
        name: cleanName,
        type: 'LAINNYA',
        badgeLabel: 'Riwayat',
        subtitle: 'Pernah digunakan pada data obat',
        searchText: `${cleanName} riwayat lainnya`.toLowerCase(),
        isDirectory: false
      });
    });

    return list.sort((a, b) => {
      const rank = (o: ConsignorOption) =>
        o.type === 'SUPPLIER' ? 0 : o.type === 'MITRA' ? 1 : 2;
      const diff = rank(a) - rank(b);
      if (diff !== 0) return diff;
      return a.name.localeCompare(b.name);
    });
  }, [suppliers, mitraList, extraNames]);

  const query = value.trim().toLowerCase();

  const filteredOptions = useMemo(() => {
    if (!query) return allOptions;
    const tokens = query.split(/\s+/).filter(Boolean);
    return allOptions.filter((opt) => tokens.every((t) => opt.searchText.includes(t)));
  }, [allOptions, query]);

  const exactMatch = useMemo(() => {
    if (!query) return null;
    return allOptions.find((opt) => opt.name.toLowerCase() === query) || null;
  }, [allOptions, query]);

  const linkedOption = useMemo(() => {
    if (selectedId) {
      const byId = allOptions.find(
        (opt) => opt.id && opt.id === selectedId && opt.type === selectedType
      );
      if (byId && byId.name.toLowerCase() === query) return byId;
    }
    return exactMatch;
  }, [allOptions, selectedId, selectedType, exactMatch, query]);

  const supplierCount = useMemo(
    () => allOptions.filter((o) => o.type === 'SUPPLIER').length,
    [allOptions]
  );
  const mitraCount = useMemo(
    () => allOptions.filter((o) => o.type === 'MITRA').length,
    [allOptions]
  );

  useEffect(() => {
    if (!isOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isOpen]);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [query, isOpen]);

  const handleSelectOption = (opt: ConsignorOption) => {
    onChange({
      consignorId: opt.id,
      consignorName: opt.name,
      consignorType: opt.type
    });
    setIsOpen(false);
  };

  const handleUseManual = (rawText: string) => {
    const clean = rawText.trim();
    const matched = allOptions.find((opt) => opt.name.toLowerCase() === clean.toLowerCase());
    if (matched) {
      handleSelectOption(matched);
      return;
    }
    onChange({
      consignorId: '',
      consignorName: clean,
      consignorType: 'LAINNYA'
    });
    setIsOpen(false);
  };

  const handleInputChange = (nextVal: string) => {
    const cleanLower = nextVal.trim().toLowerCase();
    const matched = cleanLower
      ? allOptions.find((opt) => opt.name.toLowerCase() === cleanLower)
      : undefined;

    if (matched) {
      onChange({
        consignorId: matched.id,
        consignorName: nextVal,
        consignorType: matched.type
      });
    } else {
      onChange({
        consignorId: '',
        consignorName: nextVal,
        consignorType: 'LAINNYA'
      });
    }
    if (!isOpen) setIsOpen(true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      if (filteredOptions.length > 0) {
        setHighlightedIndex((prev) => (prev + 1) % filteredOptions.length);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        return;
      }
      if (filteredOptions.length > 0) {
        setHighlightedIndex((prev) =>
          prev <= 0 ? filteredOptions.length - 1 : prev - 1
        );
      }
    } else if (e.key === 'Enter' && isOpen) {
      e.preventDefault();
      if (filteredOptions.length > 0) {
        const picked = filteredOptions[highlightedIndex] || filteredOptions[0];
        if (picked) handleSelectOption(picked);
      } else if (value.trim()) {
        handleUseManual(value);
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  const ringClass =
    accentColor === 'sky'
      ? 'focus:ring-sky-500 border-slate-200'
      : 'focus:ring-violet-500 border-violet-200';

  const dropdownPositionClass =
    dropdownDirection === 'up' ? 'bottom-full mb-1.5' : 'top-full mt-1.5';

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 pointer-events-none" />
        <input
          ref={inputRef}
          id={id}
          type="text"
          required={required}
          disabled={disabled}
          autoComplete="off"
          placeholder={placeholder}
          value={value}
          onFocus={() => setIsOpen(true)}
          onChange={(e) => handleInputChange(e.target.value)}
          onKeyDown={handleKeyDown}
          className={`w-full pl-8 pr-16 py-2.5 border rounded-xl font-bold bg-white focus:ring-2 outline-none transition text-slate-800 placeholder:text-slate-400 placeholder:font-semibold ${ringClass} ${inputClassName}`}
        />
        <div className="absolute right-2 flex items-center gap-1">
          {linkedOption && linkedOption.isDirectory && (
            <span
              title={`Terhubung ke Master ${linkedOption.badgeLabel}`}
              className={`hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase tracking-wide ${
                linkedOption.type === 'SUPPLIER'
                  ? 'bg-emerald-100 text-emerald-700'
                  : 'bg-violet-100 text-violet-700'
              }`}
            >
              {linkedOption.type === 'SUPPLIER' ? 'PBF' : 'Mitra'}
            </span>
          )}
          {value && !disabled && (
            <button
              type="button"
              onClick={() => {
                onChange({ consignorId: '', consignorName: '', consignorType: 'SUPPLIER' });
                setIsOpen(true);
                inputRef.current?.focus();
              }}
              aria-label="Hapus pilihan penitip"
              className="p-0.5 rounded text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setIsOpen((prev) => !prev);
              if (!isOpen) inputRef.current?.focus();
            }}
            aria-label="Buka daftar Supplier / PBF dan Mitra"
            className="p-0.5 rounded text-slate-400 hover:text-violet-600 cursor-pointer"
          >
            <ChevronDown
              className={`w-4 h-4 transition-transform duration-150 ${
                isOpen ? 'rotate-180 text-violet-600' : ''
              }`}
            />
          </button>
        </div>
      </div>

      {isOpen && !disabled && (
        <div
          role="listbox"
          aria-label="Daftar Supplier / PBF dan Mitra Penitip"
          className={`absolute left-0 right-0 ${dropdownPositionClass} z-[80] bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden`}
        >
          <div className="px-3 py-2 bg-slate-50 border-b border-slate-100 flex items-center justify-between gap-2 text-[10px] font-bold text-slate-500">
            <span className="flex items-center gap-1.5">
              <Building2 className="w-3 h-3 text-violet-600" />
              Master Terintegrasi: {supplierCount} Supplier/PBF • {mitraCount} Mitra
            </span>
            {query && (
              <span className="text-violet-700 font-extrabold">
                {filteredOptions.length} cocok
              </span>
            )}
          </div>

          <div className="max-h-56 overflow-y-auto custom-scrollbar divide-y divide-slate-100">
            {filteredOptions.length === 0 ? (
              <div className="px-3.5 py-3 text-center space-y-2">
                <p className="text-[11px] text-slate-500">
                  {allOptions.length === 0
                    ? 'Belum ada data di Master Supplier / PBF atau Mitra.'
                    : `Tidak ditemukan Supplier / PBF / Mitra yang cocok dengan "${value.trim()}".`}
                </p>
                {value.trim() && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleUseManual(value);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-50 hover:bg-violet-100 border border-violet-200 text-violet-700 text-[11px] font-extrabold cursor-pointer transition"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    Gunakan &ldquo;{value.trim()}&rdquo; sebagai Penitip Manual
                  </button>
                )}
              </div>
            ) : (
              <>
                {filteredOptions.slice(0, 60).map((opt, idx) => {
                  const isSelected =
                    (Boolean(selectedId) && opt.id === selectedId && opt.type === selectedType) ||
                    opt.name.toLowerCase() === query;
                  const isHighlighted = idx === highlightedIndex;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectOption(opt);
                      }}
                      className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 transition cursor-pointer ${
                        isSelected
                          ? 'bg-violet-50/90'
                          : isHighlighted
                          ? 'bg-slate-50'
                          : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase shrink-0 ${
                              opt.type === 'SUPPLIER'
                                ? 'bg-emerald-100 text-emerald-700'
                                : opt.type === 'MITRA'
                                ? 'bg-violet-100 text-violet-700'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {opt.badgeLabel}
                          </span>
                          <span className="font-extrabold text-xs text-slate-800 truncate">
                            {opt.name}
                          </span>
                        </div>
                        {opt.subtitle && (
                          <p className="text-[10px] text-slate-500 truncate mt-0.5">
                            {opt.subtitle}
                          </p>
                        )}
                      </div>
                      {isSelected && <Check className="w-4 h-4 text-violet-600 shrink-0" />}
                    </button>
                  );
                })}

                {value.trim() && !exactMatch && (
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      handleUseManual(value);
                    }}
                    className="w-full px-3 py-2 text-left bg-slate-50/80 hover:bg-violet-50 text-violet-700 text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Handshake className="w-3.5 h-3.5 shrink-0" />
                    <span>Gunakan &ldquo;{value.trim()}&rdquo; sebagai Penitip Manual</span>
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
