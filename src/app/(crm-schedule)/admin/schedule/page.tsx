// Follow-ups & site visits (design/CrmSchedule.dc.html): the week calendar of site visits (prev / next / this week and
// the Agent filter in the URL), a visit's details with its status, outcome, reschedule and WhatsApp reminder, the
// create form ("New site visit"; CrmLead's "+ Schedule" opens it for its lead), and the follow-up tasks by due tab.
// Data: src/server/visits/schedule.ts; actions: src/server/crm/schedule-api.ts (visits) and the customer profile's
// task endpoint (a task's tick). Agents see the visits they lead and the tasks they own.
import { crmTheme } from '@/components/crm/crm-document';
import { ScheduleSearch } from '@/components/crm/schedule/schedule-search';
import { ScheduleView } from '@/components/crm/schedule/schedule-view';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { parseScheduleQuery, scheduleHref } from '@/lib/crm/schedule';
import { requireScreen } from '@/server/auth/guards';
import { db } from '@/server/db/client';
import { loadSchedule } from '@/server/visits/schedule';

export const dynamic = 'force-dynamic';

const PLUS = (
  <svg
    width="16"
    height="16"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2.4"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <path d="M12 5v14M5 12h14"></path>
  </svg>
);

export default async function SchedulePage({ searchParams }: PageProps<'/admin/schedule'>) {
  const user = await requireScreen('schedule');
  const query = parseScheduleQuery(await searchParams);
  const [data, theme] = await Promise.all([loadSchedule(db, user, query), crmTheme()]);
  return (
    <CrmShell
      screen="schedule"
      user={user}
      header={
        <header className="top">
          <ScheduleSearch query={data.query} />
          <CrmThemeToggle initial={theme} />
          {data.canCreate && (
            <a className="btn btn-gold" href={scheduleHref({ ...data.query, create: '1' })}>
              {PLUS}New site visit
            </a>
          )}
        </header>
      }
    >
      <ScheduleView data={data} />
    </CrmShell>
  );
}
