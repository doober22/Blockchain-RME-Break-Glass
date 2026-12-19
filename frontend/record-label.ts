export function recordCategoryLabel(categoryCode?: number) {
  if (categoryCode === 1) return "Triage";
  if (categoryCode === 2) return "Riwayat Medis";
  return categoryCode === undefined ? "Rekam medis" : `Kategori ${categoryCode}`;
}
