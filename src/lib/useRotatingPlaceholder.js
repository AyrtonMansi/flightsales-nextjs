'use client';
import { useEffect, useState } from 'react';

export const AI_SEARCH_EXAMPLES = [
  'Cirrus SR22 under $700k',
  'Low-hours Robinson R44',
  'IFR turboprop in QLD',
  'Cessna 172 in NSW',
];

// Render a complete example in the first HTML response, including
// for buyers who prefer reduced motion.
export function useRotatingPlaceholder(examples = AI_SEARCH_EXAMPLES) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (examples.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = setInterval(() => setIndex(i => (i + 1) % examples.length), 6500);
    return () => clearInterval(timer);
  }, [examples.length]);
  return examples[index] || '';
}
