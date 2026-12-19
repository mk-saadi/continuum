'use strict';

// Read literal comparisons and membership declarations without evaluating Jinja.
function templateReasoningEfforts(template) {
  const efforts = [];
  const aliases = [...template.matchAll(/\bset\s+(\w+)\s*=\s*reasoning_effort\s*\|\s*default\s*\(/g)].map(match => match[1]);
  for (const match of template.replace(/\b\w+\b/g, word => aliases.includes(word) ? 'reasoning_effort' : word).matchAll(/\breasoning_effort\s*(?:==\s*(['"])(.*?)\1|(?:not\s+)?in\s*[([]([^\])]*?)[)\]])/g)) {
    if (match[2] !== undefined) efforts.push(match[2]);
    else {
      const list = match[3];
      // Only literal lists count; expressions may contain unrelated strings.
      if (!/^\s*(['"])[^'"]*\1(?:\s*,\s*(['"])[^'"]*\2)*\s*,?\s*$/.test(list)) continue;
      for (const value of list.matchAll(/(['"])(.*?)\1/g)) efforts.push(value[2]);
    }
  }
  return [...new Set(efforts)].filter(Boolean);
}

module.exports = { templateReasoningEfforts };
