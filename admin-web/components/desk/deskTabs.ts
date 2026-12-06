'use client';

import { useFormSetup } from '@/lib/useFormSetup';

// The front desk's pages. The entry pages are the ones Admin / HR use, for the front desk's own outlet (EntryScope in components/kpi/EntryParts.tsx).
// No back link on them: the tabs are the way around.
export const DESK_SCOPE = { outlet: true, home: null };

/** Team, then the visits, enquiries and feedback pages the company switched on, under the company's own names for them. */
export function useDeskTabs() {
  const { setup } = useFormSetup();
  const pages = [
    { form: 'sessions', href: '/desk/visits' },
    { form: 'enquiries', href: '/desk/enquiries' },
    { form: 'feedback', href: '/desk/feedback' },
  ] as const;
  return [
    { href: '/desk', label: 'Team' },
    ...pages.filter(p => setup?.forms[p.form].on).map(p => ({ href: p.href, label: setup!.forms[p.form].name })),
  ];
}
