export interface PageMatch {
  originalPage: number | null;
  modifiedPage: number | null;
  uncertain: boolean;
}

/**
 * Align only unique, nonempty exact-text anchors. Gaps are paired in order;
 * those pairs are estimates, not evidence that pages are visually identical.
 */
export function alignPages(
  original: ReadonlyArray<{ text: string }>,
  modified: ReadonlyArray<{ text: string }>,
  contentAligned = false
): PageMatch[] {
  const normalize = (text: string) => text.normalize('NFKC').replace(/\s+/g, ' ').trim();
  const oldText = original.map(page => normalize(page.text));
  const newText = modified.map(page => normalize(page.text));

  if (!contentAligned) {
    return Array.from({ length: Math.max(original.length, modified.length) }, (_, i) => ({
      originalPage: i < original.length ? i + 1 : null,
      modifiedPage: i < modified.length ? i + 1 : null,
      uncertain: false,
    }));
  }

  const locations = (texts: string[]) => {
    const map = new Map<string, number>();
    texts.forEach((text, i) => {
      if (text) map.set(text, map.has(text) ? -1 : i);
    });
    return map;
  };
  const oldLocations = locations(oldText);
  const newLocations = locations(newText);
  const candidates: Array<{ old: number; revised: number }> = [];
  oldText.forEach((text, i) => {
    const revised = newLocations.get(text);
    if (text && oldLocations.get(text) === i && revised !== undefined && revised >= 0) {
      candidates.push({ old: i, revised });
    }
  });

  // Longest increasing subsequence avoids quadratic page-by-page matching.
  const tails: number[] = [];
  const previous = new Array<number>(candidates.length).fill(-1);
  candidates.forEach((candidate, i) => {
    let low = 0;
    let high = tails.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (candidates[tails[mid]].revised < candidate.revised) low = mid + 1;
      else high = mid;
    }
    if (low > 0) previous[i] = tails[low - 1];
    tails[low] = i;
  });
  const anchors: typeof candidates = [];
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = previous[i]) {
    anchors.push(candidates[i]);
  }
  anchors.reverse();

  const matches: PageMatch[] = [];
  let old = 0;
  let revised = 0;
  for (const anchor of [...anchors, { old: original.length, revised: modified.length }]) {
    while (old < anchor.old || revised < anchor.revised) {
      const originalPage = old < anchor.old ? ++old : null;
      const modifiedPage = revised < anchor.revised ? ++revised : null;
      matches.push({ originalPage, modifiedPage, uncertain: true });
    }
    if (old < original.length && revised < modified.length) {
      matches.push({ originalPage: ++old, modifiedPage: ++revised, uncertain: false });
    }
  }
  return matches;
}

export function pageMatchLabel(match: PageMatch): string {
  const kind = match.originalPage === null ? 'Possible insertion: '
    : match.modifiedPage === null ? 'Possible deletion: ' : '';
  return `${kind}Original ${match.originalPage ?? '—'} / Modified ${match.modifiedPage ?? '—'}`;
}
