// Tile colours for the counter, which is always on its dark roast theme.
// Earthy tones to match the RUST palette, chosen to stay readable as a tint
// behind light text and to differ from each other. Ochre leads, so the most
// common first category isn't confused with the terracotta selection colour,
// and none is close to the coral warning colour.
const PALETTE = ["#d2a456", "#93b07f", "#cf8f8f", "#7fa6a0", "#b38aae", "#c9b08a", "#8e9fc0", "#b97a5e"];

/**
 * One colour per category, assigned in alphabetical order, so every category
 * gets a different colour until there are more categories than colours.
 * Adding a category can shift the ones after it alphabetically.
 */
export function categoryColors(categories: string[]): Map<string, string> {
  const sorted = Array.from(new Set(categories)).sort((a, b) => a.localeCompare(b));
  return new Map(sorted.map((c, i) => [c, PALETTE[i % PALETTE.length]]));
}
