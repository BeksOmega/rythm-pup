export default {
  '*.{ts,tsx}': [() => 'tsc --noEmit', 'vitest related --run'],
};
