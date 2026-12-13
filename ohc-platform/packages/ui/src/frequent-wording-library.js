export function contradictsOutcome(text, outcome) {
  const unfit = /\b(?:unfit|not\s+fit)\b/i.test(text);
  return outcome === 'Fit' ? unfit : outcome === 'Unfit' ? /\bfit\b/i.test(text) && !unfit : false;
}

export function frequentOptions(library, key, { variables = {}, readings, outcome } = {}) {
  return (library?.groups?.[key]?.options || []).flatMap(option => {
    if (contradictsOutcome(option.text, outcome)) return [];
    if (option.reading_patterns && (!readings || !option.reading_patterns.some(pattern => pattern.every((value, i) => value === String(readings[i] || '').trim().toUpperCase())))) return [];
    let missing = false;
    const text = option.text.replace(/\{([^{}]+)\}/g, (_, token) => {
      const value = variables[token];
      if (value === undefined || value === null || String(value).trim() === '') { missing = true; return ''; }
      return String(value);
    });
    return missing ? [] : [{ ...option, text }];
  }).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text)).slice(0, 10);
}
