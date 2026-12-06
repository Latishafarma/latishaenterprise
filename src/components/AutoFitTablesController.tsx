import { useEffect } from 'react';

const MIN_ZOOM_RATIO = 0.45;
const FIT_TOLERANCE_PX = 1.5;

interface TableFitSnapshot {
  containerWidth: number;
  colCount: number;
  rowCount: number;
  contentHash: number;
}

const isScrollWrapper = (el: HTMLElement): boolean => {
  if (
    el.classList.contains('overflow-x-auto') ||
    el.classList.contains('overflow-auto') ||
    el.classList.contains('overflow-x-scroll') ||
    el.hasAttribute('data-table-fitted')
  ) {
    return true;
  }
  const style = window.getComputedStyle(el);
  return style.overflowX === 'auto' || style.overflowX === 'scroll';
};

const resolveTableContainer = (
  table: HTMLTableElement
): { container: HTMLElement; scrollWrapper: HTMLElement | null } | null => {
  let scrollWrapper: HTMLElement | null = null;
  let fallbackContainer: HTMLElement | null = null;
  let current: HTMLElement | null = table.parentElement;
  let depth = 0;

  while (current && current !== document.body && current !== document.documentElement && depth < 5) {
    if (current.tagName === 'TD' || current.tagName === 'TH') {
      if (!fallbackContainer && current.clientWidth > 0) {
        fallbackContainer = current;
      }
      break;
    }

    if (!fallbackContainer && current.clientWidth > 0) {
      fallbackContainer = current;
    }

    if (isScrollWrapper(current)) {
      scrollWrapper = current;
      break;
    }

    current = current.parentElement;
    depth += 1;
  }

  const container = scrollWrapper || fallbackContainer;
  if (!container) return null;
  return { container, scrollWrapper };
};

const getAvailableInnerWidth = (el: HTMLElement): number => {
  const cs = window.getComputedStyle(el);
  const padLeft = parseFloat(cs.paddingLeft) || 0;
  const padRight = parseFloat(cs.paddingRight) || 0;
  return Math.floor(el.clientWidth - padLeft - padRight);
};

const shouldSkipTable = (table: HTMLTableElement): boolean => {
  if (!table.isConnected) return true;
  if (table.hasAttribute('data-no-autofit')) return true;
  if (table.closest('.isolated-print-modal-root')) return true;
  if (table.closest('[data-no-autofit="true"]')) return true;
  if (table.offsetParent === null && window.getComputedStyle(table).position !== 'fixed') {
    return true;
  }
  return false;
};

const computeTableShape = (table: HTMLTableElement): { colCount: number; rowCount: number; contentHash: number } => {
  const rows = table.rows;
  const rowCount = rows ? rows.length : 0;
  let colCount = 0;
  let contentHash = rowCount * 31;

  if (rowCount > 0) {
    const headRow = table.tHead?.rows?.[0] || rows[0];
    colCount = headRow?.cells?.length || 0;
    contentHash = contentHash * 17 + colCount;
    // Sample first row, middle row, and last row text lengths (O(1), never scans thousands of cells)
    const sampleIndices = rowCount <= 3 ? [0, 1, 2] : [0, 1, Math.floor(rowCount / 2), rowCount - 1];
    for (const idx of sampleIndices) {
      const r = rows[idx];
      if (r) {
        contentHash = (contentHash * 31 + (r.cells?.length || 0) * 13 + (r.textContent?.length || 0)) | 0;
      }
    }
  }

  return { colCount, rowCount, contentHash };
};

const resetTableFit = (table: HTMLTableElement, scrollWrapper: HTMLElement | null) => {
  if (table.style.zoom) {
    table.style.zoom = '';
  }
  if (table.hasAttribute('data-auto-fit-compact')) {
    table.removeAttribute('data-auto-fit-compact');
  }
  if (scrollWrapper && scrollWrapper.hasAttribute('data-table-fitted')) {
    scrollWrapper.removeAttribute('data-table-fitted');
  }
};

const fitSingleTable = (
  table: HTMLTableElement,
  fitCache: WeakMap<HTMLTableElement, TableFitSnapshot>,
  forceRefit: boolean
) => {
  if (shouldSkipTable(table)) return;

  const resolved = resolveTableContainer(table);
  if (!resolved) return;

  const { container, scrollWrapper } = resolved;
  const availableWidth = getAvailableInnerWidth(container);
  if (availableWidth < 120) return;

  const shape = computeTableShape(table);
  const prev = fitCache.get(table);

  // Fast path: skip reflow completely if container width & table shape did not change and table still fits
  if (
    !forceRefit &&
    prev &&
    Math.abs(prev.containerWidth - availableWidth) < 2 &&
    prev.colCount === shape.colCount &&
    prev.rowCount === shape.rowCount &&
    prev.contentHash === shape.contentHash
  ) {
    const currentRendered = table.getBoundingClientRect().width;
    if (currentRendered > 0 && currentRendered <= availableWidth + FIT_TOLERANCE_PX) {
      return;
    }
  }

  // Stage 0: Measure natural wrapped width at 100% scale
  resetTableFit(table, scrollWrapper);

  const naturalWidth = Math.ceil(Math.max(table.scrollWidth, table.getBoundingClientRect().width));
  if (naturalWidth <= availableWidth + FIT_TOLERANCE_PX) {
    if (scrollWrapper) {
      scrollWrapper.setAttribute('data-table-fitted', 'true');
    }
    fitCache.set(table, { containerWidth: availableWidth, ...shape });
    return;
  }

  // Stage 1: Compact padding & typography before scaling
  table.setAttribute('data-auto-fit-compact', 'true');
  const compactWidth = Math.ceil(Math.max(table.scrollWidth, table.getBoundingClientRect().width));
  if (compactWidth <= availableWidth + FIT_TOLERANCE_PX) {
    if (scrollWrapper) {
      scrollWrapper.setAttribute('data-table-fitted', 'true');
    }
    fitCache.set(table, { containerWidth: availableWidth, ...shape });
    return;
  }

  // Stage 2: Proportional zoom fit so all columns stay visible without horizontal scroll
  const targetWidth = Math.max(100, availableWidth - 2);
  let ratio = Math.max(MIN_ZOOM_RATIO, Math.min(1, targetWidth / compactWidth));
  table.style.zoom = ratio.toFixed(4);

  // One-pass refinement in case border/subpixel rounding leaves slight overflow
  const renderedWidth = table.getBoundingClientRect().width;
  if (renderedWidth > availableWidth + FIT_TOLERANCE_PX && renderedWidth > 0) {
    ratio = Math.max(MIN_ZOOM_RATIO, ratio * (targetWidth / renderedWidth));
    table.style.zoom = ratio.toFixed(4);
  }

  const finalWidth = table.getBoundingClientRect().width;
  if (scrollWrapper) {
    if (finalWidth <= availableWidth + 2) {
      scrollWrapper.setAttribute('data-table-fitted', 'true');
    } else {
      scrollWrapper.removeAttribute('data-table-fitted');
    }
  }

  fitCache.set(table, { containerWidth: availableWidth, ...shape });
};

const collectTablesFromNode = (node: Node, out: Set<HTMLTableElement>) => {
  if (node.nodeType !== Node.ELEMENT_NODE) return;
  const el = node as HTMLElement;
  if (el.tagName === 'TABLE') {
    out.add(el as HTMLTableElement);
    return;
  }
  const nested = el.getElementsByTagName('table');
  for (let i = 0; i < nested.length; i += 1) {
    out.add(nested[i] as HTMLTableElement);
  }
};

export function AutoFitTablesController() {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    let rafId: number | null = null;
    let debounceTimer: number | null = null;
    let settleTimer: number | null = null;
    let isApplying = false;
    let isPrinting = false;

    const fitCache = new WeakMap<HTMLTableElement, TableFitSnapshot>();
    const dirtyTables = new Set<HTMLTableElement>();
    let fitAllPending = false;
    let forcePending = false;

    let resizeObserver: ResizeObserver | null = null;
    const observedContainers = new Set<Element>();
    const observedWidths = new WeakMap<Element, number>();

    const pruneDisconnectedContainers = () => {
      if (!resizeObserver || observedContainers.size === 0) return;
      observedContainers.forEach((el) => {
        if (!el.isConnected) {
          resizeObserver!.unobserve(el);
          observedContainers.delete(el);
        }
      });
    };

    const observeContainerWidth = (el: Element | null) => {
      if (!resizeObserver || !el || !el.isConnected || observedContainers.has(el)) return;
      observedContainers.add(el);
      observedWidths.set(el, Math.round(el.getBoundingClientRect().width));
      resizeObserver.observe(el);
    };

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        if (isApplying || isPrinting) return;
        let widthChanged = false;
        for (const entry of entries) {
          if (!entry.target.isConnected) {
            resizeObserver?.unobserve(entry.target);
            observedContainers.delete(entry.target);
            continue;
          }
          const nextWidth = Math.round(entry.contentRect.width);
          const prevWidth = observedWidths.get(entry.target);
          if (prevWidth === undefined || Math.abs(nextWidth - prevWidth) >= 2) {
            observedWidths.set(entry.target, nextWidth);
            widthChanged = true;
          }
        }
        if (widthChanged) {
          fitAllPending = true;
          scheduleFit(false);
        }
      });
      observeContainerWidth(document.body);
      observeContainerWidth(document.querySelector('main'));
    }

    const flushFit = () => {
      if (isApplying || isPrinting) return;
      const runAll = fitAllPending;
      const force = forcePending;
      fitAllPending = false;
      forcePending = false;

      const targets: HTMLTableElement[] = runAll
        ? Array.from(document.querySelectorAll('table'))
        : Array.from(dirtyTables).filter((t) => t.isConnected);
      dirtyTables.clear();

      if (targets.length === 0) return;

      isApplying = true;
      try {
        pruneDisconnectedContainers();
        observeContainerWidth(document.querySelector('main'));
        for (const table of targets) {
          const resolved = resolveTableContainer(table);
          if (resolved) {
            observeContainerWidth(resolved.container);
          }
          fitSingleTable(table, fitCache, force);
        }
      } finally {
        isApplying = false;
      }
    };

    const scheduleFit = (withSettlePass = false) => {
      if (isApplying || isPrinting) return;
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
        }
        rafId = window.requestAnimationFrame(() => {
          rafId = null;
          flushFit();
        });
      }, 65);

      if (withSettlePass) {
        if (settleTimer !== null) {
          window.clearTimeout(settleTimer);
        }
        settleTimer = window.setTimeout(() => {
          settleTimer = null;
          fitAllPending = true;
          flushFit();
        }, 220);
      }
    };

    const handleBeforePrint = () => {
      isPrinting = true;
      const tables = document.getElementsByTagName('table');
      for (let i = 0; i < tables.length; i += 1) {
        tables[i].style.zoom = '';
      }
    };

    const handleAfterPrint = () => {
      isPrinting = false;
      fitAllPending = true;
      forcePending = true;
      scheduleFit(false);
    };

    const handleResize = () => {
      fitAllPending = true;
      scheduleFit(true);
    };

    // Observe only table-relevant DOM mutations (ignore unrelated inputs, dropdowns, tooltips, text nodes)
    const mutationObserver = new MutationObserver((mutations) => {
      if (isApplying || isPrinting) return;
      let hasTableImpact = false;

      for (const m of mutations) {
        if (m.type === 'childList') {
          const targetEl = m.target instanceof HTMLElement ? m.target : null;
          const parentTable = targetEl ? (targetEl.closest('table') as HTMLTableElement | null) : null;
          if (parentTable) {
            dirtyTables.add(parentTable);
            hasTableImpact = true;
            continue;
          }

          for (let i = 0; i < m.addedNodes.length; i += 1) {
            const beforeSize = dirtyTables.size;
            collectTablesFromNode(m.addedNodes[i], dirtyTables);
            if (dirtyTables.size > beforeSize) {
              hasTableImpact = true;
            }
          }
        } else if (m.type === 'attributes') {
          const targetEl = m.target instanceof HTMLElement ? m.target : null;
          if (!targetEl) continue;
          if (targetEl.tagName === 'TABLE') {
            dirtyTables.add(targetEl as HTMLTableElement);
            hasTableImpact = true;
          } else {
            const parentTable = targetEl.closest('table') as HTMLTableElement | null;
            if (parentTable) {
              dirtyTables.add(parentTable);
              hasTableImpact = true;
            } else {
              const nestedTables = targetEl.getElementsByTagName('table');
              if (nestedTables.length > 0) {
                for (let i = 0; i < nestedTables.length; i += 1) {
                  dirtyTables.add(nestedTables[i] as HTMLTableElement);
                }
                hasTableImpact = true;
              }
            }
          }
        }
      }

      if (hasTableImpact) {
        scheduleFit(false);
      }
    });

    mutationObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['class', 'hidden', 'open']
    });

    window.addEventListener('resize', handleResize, { passive: true });
    window.addEventListener('orientationchange', handleResize, { passive: true });
    window.addEventListener('beforeprint', handleBeforePrint);
    window.addEventListener('afterprint', handleAfterPrint);

    // Initial fit on mount
    fitAllPending = true;
    scheduleFit(true);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      mutationObserver.disconnect();
      if (resizeObserver) resizeObserver.disconnect();
      observedContainers.clear();
      dirtyTables.clear();
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, []);

  return null;
}
