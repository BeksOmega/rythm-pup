export default {
  '*': 'biome ci --error-on-warnings --no-errors-on-unmatched',
  '*.{ts,tsx}': [() => 'tsc --noEmit', 'vitest related --run'],
};
