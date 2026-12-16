import { useEffect, useRef, useState } from 'react';
import { estimateSpeed } from '../lib/throughput';
import type { Sample } from '../lib/throughput';

// Bytes per second from the cumulative byte count, or null until it is known.
export function useThroughput(bytes: number): number | null {
  const samples = useRef<Sample[]>([]);
  const [speed, setSpeed] = useState<number | null>(null);
  useEffect(() => {
    samples.current.push({ t: performance.now(), bytes });
    if (samples.current.length > 60) samples.current.shift();
    setSpeed(estimateSpeed(samples.current));
  }, [bytes]);
  return speed;
}
