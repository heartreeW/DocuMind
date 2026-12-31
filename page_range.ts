// An empty selection means all pages. Keep natural document order so that
// adjacent tables and comparison anchors always refer to the original PDF.
export function pageNumbers(input: string, total = 300): number[] | null {
  if (!input.trim()) return [];
  const result = new Set<number>();
  for (const part of input.normalize("NFKC").split(/[,、]/)) {
    const match = /^\s*(\d{1,3})(?:\s*[-–—~至]\s*(\d{1,3}))?\s*$/.exec(part);
    if (!match) return null;
    const first = Number(match[1]),
      last = Number(match[2] ?? first);
    if (first < 1 || last < first || last > total || last > 300) return null;
    for (let i = first; i <= last; i++) result.add(i);
  }
  return [...result].sort((a, b) => a - b);
}
