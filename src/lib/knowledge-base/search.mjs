export function searchTerms(query) {
  return [...new Set(query.toLowerCase().split(/\s+/u).filter(Boolean))];
}

export function searchPattern(terms) {
  if (!terms.length) return null;
  const alternatives = [...terms].sort((a, b) => b.length - a.length)
    .map(term => /^\d+$/u.test(term)
      ? `(?<![0-9])${term}(?![0-9])`
      : term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`(${alternatives.join('|')})`, 'iu');
}
