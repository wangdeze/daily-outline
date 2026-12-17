import { useEffect, useState } from 'react';
import { getTodayKey } from './date';

/** Update only this mounted page. Resume checks cover sleep and suspended timers. */
export function useToday() {
  const [today, setToday] = useState(getTodayKey);
  useEffect(() => {
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === 'hidden') return;
      setToday(getTodayKey());
      const now = new Date();
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      // Recheck the local clock occasionally in case the user changes time zones.
      timer = window.setTimeout(refresh, Math.min(60_000, midnight.getTime() - now.getTime() + 25));
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, []);
  return today;
}
