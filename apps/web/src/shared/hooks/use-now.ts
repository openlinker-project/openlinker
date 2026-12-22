/**
 * useNow (#4553)
 *
 * The current time, re-read on an interval, so a Start page left open on a
 * warehouse screen keeps its "by 09:12", its sales cut-off and its day moving
 * instead of freezing at the moment it mounted.
 *
 * @module shared/hooks
 */
import { useEffect, useState } from 'react';

export function useNow(intervalMs: number): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}
