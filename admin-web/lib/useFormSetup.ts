'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { supabase } from './supabase';
import { loadProblem } from './kpiLoad';
import { SETUP_MIGRATION, setupFromRow, type FormSetup } from './kpiForms';
import { useKpiSettings } from './useKpiSettings';

type Read = { row: Record<string, unknown> | null; isAdmin: boolean; companyId: string; error: string };

/** The company's KPI data setup (null: not set up yet), and whether the person signed in may change it. */
export function useFormSetup() {
  const { settings, loaded, reload } = useKpiSettings();
  const [read, setRead] = useState<Read | null>(null);
  // Goes up to read the saved row again.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    (async () => {
      const [saved, auth] = await Promise.all([supabase.from('kpi_form_setup').select('*').limit(1), supabase.auth.getUser()]);
      const me = auth.data.user ? (await supabase.from('profiles').select('role, company_id').eq('id', auth.data.user.id).single()).data : null;
      if (live) {
        setRead({
          row: (saved.data as Record<string, unknown>[] | null)?.[0] ?? null,
          isAdmin: me?.role === 'admin',
          companyId: me?.company_id ?? '',
          error: saved.error ? loadProblem('the form setup', saved.error, SETUP_MIGRATION) : '',
        });
      }
    })();
    return () => {
      live = false;
    };
  }, [version]);

  const setup: FormSetup | null = useMemo(() => (read?.row ? setupFromRow(read.row, settings.word) : null), [read, settings.word]);
  const again = useCallback(() => setVersion(v => v + 1), []);
  return {
    loading: !read || !loaded,
    setup,
    isAdmin: !!read?.isAdmin,
    companyId: read?.companyId ?? '',
    people: settings.word,
    error: read?.error ?? '',
    /** Reads the people word again, after the setup saves it. */
    reloadWords: reload,
    /** Reads the saved setup again. */
    reload: again,
  };
}
