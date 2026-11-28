// Matches PrimeVue's striped DataTable, which costs ~70 kB gzip for two small lists.
export const tableClasses = {
  table:
    "w-full border-separate border-spacing-0 text-left text-surface-700 dark:text-surface-0",
  headerCell:
    "border-b border-surface-200 bg-surface-0 px-4 py-3 text-start font-semibold dark:border-surface-800 dark:bg-surface-900",
  row: "bg-surface-0 even:bg-surface-50 dark:bg-surface-900 dark:even:bg-surface-950",
  bodyCell: "border-b border-surface-200 px-4 py-3 dark:border-surface-800",
};
