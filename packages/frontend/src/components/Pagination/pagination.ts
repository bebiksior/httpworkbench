export type PageItem = number | "gap";

export const DEFAULT_PAGE_SIZE = 20;

export const parsePage = (raw: unknown): number => {
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return 1;
  return Math.max(1, Number(raw));
};

export const pageCountFor = (total: number, size: number) =>
  Math.max(1, Math.ceil(total / size));

export const clampPage = (page: number, pageCount: number) =>
  Math.min(Math.max(page, 1), Math.max(pageCount, 1));

export const pageRangeText = (page: number, size: number, total: number) => {
  const from = total === 0 ? 0 : (page - 1) * size + 1;
  const to = Math.min(total, page * size);
  return `${from.toLocaleString()}–${to.toLocaleString()} of ${total.toLocaleString()}`;
};

export const pageItems = (page: number, pageCount: number): PageItem[] => {
  if (pageCount <= 7) {
    return Array.from({ length: pageCount }, (_, i) => i + 1);
  }

  const shown = new Set([1, pageCount, page - 1, page, page + 1]);
  if (page <= 3) [2, 3, 4].forEach((p) => shown.add(p));
  if (page >= pageCount - 2) {
    [pageCount - 3, pageCount - 2, pageCount - 1].forEach((p) => shown.add(p));
  }

  const pages = [...shown]
    .filter((p) => p >= 1 && p <= pageCount)
    .sort((a, b) => a - b);

  const items: PageItem[] = [];
  let previous = 0;
  for (const p of pages) {
    if (p - previous === 2) items.push(p - 1);
    else if (p - previous > 2) items.push("gap");
    items.push(p);
    previous = p;
  }
  return items;
};
