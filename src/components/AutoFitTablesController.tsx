import { useEffect } from 'react';

const MIN_ZOOM_RATIO = 0.45;
const FIT_TOLERANCE_PX = 1.5;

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

const resolveTableContainer = (table: HTMLTableElement): { container: HTMLElement; scrollWrapper: HTMLElement | null } | null => {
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
  if (table.hasAttribute('data-no-autofit')) return true;
  if (table.closest('.isolated-print-modal-root')) return true;
  if (table.closest('[data-no-autofit="true"]')) return true;
  // Skip hidden / detached tables
  if (table.offsetParent === null && window.getComputedStyle(table).position !== 'fixed') {
    return true;
  }
  return false;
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

const fitSingleTable = (table: HTMLTableElement) => {
  if (shouldSkipTable(table)) return;

  const resolved = resolveTableContainer(table);
  if (!resolved) return;

  const { container, scrollWrapper } = resolved;
  const availableWidth = getAvailableInnerWidth(container);
  if (availableWidth < 120) return;

  // Stage 0: Measure natural wrapped width at 100% scale
  resetTableFit(table, scrollWrapper);

  const naturalWidth = Math.ceil(Math.max(table.scrollWidth, table.getBoundingClientRect().width));
  if (naturalWidth <= availableWidth + FIT_TOLERANCE_PX) {
    if (scrollWrapper) {
      scrollWrapper.setAttribute('data-table-fitted', 'true');
    }
    return;
  }

  // Stage 1: Compact padding & typography before scaling
  table.setAttribute('data-auto-fit-compact', 'true');
  const compactWidth = Math.ceil(Math.max(table.scrollWidth, table.getBoundingClientRect().width));
  if (compactWidth <= availableWidth + FIT_TOLERANCE_PX) {
    if (scrollWrapper) {
      scrollWrapper.setAttribute('data-table-fitted', 'true');
    }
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
};

export function AutoFitTablesController() {
  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    let rafId: number | null = null;
    let debounceTimer: number | null = null;
    let settleTimer: number | null = null;
    let isApplying = false;
    let isPrinting = false;

    let resizeObserver: ResizeObserver | null = null;
    const observedWidths = new WeakMap<Element, number>();
    const observeContainerWidth = (el: Element | null) => {
      if (!resizeObserver || !el || observedWidths.has(el)) return;
      observedWidths.set(el, Math.round(el.getBoundingClientRect().width));
      resizeObserver.observe(el);
    };

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver((entries) => {
        if (isApplying || isPrinting) return;
        let widthChanged = false;
        for (const entry of entries) {
          const nextWidth = Math.round(entry.contentRect.width);
          const prevWidth = observedWidths.get(entry.target);
          if (prevWidth === undefined || Math.abs(nextWidth - prevWidth) >= 2) {
            observedWidths.set(entry.target, nextWidth);
            widthChanged = true;
          }
        }
        if (widthChanged) {
          scheduleFit(false);
        }
      });
      observeContainerWidth(document.body);
      observeContainerWidth(document.querySelector('main'));
    }

    const fitAllTables = () => {
      if (isApplying || isPrinting) return;
      isApplying = true;
      try {
        observeContainerWidth(document.querySelector('main'));
        const tables = Array.from(document.querySelectorAll('table'));
        // Process outer tables before nested tables so nested containers have stable widths
        for (const table of tables) {
          const resolved = resolveTableContainer(table);
          if (resolved) {
            observeContainerWidth(resolved.container);
          }
          fitSingleTable(table);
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
          fitAllTables();
        });
      }, 40);

      if (withSettlePass) {
        if (settleTimer !== null) {
          window.clearTimeout(settleTimer);
        }
        settleTimer = window.setTimeout(() => {
          settleTimer = null;
          fitAllTables();
        }, 220);
      }
    };

    const handleBeforePrint = () => {
      isPrinting = true;
      const tables = Array.from(document.querySelectorAll('table'));
      for (const table of tables) {
        table.style.zoom = '';
      }
    };

    const handleAfterPrint = () => {
      isPrinting = false;
      scheduleFit(false);
    };

    const handleResize = () => {
      scheduleFit(true);
    };

    // Observe DOM additions/removals and visibility class changes (never observing style/data-auto-fit attributes)
    const mutationObserver = new MutationObserver((mutations) => {
      if (isApplying || isPrinting) return;
      let shouldRefit = false;
      for (const m of mutations) {
        if (m.type === 'childList') {
          if (m.addedNodes.length > 0 || m.removedNodes.length > 0) {
            shouldRefit = true;
            break;
          }
        } else if (m.type === 'attributes') {
          const target = m.target as HTMLElement | null;
          if (target && (target.tagName === 'TABLE' || target.querySelector('table'))) {
            shouldRefit = true;
            break;
          }
        }
      }
      if (shouldRefit) {
        scheduleFit(true);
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
    scheduleFit(true);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (debounceTimer !== null) window.clearTimeout(debounceTimer);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
      mutationObserver.disconnect();
      if (resizeObserver) resizeObserver.disconnect();
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleResize);
      window.removeEventListener('beforeprint', handleBeforePrint);
      window.removeEventListener('afterprint', handleAfterPrint);
    };
  }, []);

  return null;
}
