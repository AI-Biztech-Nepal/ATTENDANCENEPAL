import React, { createContext, useContext, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { registerForPushNotifications, signOutAndUnregisterPush } from './pushNotifications';
import { IDLE_MESSAGE, lastUsedAt, wentIdle } from './inactivity';
import { API_BASE } from './accountsApi';
import { DEACTIVATED_MESSAGE, isDeactivated } from './deactivated';
import type { Profile } from '../types';

type FullProfile = Profile & {
  full_name: string | null;
  company_name: string | null;
  location: string | null;
  photo_url: string | null;
  created_at: string | null;
};

type AuthContextValue = {
  session: Session | null;
  profile: FullProfile | null;
  loading: boolean;
  /** null while the superadmin allowlist check for this session is in flight. */
  isSuperadmin: boolean | null;
  refreshProfile: () => void;
  /** Why the app signed the person out by itself, for the sign-in screen; '' otherwise. */
  signedOutNote: string;
  /** True for the one render right after an interactive sign-in (the user
   * just typed their password) — false for a session restored on cold
   * start. Lets the biometric lock skip itself right after login (already
   * proved identity once) while still locking when the app is reopened
   * with a session left over from before. Consumed via clearJustSignedIn
   * so it doesn't linger true for the rest of the session. */
  justSignedIn: boolean;
  clearJustSignedIn: () => void;
};

const USED_KEY = 'attendance-nepal-last-used';
const SAVE_EVERY_MS = 10 * 60 * 1000;

const AuthContext = createContext<AuthContextValue>({
  session: null,
  profile: null,
  loading: true,
  isSuperadmin: null,
  refreshProfile: () => {},
  justSignedIn: false,
  clearJustSignedIn: () => {},
  signedOutNote: '',
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<FullProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [isSuperadmin, setIsSuperadmin] = useState<boolean | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [justSignedIn, setJustSignedIn] = useState(false);
  const [signedOutNote, setSignedOutNote] = useState('');

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, newSession) => {
      setSession(newSession);
      if (event === 'SIGNED_IN') setJustSignedIn(true);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) {
      setProfile(null);
      return;
    }
    // A leaver can read nothing, their own profile included: asked alongside it, and looked at first.
    let current = true;
    Promise.all([isDeactivated(), supabase.from('profiles').select('*').eq('id', session.user.id).single()]).then(([gone, { data }]) => {
      // The session may be gone by now (signed out for being idle): a late answer must not undo that, or clear its note.
      if (!current) return;
      if (gone) {
        setSignedOutNote(DEACTIVATED_MESSAGE);
        supabase.auth.signOut();
        return;
      }
      setSignedOutNote('');
      setProfile(data as FullProfile);
    });
    return () => {
      current = false;
    };
  }, [session, refreshTick]);

  // Signs the person out when the account has not been used for IDLE_DAYS (lib/inactivity.ts). Used = the app was open: checked and
  // written down when it starts and each time it comes back to the front, and kept up to date while it stays there. (The website
  // counts clicks and key presses instead: admin-web/components/InactivityLogout.tsx.)
  const userId = session?.user.id;
  const lastSignIn = session?.user.last_sign_in_at;
  useEffect(() => {
    if (!userId) return;
    let live = true;
    const record = () => AsyncStorage.setItem(USED_KEY, String(Date.now())).catch(() => {});
    const check = async () => {
      const saved = Number(await AsyncStorage.getItem(USED_KEY).catch(() => null)) || null;
      if (!live) return;
      if (!wentIdle(Date.now(), lastUsedAt(saved, lastSignIn))) {
        record();
        return;
      }
      await AsyncStorage.removeItem(USED_KEY).catch(() => {});
      setSignedOutNote(IDLE_MESSAGE);
      await signOutAndUnregisterPush();
      // Offline, the sign-out does not reach the server and leaves the stored login: take it out here, so the next start asks for the password too.
      const kept = (await AsyncStorage.getAllKeys().catch(() => [])).filter(k => /^sb-.+-auth-token$/.test(k));
      if (kept.length) await AsyncStorage.multiRemove(kept).catch(() => {});
      setSession(null);
    };
    check();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') check();
    });
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') record();
    }, SAVE_EVERY_MS);
    return () => {
      live = false;
      sub.remove();
      clearInterval(timer);
    };
  }, [userId, lastSignIn]);

  // Superadmin is a server-side email allowlist (SUPERADMIN_EMAILS), not a
  // profiles.role, so the only way to know is to ask the same endpoint the
  // web app uses. Superadmins have no tenant data, so without this they
  // landed in an empty employee/admin shell.
  useEffect(() => {
    if (!session) {
      setIsSuperadmin(null);
      return;
    }
    let active = true;
    setIsSuperadmin(null);
    fetch(`${API_BASE}/api/superadmin/me`, { headers: { Authorization: `Bearer ${session.access_token}` } })
      .then(res => res.json())
      .then(body => active && setIsSuperadmin(body?.isSuperadmin === true))
      .catch(() => active && setIsSuperadmin(false));
    return () => {
      active = false;
    };
  }, [session?.user.id]);

  // Best-effort — registers this device for push notifications (Week-off
  // changes for employees, HR alerts such as a contract ending for admin and
  // HR, who often have no employee record) once we know who is logged in.
  // No-ops quietly on simulators or before a real EAS projectId is configured
  // (see lib/pushNotifications.ts), so it never blocks login on an incomplete
  // push setup.
  useEffect(() => {
    if (profile?.id) registerForPushNotifications(profile.employee_id).catch(() => {});
  }, [profile?.id, profile?.employee_id]);

  return (
    <AuthContext.Provider
      value={{
        session,
        profile,
        loading,
        isSuperadmin,
        refreshProfile: () => setRefreshTick(t => t + 1),
        justSignedIn,
        clearJustSignedIn: () => setJustSignedIn(false),
        signedOutNote,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
