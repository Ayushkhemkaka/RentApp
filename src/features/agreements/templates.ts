import { formatINR } from '@/lib/money';
import { esc, PDF_STYLE } from '@/lib/pdf';

import type { Party, Tenancy, Terms } from '../tenancies/api';

export const TEMPLATE_VERSION = 'in-generic-2026.1';

/** Default term: 11 months, so registration is not mandatory. */
export function defaultEnd(start: string, months = 11): string {
  const d = new Date(`${start}T00:00:00`);
  d.setMonth(d.getMonth() + months);
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function monthsBetween(start: string, end: string): number {
  const a = new Date(`${start}T00:00:00`);
  const b = new Date(`${end}T00:00:00`);
  return (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + (b.getDate() >= a.getDate() - 1 ? 1 : 0);
}

const USE: Record<string, string> = {
  residential: 'residential purposes only, for the Lessee and the Lessee’s immediate family',
  commercial: 'lawful commercial purposes as stated by the Lessee, in compliance with all applicable licences',
  agricultural: 'agricultural purposes only; no permanent structure may be built without written consent',
};

type Args = {
  tenancy: Tenancy;
  terms: Terms;
  property: { title: string; address: string; locality: string; city: string; state: string; type: string; category: string; area: number | null; area_unit: string };
  startsOn: string;
  endsOn: string;
  witnesses: { name: string; address: string }[];
  signatures?: { landlord?: { name: string; at: string } | null; tenant?: { name: string; at: string } | null };
};

function party(p: Party | null | undefined, role: string) {
  if (!p) return `<b>${role}</b>`;
  return `<b>${esc(p.name)}</b>${p.masked_id ? `, ID ${esc(p.masked_id)}` : ''}${p.phone ? `, phone ${esc(p.phone)}` : ''}${p.email ? `, email ${esc(p.email)}` : ''} (the “${role}”)`;
}

function util(r: Terms['electricity_rule'] | Terms['water_rule'], what: string) {
  switch (r.kind) {
    case 'included':
      return `${what} charges are included in the rent.`;
    case 'fixed':
      return `${what} is charged at a fixed ${formatINR(r.amount ?? 0)} per month.`;
    case 'per_unit':
      return `${what} is charged at ${formatINR(r.amount ?? 0)} per unit as per the sub-meter reading.`;
    default:
      return `${what} is payable by the Lessee as per the actual bill.`;
  }
}

/** Rent / lease agreement HTML. The wording is generic and must be reviewed by a lawyer before launch. */
export function agreementHtml(a: Args): string {
  const { tenancy: t, terms, property: p } = a;
  const landlord = t.properties.landlord;
  const months = monthsBetween(a.startsOn, a.endsOn);
  const isLease = p.category !== 'residential';
  const title = isLease ? 'LEASE AGREEMENT' : 'RENT AGREEMENT';
  const address = [p.address, p.locality, p.city, p.state].filter(Boolean).map(esc).join(', ');

  const clauses = [
    `<b>Term.</b> This agreement is for ${months} months, from ${esc(a.startsOn)} to ${esc(a.endsOn)}${
      terms.lock_in_months ? `, with a lock-in of ${terms.lock_in_months} months during which neither party may terminate except for breach` : ''
    }.`,
    `<b>Rent.</b> The Lessee shall pay ${formatINR(terms.monthly_rent)} per month on or before day ${terms.due_day} of each month.${
      terms.escalation_pct ? ` Rent increases by ${terms.escalation_pct}% on each anniversary of the start date.` : ''
    }${terms.late_fee ? ` A late fee of ${formatINR(terms.late_fee)} applies to rent unpaid after the due date.` : ''}`,
    `<b>Security deposit.</b> The Lessee has paid / shall pay an interest-free deposit of ${formatINR(terms.security_deposit)}, refundable on vacating after deducting unpaid dues, damage beyond normal wear and tear, and any notice shortfall.`,
    `<b>Maintenance.</b> ${terms.maintenance ? `Maintenance of ${formatINR(terms.maintenance)} per month is payable with the rent.` : 'Society maintenance is borne by the Lessor.'} Minor day-to-day repairs are the Lessee’s responsibility; structural and major repairs are the Lessor’s.`,
    `<b>Utilities.</b> ${util(terms.electricity_rule, 'Electricity')} ${util(terms.water_rule, 'Water')}`,
    `<b>Use.</b> The premises shall be used for ${USE[p.category] ?? USE.residential}, and not for any unlawful or hazardous activity.`,
    `<b>Subletting.</b> The Lessee shall not sublet, assign or part with possession of the premises without the Lessor’s written consent.`,
    `<b>Notice and termination.</b> Either party may end this agreement with ${terms.notice_period_days} days’ written notice (which may be given in the Rent Tracker app). If the Lessee leaves with shorter notice, rent for the shortfall days may be deducted from the deposit.`,
    `<b>Inspection.</b> The Lessor may inspect the premises at reasonable times with prior notice. Fixtures and fittings are as recorded in the move-in inspection, which forms the annexure to this agreement.`,
    `<b>Police verification.</b> The Lessee shall co-operate with tenant police verification as required by local authorities.`,
    `<b>Handover.</b> On expiry or termination the Lessee shall hand over vacant, peaceful possession in the condition received, subject to normal wear and tear.`,
    `<b>Disputes.</b> Disputes shall first be discussed in good faith, failing which the courts at ${esc(p.city || p.state || 'the place of the property')} shall have jurisdiction. This agreement is governed by the Transfer of Property Act 1882, the Indian Contract Act 1872 and the applicable state rent law.`,
    ...terms.custom_clauses.map(esc),
  ];

  const sig = (who: 'Lessor' | 'Lessee', s?: { name: string; at: string } | null) => `
    <div class="sig">
      ${s ? `<div>Signed electronically by <b>${esc(s.name)}</b><br/><span class="muted">${esc(new Date(s.at).toLocaleString('en-IN'))}</span></div>` : ''}
      <div class="line">${who}</div>
    </div>`;

  return `<html><head><meta charset="utf-8"/><style>${PDF_STYLE}</style></head><body>
    <h1>${title}</h1>
    <p class="muted" style="text-align:center">Template ${TEMPLATE_VERSION} · terms version ${terms.version}</p>
    <p>This agreement is made on ${esc(a.startsOn)} between ${party(landlord, 'Lessor')} and ${party(t.tenant, 'Lessee')}.</p>
    <p>The Lessor lets to the Lessee the property <b>${esc(p.title)}</b>${p.area ? `, about ${esc(p.area)} ${p.area_unit === 'acre' ? 'acre' : 'sq ft'}` : ''}, at ${address || 'the address on record'} (the “premises”), on these terms:</p>
    <ol>${clauses.map((c) => `<li>${c}</li>`).join('')}</ol>
    ${months > 11 ? '<p><b>Note:</b> leases longer than 11 months must be registered under the Registration Act 1908, and stamp duty is payable as per the state stamp act.</p>' : ''}
    <p class="muted">Print on stamp paper of the value required in your state, or e-stamp it, before relying on it.</p>
    ${sig('Lessor', a.signatures?.landlord)}${sig('Lessee', a.signatures?.tenant)}
    <h2>Witnesses</h2>
    <table><tr><th>#</th><th>Name</th><th>Address</th><th>Signature</th></tr>
      ${a.witnesses.map((w, i) => `<tr><td>${i + 1}</td><td>${esc(w.name)}</td><td>${esc(w.address)}</td><td style="height:32px"></td></tr>`).join('')}
    </table>
  </body></html>`;
}

export function receiptHtml(args: {
  receiptNo: string;
  amount: number;
  paidOn: string;
  method: string;
  reference: string | null;
  landlord: Party | null;
  tenant: Party | null;
  property: string;
}): string {
  return `<html><head><meta charset="utf-8"/><style>${PDF_STYLE}</style></head><body>
    <h1>RENT RECEIPT</h1>
    <p class="muted" style="text-align:center">Receipt no. ${esc(args.receiptNo)}</p>
    <p>Received with thanks from <b>${esc(args.tenant?.name)}</b> the sum of <b>${formatINR(args.amount)}</b> on ${esc(args.paidOn)}
      by ${esc(args.method.toUpperCase())}${args.reference ? ` (ref. ${esc(args.reference)})` : ''} towards rent and charges for <b>${esc(args.property)}</b>.</p>
    <div class="sig"><div class="line">${esc(args.landlord?.name)} (Landlord)</div></div>
    <p class="muted" style="margin-top:40px">Generated by Rent Tracker from a payment confirmed by the landlord.</p>
  </body></html>`;
}

/** Tenant information for the local police tenant-verification form (format varies by state). */
export function policeFormHtml(t: Tenancy, property: { title: string; address: string; locality: string; city: string; state: string }): string {
  const row = (k: string, v: string | null | undefined) => `<tr><th style="width:40%">${k}</th><td>${esc(v) || '&nbsp;'}</td></tr>`;
  return `<html><head><meta charset="utf-8"/><style>${PDF_STYLE}</style></head><body>
    <h1>TENANT VERIFICATION DETAILS</h1>
    <p class="muted" style="text-align:center">Attach to your state police tenant verification form</p>
    <h2>Owner</h2><table>
      ${row('Name', t.properties.landlord?.name)}${row('Phone', t.properties.landlord?.phone)}${row('Email', t.properties.landlord?.email)}
    </table>
    <h2>Premises</h2><table>
      ${row('Property', property.title)}${row('Address', [property.address, property.locality, property.city, property.state].filter(Boolean).join(', '))}
      ${row('Tenancy start', t.start_date)}
    </table>
    <h2>Tenant</h2><table>
      ${row('Name', t.tenant?.name)}${row('Phone', t.tenant?.phone)}${row('Email', t.tenant?.email)}
      ${row('ID (masked)', t.tenant?.masked_id)}${row('Identity verified', t.tenant?.kyc_status === 'verified' ? 'Yes' : 'No')}
      ${row('Permanent address', '')}${row('Previous address', '')}${row('Workplace', '')}${row('Family members', '')}
    </table>
    <div class="sig"><div class="line">Owner signature</div></div><div class="sig"><div class="line">Tenant signature</div></div>
  </body></html>`;
}
