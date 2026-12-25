export const CATALOG_LINE = /^\s*"?[\w.-]+"?\s*:\s*\{\s*"?message"?\s*:/;

export const CATALOG_ENTRY =
  /["']?[\w$.-]+["']?\s*:\s*\{\s*["']?message["']?\s*:\s*(["'])(?:[^"'\\]|\\.|(?!\1)["'])*\1\s*(?:,\s*["']?(?:placeholders|description)["']?\s*:\s*(?:\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}|(["'])(?:[^"'\\]|\\.)*\2)\s*)*\}\s*,?/g;

export const stripCatalog = (text) =>
  text
    .replace(CATALOG_ENTRY, "")
    .split("\n")
    .filter((l) => !CATALOG_LINE.test(l))
    .join("\n");
