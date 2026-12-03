// Units & reservations (design/CrmInventory.dc.html): the projects' units by status, the units table (project, status
// and search in the URL), the selected unit (`?unit=<code>`) with its status, reservation, website preview and audit
// trail, and "Add unit" (bulk creation: `?add=generator|csv`). units.status is the single source of truth (Req §6):
// it changes only through src/server/inventory/*, and the website shows it at once.
// Data: src/server/inventory/screen.ts; actions: src/server/crm/inventory-api.ts.
import { crmTheme } from '@/components/crm/crm-document';
import { InventorySearch } from '@/components/crm/inventory/inventory-search';
import { InventoryView } from '@/components/crm/inventory/inventory-view';
import { CrmShell } from '@/components/crm/shell/crm-shell';
import { CrmThemeToggle } from '@/components/crm/theme-toggle';
import { inventoryHref, parseInventoryQuery } from '@/lib/crm/inventory';
import { requireScreen } from '@/server/auth/guards';
import { db } from '@/server/db/client';
import { loadInventory } from '@/server/inventory/screen';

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

export default async function InventoryPage({ searchParams }: PageProps<'/admin/inventory'>) {
  const user = await requireScreen('inventory');
  const query = parseInventoryQuery(await searchParams);
  const [data, theme] = await Promise.all([loadInventory(db, user, query), crmTheme()]);
  return (
    <CrmShell
      screen="inventory"
      user={user}
      header={
        <header className="top">
          <InventorySearch query={data.query} />
          <a className="btn btn-ghost" href={data.links.listings}>
            Edit listing content
          </a>
          <CrmThemeToggle initial={theme} />
          {data.perms.create && (
            <a className="btn btn-gold" href={inventoryHref({ ...data.query, add: 'generator', act: '' })}>
              {PLUS}Add unit
            </a>
          )}
        </header>
      }
    >
      <InventoryView key={data.query.add} data={data} />
    </CrmShell>
  );
}
