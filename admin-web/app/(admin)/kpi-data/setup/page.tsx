'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { usePageTitle } from '@/lib/pageTitle';
import { isMissingTable, loadProblem } from '@/lib/kpiLoad';
import { PEOPLE_WORDS, wordsFor, type PeopleWord } from '@/lib/kpiSettings';
import { BUSINESS_TYPES, FORM_IDS, FORM_NAME_MAX, SETUP_MIGRATION, WORD_MAX, inSentence, recordsText, setupProblem, setupRow, template, type FormSetup } from '@/lib/kpiForms';
import { SALES_MIGRATION } from '@/lib/salesLog';
import { useFormSetup } from '@/lib/useFormSetup';
import { ENTRY_BOX, ENTRY_TH, Field, FormMessages } from '@/components/kpi/EntryParts';

const CARD = 'flex min-w-0 flex-col gap-3.5 rounded-xl border border-slate-200 bg-white p-6 shadow-sm';
const BOX = `${ENTRY_BOX} border-slate-300`;
const TICK = 'h-[18px] w-[18px] shrink-0 accent-teal-700';

// What the company's KPI data pages look like: a template to start from, its own words, and the forms it uses. Only an
// admin changes it.
export default function FormSetupPage() {
  usePageTitle('Set up your forms');
  const { loading, setup, isAdmin, companyId, people, error, reloadWords } = useFormSetup();

  return (
    <div className="flex flex-col gap-4">
      <Link href="/kpi-data" className="inline-flex min-h-[44px] items-center self-start text-sm font-extrabold text-teal-700 hover:text-teal-800">
        ‹ KPI data
      </Link>
      {loading ? (
        <p className="m-0 text-sm text-slate-600">Loading…</p>
      ) : error ? (
        <p role="alert" className="m-0 rounded-xl border border-critical/30 bg-critical-bg px-4 py-3 text-sm font-semibold text-critical-text">
          {error}
        </p>
      ) : !isAdmin ? (
        <p role="alert" className="m-0 text-sm font-semibold text-ink">
          Only an admin can change the setup.
        </p>
      ) : (
        <SetupForm start={setup ?? { ...template('general'), people }} companyId={companyId} reloadWords={reloadWords} />
      )}
    </div>
  );
}

function SetupForm({ start, companyId, reloadWords }: { start: FormSetup; companyId: string; reloadWords: () => Promise<void> }) {
  const router = useRouter();
  const [draft, setDraft] = useState(start);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const change = (next: Partial<FormSetup>) => {
    setDraft(d => ({ ...d, ...next }));
    setError('');
  };
  const changeForm = (id: (typeof FORM_IDS)[number], next: Partial<FormSetup['forms'][typeof id]>) => change({ forms: { ...draft.forms, [id]: { ...draft.forms[id], ...next } } });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const problem = setupProblem(draft);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(true);
    const fail = (message: string) => {
      setSaving(false);
      setError(message);
    };
    const { data, error: failed } = await supabase.from('kpi_form_setup').upsert(setupRow(draft), { onConflict: 'company_id' }).select('company_id');
    // A column a later file adds is not there yet.
    if (failed?.code === 'PGRST204') return fail(`The setup is not up to date in the database yet (run ${SALES_MIGRATION}).`);
    if (failed) return fail(isMissingTable(failed) ? loadProblem('the form setup', failed, SETUP_MIGRATION) : `Could not save: ${failed.message}`);
    if (!data?.length) return fail('Nothing was saved: only an admin can change the setup.');
    // The word for the people served lives with the other KPI settings.
    const word = await supabase.from('kpi_settings').upsert({ company_id: companyId, people_word: draft.people }, { onConflict: 'company_id' });
    if (word.error) return fail(`The forms were saved, but the word for the people you serve was not: ${word.error.message}`);
    await reloadWords();
    router.push('/kpi-data');
  }

  const word = (title: string, field: 'worker' | 'receiver' | 'visit') => (
    <Field title={title} error="">
      <input value={draft[field]} onChange={e => change({ [field]: e.target.value })} maxLength={WORD_MAX} className={BOX} />
    </Field>
  );

  return (
    <form noValidate onSubmit={save} className="flex flex-col gap-5">
      <section aria-labelledby="setup-type" className={CARD}>
        <h2 id="setup-type" className="m-0 text-lg font-extrabold text-ink">
          Start from
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {BUSINESS_TYPES.map(t => (
            <label key={t.id} className={`flex min-h-[56px] items-center gap-2.5 rounded-[10px] border px-4 text-sm font-extrabold text-ink ${draft.type === t.id ? 'border-teal-700 bg-teal-50' : 'border-slate-300'}`}>
              <input
                type="radio"
                name="business-type"
                checked={draft.type === t.id}
                onChange={() => {
                  setDraft(template(t.id));
                  setError('');
                }}
                className={TICK}
              />
              {t.title}
            </label>
          ))}
        </div>
      </section>

      <section aria-labelledby="setup-words" className={CARD}>
        <h2 id="setup-words" className="m-0 text-lg font-extrabold text-ink">
          Your words
        </h2>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field title="People you serve" error="">
            <select value={draft.people} onChange={e => change({ people: e.target.value as PeopleWord })} className={`${BOX} pr-9`}>
              {PEOPLE_WORDS.map(w => (
                <option key={w} value={w}>
                  {wordsFor(w).One}
                </option>
              ))}
            </select>
          </Field>
          {word('Person who does the service', 'worker')}
          {word('Person who receives them', 'receiver')}
          {word('One visit is called', 'visit')}
        </div>
      </section>

      <section aria-labelledby="setup-forms" className={CARD}>
        <h2 id="setup-forms" className="m-0 text-lg font-extrabold text-ink">
          Forms you use
        </h2>
        <div className="overflow-x-auto rounded-[10px] border border-slate-200">
          <table className="w-full min-w-[760px] border-collapse text-left">
            <thead>
              <tr className="bg-slate-50">
                <th scope="col" className={`${ENTRY_TH} w-[70px]`}>Use</th>
                <th scope="col" className={`${ENTRY_TH} w-[300px]`}>Name</th>
                <th scope="col" className={ENTRY_TH}>What it records</th>
              </tr>
            </thead>
            <tbody>
              {FORM_IDS.map(id => {
                const usual = template(draft.type).forms[id].name;
                return (
                  <tr key={id} className="border-t border-slate-100 text-[13px] text-slate-700">
                    <td className="py-2.5 pl-5 pr-3">
                      <label className="flex h-11 w-11 items-center">
                        <input type="checkbox" checked={draft.forms[id].on} onChange={e => changeForm(id, { on: e.target.checked })} aria-label={`Use ${usual}`} className={TICK} />
                      </label>
                    </td>
                    <td className="px-3 py-2.5">
                      <input value={draft.forms[id].name} onChange={e => changeForm(id, { name: e.target.value })} maxLength={FORM_NAME_MAX} aria-label={`Name of ${usual}`} className={BOX} />
                    </td>
                    <td className="px-3 py-2.5">
                      {recordsText(id, draft)}
                      {id === 'upsells' && (
                        <label className="mt-1 flex min-h-[36px] items-center gap-2">
                          {/* There is nothing to link to without the session log. */}
                          <input
                            type="checkbox"
                            checked={draft.forms.sessions.on && draft.saleNeedsVisit}
                            disabled={!draft.forms.sessions.on}
                            onChange={e => change({ saleNeedsVisit: e.target.checked })}
                            className={TICK}
                          />
                          Link each sale to a {inSentence(draft.visit)}
                        </label>
                      )}
                      {id === 'sessions' && (
                        <span className="mt-1 flex flex-wrap gap-x-5">
                          {(
                            [
                              ['arrived', 'Ask arrival time'],
                              ['booked', 'Ask booked time'],
                              ['receiver', 'Ask who received them'],
                            ] as const
                          ).map(([field, title]) => (
                            <label key={field} className="flex min-h-[36px] items-center gap-2">
                              <input type="checkbox" checked={draft.ask[field]} onChange={e => change({ ask: { ...draft.ask, [field]: e.target.checked } })} className={TICK} />
                              {title}
                            </label>
                          ))}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <FormMessages error={error} notice="" />
        <button type="submit" disabled={saving} className="min-h-[44px] self-end rounded-[10px] bg-teal-700 px-7 text-sm font-extrabold text-white hover:bg-teal-800 disabled:opacity-60">
          {saving ? 'Saving…' : 'Save setup'}
        </button>
      </section>
    </form>
  );
}
