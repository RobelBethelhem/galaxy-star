'use client';
/** @jsxImportSource @/lib/copy */
// The quick view (Properties.dc.html `.qv`): gallery, key facts, the floor plans of every unit type in the listing's
// project (or a villa's floors), amenities, verification, and the enquiry panel. Its modes are request info, book a
// viewing (day picker), brochure, payment plan, and the waitlist for reserved and sold homes; each sends its lead
// through POST /api/leads with the listing, the chosen plan's unit type, the current filters and the compared IDs.
import { useRef, useState } from 'react';
import { ChromeLink } from '@/components/site/chrome/chrome-link';
import { MediaImage } from '@/components/site/media-image';
import { PlanDrawing } from '@/components/site/plan-drawing';
import { submitCapture, type WebsiteFormKey } from '@/lib/capture-client';
import { captureErrorMessage, hasPhoneDigits } from '@/lib/site/form-errors';
import { localizeHref } from '@/lib/site/l10n';
import {
  etbShort,
  listingBeds,
  monthlyText,
  priceLabel,
  STATUS_TEXT,
  typeTabLabel,
  viewingDays,
  type SearchListing,
} from '@/lib/site/property-search';
import { HEART_PATH, homeTitle } from './listing-card';
import { useProperties, type EnquiryMode, type QuickViewState } from './state';
import { useDialog } from './use-dialog';

/** [mode, button, call to action, confirmation title] (Properties.dc.html `modes`, `qDoneTitle`). */
const MODES: [EnquiryMode, string, string, string][] = [
  ['info', 'Request info', 'Send enquiry', 'Enquiry received'],
  ['view', 'Book viewing', 'Request viewing', 'Viewing requested'],
  ['bro', 'Brochure', 'Send me the brochure', 'Brochure on its way'],
  ['plan', 'Payment plan', 'Send me this payment plan', 'Payment plan on its way'],
  ['wait', 'Waitlist', 'Join the waitlist', 'You are on the waitlist'],
];
const FORM: Record<EnquiryMode, WebsiteFormKey> = {
  info: 'request_info',
  view: 'book_viewing',
  bro: 'brochure',
  plan: 'payment_plan',
  wait: 'waitlist',
};
const ENQUIRY_ERROR = 'Add your name and a reachable number.';

/** The visitor's name and number, kept while the page is open so the next home's form is filled in. */
type Contact = { name: string; phone: string };

export function QuickView() {
  const p = useProperties();
  const [contact, setContact] = useState<Contact>({ name: '', phone: '' });
  const view = p.quickView;
  const listing = view ? p.data.listings.find((l) => l.id === view.id) : undefined;
  if (!view || !listing) return null;
  return <Sheet listing={listing} view={view} contact={contact} setContact={setContact} />;
}

function Sheet({
  listing: l,
  view,
  contact,
  setContact,
}: {
  listing: SearchListing;
  view: QuickViewState;
  contact: Contact;
  setContact: (c: Contact) => void;
}) {
  const p = useProperties();
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, p.closeQuickView, '.qv-top .icon-btn');

  const saved = !!p.saved[l.id];
  const comparing = p.compare.includes(l.id);
  const [status, statusCls] = STATUS_TEXT[l.status];
  const group = p.data.planGroups[l.plans];
  const tabs = group?.tabs ?? [];
  const tabIndex = Math.min(view.plan, Math.max(tabs.length - 1, 0));
  const tab = tabs[tabIndex];
  const rooms = (tab && p.data.floorPlans[tab.floorPlanId]) || [];
  const drawing = tab ? p.data.floorPlanDrawings[tab.floorPlanId] : undefined;
  const floors = !!group?.floors;
  const planArea = floors ? rooms.reduce((sum, r) => sum + r.areaM2, 0) : (tab?.area ?? 0);
  const planPriceEtb = floors ? l.price : (tab?.price ?? null);
  const planPrice = planPriceEtb === null ? 'on request' : etbShort(planPriceEtb / 1_000_000);
  const planHint = floors
    ? 'Switch between floors'
    : tabs.length > 1
      ? `${tabs.length} unit types in this project`
      : 'Unit layout';
  const thumbs = l.gallery.slice(1, 5);
  const main = l.gallery[view.shot] ?? l.image;

  return (
    <div ref={ref} className="qv" role="dialog" aria-modal="true" aria-label={homeTitle(l)}>
      <button type="button" className="scrim" tabIndex={-1} aria-label="Close" onClick={p.closeQuickView} />
      <div className="sheet" data-lenis-prevent="1">
        <div className="qv-top">
          <span className="mini" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
            <span>Properties</span>
            <span aria-hidden="true">/</span>
            <span>{typeTabLabel(l.category)}</span>
            <span aria-hidden="true">/</span>
            <strong className="t-ink">{l.name}</strong>
          </span>
          <span style={{ display: 'flex', gap: '8px' }}>
            {l.allowCompare && (
              <button
                type="button"
                className={comparing ? 'fbtn on' : 'fbtn'}
                onClick={() => p.toggleCompare(l.id)}
                aria-pressed={comparing}
              >
                {comparing ? '✓ Comparing' : '+ Compare'}
              </button>
            )}
            <button
              type="button"
              className={saved ? 'heart on' : 'heart'}
              onClick={() => p.toggleSaved(l.id)}
              aria-label={`${saved ? 'Remove' : 'Save'} ${homeTitle(l)}`}
              aria-pressed={saved}
              style={{ position: 'static' }}
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d={HEART_PATH} />
              </svg>
            </button>
            <button type="button" className="icon-btn" aria-label="Close" onClick={p.closeQuickView}>
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M6 6l12 12M18 6L6 18" />
              </svg>
            </button>
          </span>
        </div>
        <div className="qv-gal">
          <div className="qv-main">
            {main && (
              <MediaImage
                media={main}
                alt={`${l.unitName} — photo ${view.shot + 1}`}
                sizes="(max-width: 860px) 100vw, 820px"
              />
            )}
            <span className={statusCls} style={{ position: 'absolute', top: '16px', left: '16px' }}>
              {status}
            </span>
            <span className="typeb">{`${l.type} · ${l.completion}`}</span>
          </div>
          <div className="qv-side">
            {thumbs.map((img, i) => (
              <button
                key={`${img.url}-${i}`}
                type="button"
                className={view.shot === i + 1 ? 'qv-th on' : 'qv-th'}
                onClick={() => p.updateQuickView({ shot: view.shot === i + 1 ? 0 : i + 1 })}
                aria-label={`Show photo ${i + 2}`}
                aria-pressed={view.shot === i + 1}
              >
                <MediaImage media={img} alt="" sizes="(max-width: 860px) 25vw, 200px" />
              </button>
            ))}
          </div>
        </div>
        <div className="qv-body">
          <div style={{ flex: '999 1 560px', minWidth: '0', display: 'flex', flexDirection: 'column', gap: '24px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <span className="kicker">{`${l.area} · ${l.type} · ${l.id}`}</span>
              <h2
                className="disp"
                style={{ margin: '0', fontSize: 'clamp(26px, 2.8vw, 38px)', fontWeight: '400', lineHeight: '1.12' }}
              >
                {`${l.unitName} · ${l.name}`}
              </h2>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 24px', alignItems: 'baseline' }}>
                <span className="price" style={{ fontSize: '28px' }}>
                  {priceLabel(l)}
                </span>
                <span className="t-muted" style={{ fontSize: '14px' }}>
                  {monthlyText(l)}
                </span>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '10px' }}>
              <div className="kf">
                <span className="k">Bedrooms</span>
                <span className="v">{listingBeds(l)}</span>
              </div>
              <div className="kf">
                <span className="k">Bathrooms</span>
                <span className="v">{l.baths}</span>
              </div>
              <div className="kf">
                <span className="k">Size</span>
                <span className="v">{`${l.m2} m²`}</span>
              </div>
              <div className="kf">
                <span className="k">Completion</span>
                <span className="v">{l.completion}</span>
              </div>
              <div className="kf">
                <span className="k">Payment plan</span>
                <span className="v">{l.plan ? 'Available' : 'On request'}</span>
              </div>
              <div className="kf">
                <span className="k">Title</span>
                <span className="v t-ok">Verified</span>
              </div>
            </div>
            <p className="t-ink2" style={{ margin: '0', fontSize: '16px', lineHeight: '1.8' }}>
              {l.description}
            </p>
            {tab && (
              <section className="panel" aria-labelledby="qv-fp">
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: '12px',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                  }}
                >
                  <h3 id="qv-fp" className="h3" style={{ fontSize: '20px' }}>
                    {`Floor plans · ${group!.name}`}
                  </h3>
                  <span className="mini">{planHint}</span>
                </div>
                <div className="ptabs" role="tablist" aria-label="Floor plan">
                  {tabs.map((t, i) => (
                    <button
                      key={`${t.unitType}-${t.label}`}
                      type="button"
                      role="tab"
                      aria-selected={i === tabIndex}
                      className={i === tabIndex ? 'ptab on' : 'ptab'}
                      onClick={() => p.updateQuickView({ plan: i })}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 24px', fontSize: '14px' }}>
                  <span className="t-muted">
                    {'Plan: '}
                    <strong className="t-ink">{tab.label}</strong>
                  </span>
                  <span className="t-muted">
                    {'Area: '}
                    <strong className="t-ink">{`${planArea} m²`}</strong>
                  </span>
                  <span className="t-muted">
                    {'From: '}
                    <strong className="t-gold">{`ETB ${planPrice}`}</strong>
                  </span>
                </div>
                {drawing ? (
                  <PlanDrawing drawing={drawing} alt={`Floor plan: ${tab.label}${floors ? ` of ${l.unitName}` : ''}`} />
                ) : (
                  <div
                    className="plan"
                    role="img"
                    aria-label={`Indicative floor plan: ${tab.label}${floors ? ` of ${l.unitName}` : ''}`}
                  >
                    {rooms.map((r, i) => (
                      <div
                        key={`${tabIndex}-${r.name}-${i}`}
                        className="room"
                        style={{ gridColumn: r.column, gridRow: r.row, animationDelay: `${(i * 0.05).toFixed(2)}s` }}
                      >
                        <span className="n">{r.name}</span>
                        <span className="a">{`${r.areaM2} m²`}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div
                  style={{
                    display: 'flex',
                    gap: '10px',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <span className="mini">
                    {drawing
                      ? 'Approved plans are shared during verification.'
                      : 'Indicative layout — approved plans are shared during verification.'}
                  </span>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() =>
                      p.updateQuickView({ mode: l.status === 'available' ? 'plan' : 'info', round: view.round + 1 })
                    }
                  >
                    Enquire about this plan
                  </button>
                </div>
              </section>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <h3 className="h3" style={{ fontSize: '20px' }}>
                Amenities
              </h3>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {l.amenities.map((a) => (
                  <span key={a} className="amen-chip">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M5 12l5 5L20 7" />
                    </svg>
                    {a}
                  </span>
                ))}
              </div>
            </div>
            <div className="panel" style={{ gap: '12px', padding: '20px' }}>
              <strong style={{ fontSize: '15px' }}>Verification</strong>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                  gap: '10px',
                  fontSize: '13px',
                }}
              >
                {['Title deed checked', 'Permit & plans matched', 'Encumbrance check'].map((check) => (
                  <span key={check} style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <span className="tick" style={{ width: '22px', height: '22px' }}>
                      ✓
                    </span>
                    {check}
                  </span>
                ))}
              </div>
            </div>
            <ChromeLink className="lnk" href={localizeHref(`/properties/${l.id}`, p.locale)}>
              Open the full property page →
            </ChromeLink>
          </div>
          <aside style={{ flex: '1 1 340px', minWidth: '0', position: 'sticky', top: '76px' }}>
            <div className="glowb">
              <div className="inner" style={{ padding: '22px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <Enquiry
                  key={`${l.id}-${view.round}`}
                  listing={l}
                  contact={contact}
                  setContact={setContact}
                  mode={view.mode}
                  planLabel={tab?.label ?? ''}
                  planPrice={planPrice}
                  unitType={tab?.unitType}
                  floorPlanId={tab?.floorPlanId}
                />
              </div>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

/** The quick view's enquiry panel (Properties.dc.html `qModes` … `qReset`). */
function Enquiry({
  listing: l,
  contact: { name, phone },
  setContact,
  mode,
  planLabel,
  planPrice,
  unitType,
  floorPlanId,
}: {
  listing: SearchListing;
  contact: Contact;
  setContact: (c: Contact) => void;
  mode: EnquiryMode;
  planLabel: string;
  planPrice: string;
  unitType?: string;
  floorPlanId?: string;
}) {
  const p = useProperties();
  const [day, setDay] = useState(1);
  const [days] = useState(() => viewingDays(new Date()));
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<{ fields: Record<string, string>; text: string } | null>(null);
  const [done, setDone] = useState<{ mode: EnquiryMode; reference: string; day: number } | null>(null);
  const busy = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  const available = l.status === 'available';
  const modes = MODES.filter(([id]) => (available ? id !== 'wait' : id === 'wait' || id === 'info' || id === 'bro'));
  const current = MODES.find(([id]) => id === mode) ?? MODES[0]!;
  const nameValid = name.trim().length > 1;
  const phoneValid = hasPhoneDigits(phone);
  const nameBad = tried && (!nameValid || !!serverError?.fields.name);
  const phoneBad = tried && (!phoneValid || !!serverError?.fields.phone);
  const localError = tried && !(nameValid && phoneValid);
  const error = localError ? ENQUIRY_ERROR : (serverError?.text ?? null);

  const submit = async () => {
    if (busy.current) return;
    if (!(nameValid && phoneValid)) {
      setTried(true);
      setServerError(null);
      (nameValid ? phoneRef : nameRef).current?.focus();
      return;
    }
    busy.current = true;
    const fields = { name: name.trim(), phone: phone.trim() };
    const res = await submitCapture(FORM[mode], {
      fields: mode === 'view' ? { ...fields, date: days[day]!.iso } : fields,
      context: {
        listingId: l.id,
        ...(unitType && { unitType }),
        ...(floorPlanId && { floorPlanId }),
        ...(mode === 'plan' && { currency: 'ETB' as const }),
        filters: p.leadFilters(),
        ...(p.compare.length && { compared: p.compare }),
      },
    });
    busy.current = false;
    if (res.ok) {
      setDone({ mode, reference: res.reference ?? '', day });
      setTried(false);
      return;
    }
    const errors = res.errors ?? {};
    setTried(true);
    setServerError({
      fields: errors,
      text: errors.name || errors.phone ? ENQUIRY_ERROR : (Object.values(errors)[0] ?? captureErrorMessage(res.error)),
    });
  };

  if (done) {
    const title = MODES.find(([id]) => id === done.mode)![3];
    const text =
      done.mode === 'view'
        ? `We will confirm ${days[done.day]!.dow} ${days[done.day]!.date} on WhatsApp.`
        : 'Your advisor will contact you on WhatsApp shortly.';
    return (
      <div
        role="status"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          textAlign: 'center',
          gap: '12px',
          padding: '16px 0',
        }}
      >
        <div className="okring" style={{ width: '72px', height: '72px' }}>
          <svg
            width="32"
            height="32"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M5 12l5 5L20 7" />
          </svg>
        </div>
        <strong className="disp" style={{ fontSize: '20px', fontWeight: '400' }}>
          {title}
        </strong>
        <span className="t-body" style={{ fontSize: '14px', lineHeight: '1.6' }}>
          {`${text} Reference `}
          <strong className="t-gold">{done.reference}</strong>.
        </span>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDone(null)}>
          Send another request
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <strong className="disp" style={{ fontSize: '18px', fontWeight: '400' }}>
        Interested in this home?
      </strong>
      <div className="seg2" role="group" aria-label="Choose an action" style={{ flexWrap: 'wrap' }}>
        {modes.map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={id === mode ? 'on' : undefined}
            onClick={() => p.updateQuickView({ mode: id })}
            aria-pressed={id === mode}
            style={{ flex: '1 1 40%' }}
          >
            {label}
          </button>
        ))}
      </div>
      {mode === 'view' && (
        <div className="days" role="group" aria-label="Viewing day">
          {days.map((d, i) => (
            <button
              key={d.iso}
              type="button"
              className={i === day ? 'day on' : 'day'}
              onClick={() => setDay(i)}
              aria-pressed={i === day}
            >
              {d.dow}
              <span>{d.date}</span>
            </button>
          ))}
        </div>
      )}
      <label className="fld">
        Full name
        <input
          ref={nameRef}
          type="text"
          autoComplete="name"
          className={nameBad ? 'bad' : undefined}
          value={name}
          onChange={(e) => {
            setContact({ name: e.target.value, phone });
            setServerError(null);
          }}
          placeholder="Your name"
          aria-invalid={nameBad || undefined}
          aria-describedby={error ? 'qv-err' : undefined}
        />
      </label>
      <label className="fld">
        Phone / WhatsApp
        <input
          ref={phoneRef}
          type="tel"
          autoComplete="tel"
          className={phoneBad ? 'bad' : undefined}
          value={phone}
          onChange={(e) => {
            setContact({ name, phone: e.target.value });
            setServerError(null);
          }}
          placeholder="+251 9X XXX XXXX"
          aria-invalid={phoneBad || undefined}
          aria-describedby={error ? 'qv-err' : undefined}
        />
      </label>
      <div className="ctxbox">
        {'Attached: '}
        <strong>{l.id}</strong>
        {` · ${l.unitName} · plan ${planLabel} · ETB ${planPrice}`}
        <br />
        {`Your search: ${p.criteria}`}
      </div>
      {error && (
        <span id="qv-err" className="err" role="alert">
          {error}
        </span>
      )}
      <button type="button" className="btn btn-gold" onClick={() => void submit()}>
        {current[2]}
      </button>
      <a className="btn btn-wa btn-sm" href="#request" onClick={p.closeQuickView}>
        WhatsApp an advisor
      </a>
    </div>
  );
}
