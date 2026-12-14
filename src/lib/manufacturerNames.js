// Listings created with the original select may use a shorter name.
// Use one catalogue chip but include both names in the database filter.
const aliases = new Map([
  ['Robinson', 'Robinson Helicopter'],
  ['Diamond', 'Diamond Aircraft'],
  ['Sling', 'Sling Aircraft'],
  ['BRM Aero', 'Bristell'],
]);

export function catalogueName(name) {
  return aliases.get(name) ?? name;
}

export function manufacturerValues(names) {
  if (!Array.isArray(names) || names.length === 0) return [];
  const values = new Set(names.map(catalogueName));
  for (const [previous, current] of aliases) {
    if (values.has(current)) values.add(previous);
  }
  return [...values];
}
