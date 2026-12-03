'use client';
/** @jsxImportSource @/lib/copy */
// The launch spotlight's "Days to launch" (Projects.dc.html `launchDays`): the whole days left until the launch,
// rounded up. The server renders the count for its own clock (`serverDays`) and hydration reuses that value, so the
// markup always matches; the browser then shows the count for its own clock and updates it every minute. The figure
// sits in a fixed-width box (`.cd > div`, min-width 84px), so a changed count moves nothing around it.
import { useSyncExternalStore } from 'react';
import { daysUntil } from '@/lib/site/project-search';

const subscribe = (tick: () => void) => {
  const timer = setInterval(tick, 60_000);
  return () => clearInterval(timer);
};

export function LaunchDays({ launchAt, serverDays }: { launchAt: string; serverDays: number }) {
  const days = useSyncExternalStore(
    subscribe,
    () => daysUntil(launchAt, Date.now()),
    () => serverDays,
  );
  return <>{days}</>;
}
