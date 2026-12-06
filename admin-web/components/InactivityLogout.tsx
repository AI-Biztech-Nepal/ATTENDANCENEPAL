'use client';

import { useEffect } from 'react';
import { supabase, supabaseConfigured } from '@/lib/supabase';
import { lastUsedAt, wentIdle } from '@/lib/inactivity';

const USED_KEY = 'attendance-nepal-last-used';
const SAVE_EVERY_MS = 5 * 60 * 1000;
const CHECK_EVERY_MS = 60 * 60 * 1000;

/**
 * Signs the person out when this account has not been used for IDLE_DAYS (lib/inactivity.ts), on any page, for every kind of
 * login. "Used" is any click, key press or touch, written down in this browser at most every few minutes. It is checked when a
 * page opens, when the tab comes back to the front, and every hour in a tab left open. Mounted once, in the root layout.
 *
 * shortcut: this signs the browser out; it does not cancel a login copied elsewhere. For that, Supabase's own inactivity
 * timeout (Authentication > Sessions, on paid plans) can be switched on as well.
 */
export default function InactivityLogout() {
  useEffect(() => {
    if (!supabaseConfigured) return;
    let savedAt = 0;
    const recorded = () => {
      try {
        return Number(localStorage.getItem(USED_KEY)) || null;
      } catch {
        return null;
      }
    };
    const touch = () => {
      const now = Date.now();
      if (now - savedAt < SAVE_EVERY_MS) return;
      savedAt = now;
      try {
        localStorage.setItem(USED_KEY, String(now));
      } catch {
        // Storage blocked: the sign-in time alone then decides.
      }
    };
    async function check() {
      const { data } = await supabase.auth.getSession();
      if (!data.session) return;
      if (!wentIdle(Date.now(), lastUsedAt(recorded(), data.session.user.last_sign_in_at))) {
        touch();
        return;
      }
      await supabase.auth.signOut();
      try {
        localStorage.removeItem(USED_KEY);
        // Offline, the sign-out does not reach the server and leaves the stored login: take it out here too.
        Object.keys(localStorage)
          .filter(k => /^sb-.+-auth-token$/.test(k))
          .forEach(k => localStorage.removeItem(k));
      } catch {
        // Storage blocked: nothing was kept to take out.
      }
      window.location.assign('/login?idle');
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') check();
    };
    check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    events.forEach(e => window.addEventListener(e, touch, { passive: true }));
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      events.forEach(e => window.removeEventListener(e, touch));
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return null;
}
