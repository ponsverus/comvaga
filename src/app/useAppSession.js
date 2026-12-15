import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../shared/api/supabase';
import { isPasswordRecoveryUrl } from '../shared/lib/auth/passwordRecovery';
import { fetchUserAccessProfile, isValidProfessionalRole, isValidType, normalizeOnboardingStatus } from '../shared/lib/auth/profileAccess';
import { getCurrentSession, isAuthSessionError, signOutLocalSession } from '../shared/lib/auth/authSession';
import { sleep } from '../shared/lib/sleep';
import { isRateLimitError } from '../shared/lib/errors/errorUtils';

const PROFILE_CONFIRM_ERROR = {
  kind: 'profile_unavailable',
  message: 'Houve uma falha ao confirmar seus dados de acesso agora. Você pode tentar novamente sem informar a senha, caso seu login continue válido.',
};
const SESSION_CONFIRM_ERROR = {
  kind: 'session_unavailable',
  message: 'Houve falha ao verificar seu acesso agora. Tente novamente; se ele tiver terminado, entre com sua senha.',
};
const PROFILE_MISSING_ERROR = {
  kind: 'profile_missing',
  message: 'Estamos com dificuldades para confirmar seu perfil de acesso. Aguarde alguns instantes e tente entrar novamente. Se o problema continuar, entre em contato com o suporte.',
};
const PROFILE_INVALID_ERROR = {
  kind: 'profile_invalid',
  message: 'Houve falha ao validar seus dados de acesso. Fale com o suporte para verificar sua conta.',
};
const PROFILE_RATE_LIMIT_ERROR = {
  kind: 'profile_rate_limited',
  message: 'Houve muitas consultas em pouco tempo. Aguarde um minuto e atualize esta página para confirmar seu perfil.',
};

function isProfileRateLimitError(error) {
  return isRateLimitError(error) || isRateLimitError(error?.cause);
}

function getProfileConfirmationError(error) {
  if (isAuthSessionError(error) || error?.code === 'auth_session_unavailable') return SESSION_CONFIRM_ERROR;
  if (isProfileRateLimitError(error)) return PROFILE_RATE_LIMIT_ERROR;
  if (error?.message === 'invalid_user_access_profile_contract') return PROFILE_INVALID_ERROR;
  return PROFILE_CONFIRM_ERROR;
}

async function getUserProfileRobust(authUser) {
  if (!authUser?.id) return null;

  const delays = [100, 250, 500];
  let lastErr = null;

  for (let i = 0; i < delays.length; i++) {
    try {
      const profile = await fetchUserAccessProfile();
      if (profile) return profile;
      if (i < delays.length - 1) await sleep(delays[i]);
    } catch (e) {
      if (isAuthSessionError(e) || isProfileRateLimitError(e)
        || e?.message === 'invalid_user_access_profile_contract') throw e;
      lastErr = e;
      if (i < delays.length - 1) await sleep(delays[i]);
    }
  }

  if (lastErr) throw lastErr;
  return null;
}

export function useAppSession() {
  const [user,             setUser]             = useState(null);
  const [userType,         setUserType]         = useState(null);
  const [onboardingStatus, setOnboardingStatus] = useState(null);
  const [professionalRole, setProfessionalRole] = useState(null);
  const [accessState,      setAccessState]      = useState('active');
  const [booting,          setBooting]          = useState(true);
  const [typeLoading,      setTypeLoading]      = useState(false);
  const [fatalError,       setFatalError]       = useState(null);
  const [inRecovery,       setInRecovery]       = useState(() => isPasswordRecoveryUrl());
  const [postLogoutRedirect, setPostLogoutRedirect] = useState(null);

  const aliveRef        = useRef(true);
  const loadedUserRef   = useRef(null);
  const suppressAuthRef = useRef(false);
  const deferredAuthEventRef = useRef(null);
  const authFlowRef = useRef(0);
  const authRunRef = useRef(0);
  const pendingProfileRef = useRef(null);
  const inRecoveryRef   = useRef(inRecovery);

  const safeSet = useCallback((fn) => {
    if (aliveRef.current) fn();
  }, []);

  const setRecoveryMode = useCallback((next) => {
    inRecoveryRef.current = !!next;
    setInRecovery(!!next);
  }, []);

  const handleLocalSessionEnded = useCallback(async (redirectTo = '/login') => {
    authRunRef.current += 1;
    const safeRedirect = (
      typeof redirectTo === 'string'
      && redirectTo.startsWith('/')
    )
      ? redirectTo
      : '/login';

    try {
      await signOutLocalSession();
    } catch (signOutError) {
      console.warn('Falha ao desconectar deste dispositivo.', signOutError);
    }

    safeSet(() => {
      setRecoveryMode(false);
      setUser(null);
      setUserType(null);
      setOnboardingStatus(null);
      setProfessionalRole(null);
      setAccessState('active');
      setFatalError(null);
      setTypeLoading(false);
      setBooting(false);
      setPostLogoutRedirect(safeRedirect);
      loadedUserRef.current = null;
    });
  }, [safeSet, setRecoveryMode]);

  const loadProfile = useCallback(async (sessionUser, runId) => {
    if (!sessionUser?.id || runId !== authRunRef.current) return null;

    safeSet(() => {
      setTypeLoading(true);
      setUserType(null);
      setOnboardingStatus(null);
      setProfessionalRole(null);
      setAccessState('active');
    });

    try {
      let pending = pendingProfileRef.current;
      if (pending?.userId !== sessionUser.id) {
        pending = { userId: sessionUser.id, promise: getUserProfileRobust(sessionUser) };
        pendingProfileRef.current = pending;
      }
      let profile;
      try {
        profile = await pending.promise;
      } finally {
        if (pendingProfileRef.current === pending) pendingProfileRef.current = null;
      }
      if (runId !== authRunRef.current || !aliveRef.current || suppressAuthRef.current) return null;

      const currentSession = await getCurrentSession();
      if (runId !== authRunRef.current || !aliveRef.current || suppressAuthRef.current) return null;
      if (!currentSession?.user?.id) {
        safeSet(() => {
          loadedUserRef.current = null;
          setUser(null);
          setUserType(null);
          setOnboardingStatus(null);
          setProfessionalRole(null);
          setAccessState('active');
          setFatalError(null);
          setPostLogoutRedirect('/login');
        });
        return null;
      }
      if (currentSession.user.id !== sessionUser.id) {
        safeSet(() => {
          setUser(currentSession.user);
          setFatalError(SESSION_CONFIRM_ERROR);
        });
        return null;
      }
      const activeUser = currentSession.user;

      if (!profile) {
        safeSet(() => {
          setUser(activeUser);
          setUserType(null);
          setOnboardingStatus(null);
          setProfessionalRole(null);
          setAccessState('active');
          loadedUserRef.current = null;
          setFatalError(PROFILE_MISSING_ERROR);
        });
        return null;
      }

      loadedUserRef.current = activeUser.id;
      safeSet(() => {
        setUserType(profile.type);
        setOnboardingStatus(profile.onboardingStatus);
        setProfessionalRole(isValidProfessionalRole(profile.professionalRole) ? profile.professionalRole : null);
        setAccessState(profile.accessState);
        setFatalError(null);
      });
      return profile;
    } catch (e) {
      if (runId !== authRunRef.current || !aliveRef.current || suppressAuthRef.current) return null;
      let currentSession;
      try {
        currentSession = await getCurrentSession();
      } catch {
        currentSession = undefined;
      }
      if (runId !== authRunRef.current || !aliveRef.current || suppressAuthRef.current) return null;
      if (currentSession === null) {
        safeSet(() => {
          loadedUserRef.current = null;
          setUser(null);
          setUserType(null);
          setOnboardingStatus(null);
          setProfessionalRole(null);
          setAccessState('active');
          setFatalError(null);
          setPostLogoutRedirect('/login');
        });
        return null;
      }
      if (currentSession?.user?.id && currentSession.user.id !== sessionUser.id) {
        safeSet(() => {
          setUser(currentSession.user);
          setFatalError(SESSION_CONFIRM_ERROR);
        });
        return null;
      }
      safeSet(() => {
        setUserType(null);
        setOnboardingStatus(null);
        setProfessionalRole(null);
        setAccessState('active');
        setFatalError(getProfileConfirmationError(e));
      });
      console.error('Profile load error:', e);
      return null;
    } finally {
      if (runId === authRunRef.current) safeSet(() => setTypeLoading(false));
    }
  }, [safeSet]);

  const processAuthEvent = useCallback(async (event, eventSession, runId) => {
      const isCurrent = () => aliveRef.current && runId === authRunRef.current && !suppressAuthRef.current;
      if (!isCurrent()) return;

      if (event === 'PASSWORD_RECOVERY' || isPasswordRecoveryUrl() || inRecoveryRef.current) {
        safeSet(() => {
          setRecoveryMode(true);
          setUser(eventSession?.user || null);
          setUserType(null);
          setOnboardingStatus(null);
          setProfessionalRole(null);
          setAccessState('active');
          setFatalError(null);
          setTypeLoading(false);
          setBooting(false);
        });
        return;
      }

      try {
        const currentSession = await getCurrentSession();
        if (!isCurrent()) return;
        const sessionUser = currentSession?.user || null;
        if (!sessionUser) {
          loadedUserRef.current = null;
          safeSet(() => {
            setUser(null);
            setUserType(null);
            setOnboardingStatus(null);
            setProfessionalRole(null);
            setAccessState('active');
            setFatalError(null);
            setTypeLoading(false);
          });
          return;
        }

        safeSet(() => setUser(sessionUser));
        if (loadedUserRef.current !== sessionUser.id) await loadProfile(sessionUser, runId);
      } catch (error) {
        if (!isCurrent()) return;
        safeSet(() => {
          setUser(eventSession?.user || null);
          setUserType(null);
          setOnboardingStatus(null);
          setProfessionalRole(null);
          setAccessState('active');
          setFatalError(SESSION_CONFIRM_ERROR);
          setTypeLoading(false);
        });
        console.error('Session load error:', error);
      } finally {
        if (isCurrent()) safeSet(() => setBooting(false));
      }
  }, [loadProfile, safeSet, setRecoveryMode]);

  const scheduleAuthReconciliation = useCallback((event, session) => {
    if (!aliveRef.current) return;
    const runId = ++authRunRef.current;
    // Defer Supabase reads until its auth callback has returned.
    setTimeout(() => { void processAuthEvent(event, session, runId); }, 0);
  }, [processAuthEvent]);

  const beginAuthFlow = useCallback(() => {
    const flowId = ++authFlowRef.current;
    suppressAuthRef.current = true;
    deferredAuthEventRef.current = null;
    authRunRef.current += 1;
    return flowId;
  }, []);

  const endAuthFlow = useCallback((flowId) => {
    if (!suppressAuthRef.current || flowId !== authFlowRef.current) return;
    suppressAuthRef.current = false;
    const deferred = deferredAuthEventRef.current;
    deferredAuthEventRef.current = null;
    scheduleAuthReconciliation(deferred?.event || 'AUTH_FLOW_FINISHED', deferred?.session || null);
  }, [scheduleAuthReconciliation]);

  useEffect(() => {
    aliveRef.current = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!aliveRef.current) return;
      if (suppressAuthRef.current) {
        if (event === 'SIGNED_OUT') loadedUserRef.current = null;
        deferredAuthEventRef.current = { event, session };
        return;
      }
      if (event === 'SIGNED_OUT') loadedUserRef.current = null;
      scheduleAuthReconciliation(event, session);
    });

    return () => { aliveRef.current = false; authRunRef.current += 1; subscription?.unsubscribe(); };
  }, [scheduleAuthReconciliation]);

  const handleLogin = useCallback((userData, type, nextOnboardingStatus = 'completed', nextAccessState = 'active', nextProfessionalRole = null) => {
    authRunRef.current += 1;
    loadedUserRef.current = userData?.id || null;
    setUser(userData || null);
    setUserType(isValidType(type) ? type : null);
    setOnboardingStatus(
      isValidType(type)
        ? normalizeOnboardingStatus(type, nextOnboardingStatus)
        : null
    );
    setProfessionalRole(isValidProfessionalRole(nextProfessionalRole) ? nextProfessionalRole : null);
    setAccessState(nextAccessState);
    setFatalError(null);
    setTypeLoading(false);
    setBooting(false);
    setPostLogoutRedirect(null);
  }, []);

  const handleLogout = useCallback(async (redirectTo = '/login') => {
    authRunRef.current += 1;
    const safeRedirect = (
      typeof redirectTo === 'string'
      && redirectTo.startsWith('/')
    )
      ? redirectTo
      : '/login';

    loadedUserRef.current = null;
    setPostLogoutRedirect(safeRedirect);
    try {
      await supabase.auth.signOut();
    } finally {
      setRecoveryMode(false);
      setUser(null);
      setUserType(null);
      setOnboardingStatus(null);
      setProfessionalRole(null);
      setAccessState('active');
      setFatalError(null);
      setTypeLoading(false);
    }
  }, [setRecoveryMode]);

  const handleRetry = useCallback(async () => {
    const runId = ++authRunRef.current;
    safeSet(() => { setFatalError(null); setBooting(true); });
    try {
      const session = await getCurrentSession();
      if (runId !== authRunRef.current || !aliveRef.current) return;
      if (!session?.user) {
        safeSet(() => {
          loadedUserRef.current = null;
          setUser(null);
          setUserType(null);
          setOnboardingStatus(null);
          setProfessionalRole(null);
          setAccessState('active');
          setBooting(false);
        });
        return;
      }

      safeSet(() => setUser(session.user));
      await loadProfile(session.user, runId);
      if (runId === authRunRef.current) safeSet(() => setBooting(false));
    } catch (error) {
      if (runId !== authRunRef.current || !aliveRef.current) return;
      safeSet(() => {
        setUserType(null);
        setOnboardingStatus(null);
        setProfessionalRole(null);
        setAccessState('active');
        setFatalError(SESSION_CONFIRM_ERROR);
        setBooting(false);
      });
      console.error('Session retry error:', error);
    }
  }, [safeSet, loadProfile]);

  return {
    user, userType, onboardingStatus, professionalRole, accessState,
    booting, typeLoading, fatalError, inRecovery, postLogoutRedirect,
    beginAuthFlow, endAuthFlow, setRecoveryMode, setPostLogoutRedirect,
    handleLocalSessionEnded, handleLogin, handleLogout, handleRetry,
  };
}
