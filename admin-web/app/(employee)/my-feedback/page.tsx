'use client';

import { useMemo, useState } from 'react';
import { usePageTitle } from '@/lib/pageTitle';
import { useCalendarSystem } from '@/lib/calendarSystem';
import { buildMonth, monthDateRange, stepAnchor, todayAnchor } from '@/lib/calendar';
import { otherCalendarSpan } from '@/lib/kpi';
import { useFeedbackGiving, useMyCustomerForms, useMyFeedback } from '@/lib/useFeedback';
import { useMyEmployeeId } from '@/lib/useMyKpi';
import { monthShown, notShownText, useMonthFor } from '@/lib/useKpiMonths';
import { problemsOf } from '@/lib/kpiLoad';
import LoadProblems from '@/components/kpi/LoadProblems';
import { PageBody } from '@/components/employee/parts';
import MonthStepper from '@/components/kpi/MonthStepper';
import { CustomerFormsReport, FeedbackReport } from '@/components/kpi/FeedbackReport';
import GiveFeedbackDialog from '@/components/kpi/GiveFeedbackDialog';
import { GuestHistoryProvider } from '@/components/kpi/GuestHistory';

// Feedback, for the person signed in: what colleagues said about them, laid out as a report (with who gave each piece), with a
// "Give feedback" button that opens the feedback form so they can give feedback to anyone they work with; and the customer forms
// typed in about them with each guest's name, to read only (the admin types them in and changes them). What was said in a month
// is read once HR has published the month (the database holds the same rule); giving feedback never waits.
export default function MyFeedbackPage() {
  usePageTitle('Feedback');
  const { system } = useCalendarSystem();
  const [anchor, setAnchor] = useState(() => todayAnchor());
  const { start, end } = useMemo(() => monthDateRange(system, anchor), [system, anchor]);
  const label = useMemo(() => buildMonth(system, anchor).label, [system, anchor]);
  const otherSpan = useMemo(() => otherCalendarSpan(system, start, end), [system, start, end]);

  // undefined = not read yet, null = this account is not linked to an employee.
  const employeeId = useMyEmployeeId();
  const [refresh, setRefresh] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const [note, setNote] = useState('');

  const mine = useMyFeedback(start, end, refresh);
  const forms = useMyCustomerForms(employeeId ?? null, start, end, refresh);
  const giving = useFeedbackGiving();
  const month = useMonthFor(employeeId ?? null, start, end);
  // An account with no employee record has nothing to hold back.
  const shown = employeeId === null || monthShown(month);

  const giveButton = (
    <button
      type="button"
      onClick={() => setFormOpen(true)}
      disabled={giving.loading || !!giving.error}
      className="min-h-[44px] rounded-[10px] bg-teal-700 px-5 text-sm font-extrabold text-white hover:bg-teal-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50"
    >
      Give feedback
    </button>
  );

  return (
    <PageBody>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <MonthStepper label={label} subtitle={otherSpan} onPrevious={() => setAnchor(a => stepAnchor(system, a, -1))} onNext={() => setAnchor(a => stepAnchor(system, a, 1))} />
        </div>

        {shown ? (
          <FeedbackReport title="Feedback from colleagues" periodLabel={label} read={mine} subject={{ you: true, name: 'you' }} actions={giveButton} />
        ) : (
          <>
            <LoadProblems problems={problemsOf(month.error)} />
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
              {!month.error && (
                <p role="status" className="m-0 text-sm font-semibold text-slate-700">
                  {month.loaded ? notShownText(month, label, system) : 'Loading…'}
                </p>
              )}
              {giveButton}
            </div>
          </>
        )}

        {giving.error && (
          <p role="alert" className="m-0 text-sm font-semibold text-critical-text">
            {giving.error}
          </p>
        )}
        {note && (
          <p role="status" className="m-0 text-sm font-semibold text-emerald-800">
            {note}
          </p>
        )}

        {shown && (
          <GuestHistoryProvider>
            <CustomerFormsReport periodLabel={label} forms={forms.forms} loading={forms.loading} error={forms.error} namesError={forms.namesError} />
          </GuestHistoryProvider>
        )}
      </div>

      {formOpen && (
        <GiveFeedbackDialog
          colleagues={giving.colleagues}
          given={giving.given}
          onClose={() => setFormOpen(false)}
          onSent={who => {
            setNote(`Thank you. Your feedback${who ? ` for ${who}` : ''} was sent.`);
            giving.reload();
            setRefresh(k => k + 1);
          }}
          onRemoved={who => {
            setNote(`Your feedback${who ? ` for ${who}` : ''} was taken back.`);
            giving.reload();
            setRefresh(k => k + 1);
          }}
        />
      )}
    </PageBody>
  );
}
