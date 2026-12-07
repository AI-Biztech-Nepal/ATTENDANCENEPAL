import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { supabase } from './supabase';
import { fetchHrOwnEmployeeId } from './reviewAttendance';

type Counts = { gps: number; corrections: number; leave: number };
type PendingApprovalsValue = { counts: Counts; total: number; refresh: () => void; /** False until the first count has come back. */ loaded: boolean };

const EMPTY: Counts = { gps: 0, corrections: 0, leave: 0 };

const PendingApprovalsContext = createContext<PendingApprovalsValue>({ counts: EMPTY, total: 0, refresh: () => {}, loaded: false });

/** An HR's own requests are left out: someone else has to decide them. */
function countPending(table: string, ownId: string) {
  const query = supabase.from(table).select('id', { count: 'exact', head: true }).eq('status', 'pending');
  return (ownId ? query.neq('employee_id', ownId) : query).then(({ count }) => count ?? 0);
}

/** Pending GPS check-ins, missed-punch corrections and leave requests, shared
 * by the owner's Approvals tab badge and Home's "Needs your approval" card.
 * Re-counted every minute and whenever an approve/reject calls refresh(). */
export function PendingApprovalsProvider({ children }: { children: React.ReactNode }) {
  const [counts, setCounts] = useState<Counts>(EMPTY);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(() => {
    fetchHrOwnEmployeeId().then(ownId => Promise.all([
      countPending('attendance_gps_requests', ownId),
      countPending('attendance_correction_requests', ownId),
      countPending('leave_requests', ownId),
    ])).then(([gps, corrections, leave]) => {
      setCounts({ gps, corrections, leave });
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    refresh();
    const timer = setInterval(refresh, 60000);
    return () => clearInterval(timer);
  }, [refresh]);

  return (
    <PendingApprovalsContext.Provider value={{ counts, total: counts.gps + counts.corrections + counts.leave, refresh, loaded }}>
      {children}
    </PendingApprovalsContext.Provider>
  );
}

export function usePendingApprovals() {
  return useContext(PendingApprovalsContext);
}
