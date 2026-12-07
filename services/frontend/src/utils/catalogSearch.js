export function catalogTextIncludes(text, query) {
  const dottedText = text.replaceAll('İ', 'i');
  const dottedQuery = query.replaceAll('İ', 'i');
  return dottedText.toLowerCase().includes(dottedQuery.toLowerCase())
    || dottedText.replaceAll('I', 'ı').toLowerCase().includes(dottedQuery.replaceAll('I', 'ı').toLowerCase());
}
