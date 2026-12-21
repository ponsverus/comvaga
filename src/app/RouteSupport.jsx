import { Component, useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { supabase } from '../shared/api/supabase';
import { isPasswordRecoveryUrl } from '../shared/lib/auth/passwordRecovery';
import { isAuthSessionError, withAuthRetry } from '../shared/lib/auth/authSession';
import { ptBR } from '../feedback/messages/ptBR.js';
import FullScreenMessageView from '../feedback/ui/FullScreenMessageView';
import { useFeedbackState } from '../feedback/useFeedback';
import { useSupportHref } from '../shared/lib/support/supportContext';
import PublicBusinessPreview from '../pages/showcase/components/PublicBusinessPreview.js';
import { SelectBusiness } from './lazyPages';
import { clearBookingIntent, getBookingIntent } from '../features/booking/bookingIntent';

const PRIVATE_PROFILE_PATHS = new Set([
  '/cadastro/profissional/retomada', '/dashboard', '/minha-area',
  '/criar-negocio', '/selecionar-negocio', '/selecionar-negocio-parceiro',
  '/conta-profissional',
]);

export function FullScreenLoading({ text = 'Carregando...' }) {
  return (
    <div className="min-h-screen bg-black flex items-center justify-center">
      <div className="text-center">
        <div className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4" />
        <div className="text-primary text-xl uppercase">{text}</div>
      </div>
    </div>
  );
}

function canRetryProfileConfirmation(error) {
  return error?.kind === 'profile_unavailable' || error?.kind === 'session_unavailable';
}

function needsProfileSupport(error) {
  return error?.kind === 'profile_missing' || error?.kind === 'profile_invalid';
}

export function ProfileConfirmationNotice({ error, onRetry }) {
  const supportHref = useSupportHref();
  const { open: feedbackOpen } = useFeedbackState();
  const [dismissed, setDismissed] = useState(false);
  const canRetry = canRetryProfileConfirmation(error);
  const needsSupport = needsProfileSupport(error);

  const payload = useMemo(() => {
    const title = error.kind === 'session_unavailable'
      ? 'Acesso ainda por validar'
      : error.kind === 'profile_rate_limited'
        ? 'Aguarde para tentar novamente'
        : error.kind === 'profile_missing'
          ? 'Perfil indisponível'
          : 'Perfil pendente';

    return {
      title,
      body: error.message,
      variant: 'warning',
      type: canRetry || needsSupport ? 'confirm' : 'message',
      buttonText: canRetry ? 'Tentar confirmar novamente' : needsSupport ? 'Falar com suporte' : 'OK',
      cancelText: 'Fechar',
    };
  }, [error, canRetry, needsSupport]);

  return (
    <FullScreenMessageView
      open={!dismissed && !feedbackOpen}
      payload={payload}
      actionHref={needsSupport ? supportHref : undefined}
      onClose={(confirmed) => {
        setDismissed(true);
        if (confirmed && canRetry) void onRetry();
      }}
    />
  );
}

function FullScreenError({ message, onRetry, supportHref }) {
  return (
    <div className="min-h-screen bg-black flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-dark-100 border border-red-500/40 rounded-custom p-8 text-center">
        <h1 className="text-2xl font-normal text-white mb-2">Algo deu errado</h1>
        <p className="text-gray-400 mb-6 whitespace-pre-wrap">{message}</p>
        {onRetry && (
          <button onClick={onRetry} className="uppercase w-full px-6 py-3 bg-primary/20 border border-primary/50 text-primary rounded-button">
            Tentar novamente
          </button>
        )}
        {supportHref && (
          <a href={supportHref} target="_blank" rel="noreferrer" className="uppercase block w-full rounded-button border border-primary/50 bg-primary/20 px-6 py-3 text-primary">
            Falar com suporte
          </a>
        )}
      </div>
    </div>
  );
}

export function ProfileRouteGate({ fatalError, inRecovery, isLoggedIn, userType, onRetry, children }) {
  const { pathname } = useLocation();
  const supportHref = useSupportHref();
  if (PRIVATE_PROFILE_PATHS.has(pathname)) {
    if (fatalError && !inRecovery) return (
      <FullScreenError
        message={fatalError.message}
        onRetry={canRetryProfileConfirmation(fatalError) ? onRetry : null}
        supportHref={needsProfileSupport(fatalError) ? supportHref : null}
      />
    );
    if (isLoggedIn && !userType && !inRecovery) return <FullScreenLoading text="Carregando perfil..." />;
  }
  return children;
}

const ROUTE_LOAD_FAILED_MESSAGE =
  ptBR.alerts?.route_load_failed?.body ||
  'O carregamento da tela falhou. Por favor, atualize a página e tente novamente.';

class RouteErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error) {
    console.error('Route render error:', error);
  }

  render() {
    if (this.state.error) {
      return (
        <FullScreenError
          message={ROUTE_LOAD_FAILED_MESSAGE}
          onRetry={() => window.location.reload()}
        />
      );
    }

    return this.props.children;
  }
}

export function RouteErrorGuard({ children }) {
  const { pathname } = useLocation();
  return <RouteErrorBoundary key={pathname}>{children}</RouteErrorBoundary>;
}

export function PublicRouteLoading({ initialBusiness }) {
  const { pathname } = useLocation();
  return initialBusiness && pathname === `/v/${initialBusiness.slug}`
    ? <PublicBusinessPreview business={initialBusiness} /> : <FullScreenLoading />;
}

export function ScrollToTopOnRouteChange() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return null;
}

export function PostLoginRedirect({ userType, fallback }) {
  const navigate = useNavigate();
  useEffect(() => {
    const intent = userType === 'client' ? getBookingIntent() : null;
    if (intent) {
      navigate(intent.path, { replace: true, state: { resumeBooking: true } });
    } else {
      clearBookingIntent();
      navigate(fallback, { replace: true });
    }
  }, [fallback, navigate, userType]);
  return <FullScreenLoading />;
}

export function RecoveryWatcher({ onChange }) {
  const loc = useLocation();
  useEffect(() => {
    onChange(isPasswordRecoveryUrl());
  }, [loc.pathname, loc.search, loc.hash, onChange]);
  return null;
}

export function LogoutRedirectResetter({ redirectPath, onClear }) {
  const loc = useLocation();

  useEffect(() => {
    if (!redirectPath) return;
    if (loc.pathname === redirectPath) onClear();
  }, [loc.pathname, redirectPath, onClear]);

  return null;
}

export function SelectBusinessRouteGuard({ user, onLogout, onSessionExpired, professionalRole }) {
  const [loadedBusinesses, setLoadedBusinesses] = useState(null);
  const [retryKey, setRetryKey] = useState(0);

  const ownerId = professionalRole === 'partner' ? null : user?.id;
  const businessLoad = ownerId && loadedBusinesses?.ownerId === ownerId && loadedBusinesses.retryKey === retryKey
    ? loadedBusinesses
    : { status: 'loading', businesses: [] };

  useEffect(() => {
    let active = true;

    if (professionalRole === 'partner') return () => { active = false; };
    if (!ownerId) {
      void onSessionExpired?.('/login');
      return () => { active = false; };
    }

    (async () => {
      try {
        const { data, error } = await withAuthRetry(
          () => supabase
            .from('businesses')
            .select('id, name, slug, logo_path, business_type, zip_code, street, number, complement, neighborhood, city, state')
            .eq('owner_id', ownerId)
            .order('created_at', { ascending: true }),
          7000,
          'owner-business-list'
        );

        if (!active) return;
        if (error) throw error;
        if (!Array.isArray(data)) throw new Error('business_list_invalid_response');
        setLoadedBusinesses({ ownerId, retryKey, status: 'ready', businesses: data });
      } catch (error) {
        if (!active) return;
        if (isAuthSessionError(error)) {
          await onSessionExpired?.('/login');
          return;
        }
        setLoadedBusinesses({ ownerId, retryKey, status: 'error', businesses: [] });
      }
    })();

    return () => {
      active = false;
    };
  }, [onSessionExpired, professionalRole, retryKey, ownerId]);

  if (professionalRole === 'partner') return <Navigate to="/selecionar-negocio-parceiro" replace />;
  if (businessLoad.status === 'loading') return <FullScreenLoading text="Carregando..." />;
  if (businessLoad.status === 'error') return (
    <FullScreenError
      message={ptBR.dashboard.inline_errors.business_selection_load_error}
      onRetry={() => setRetryKey((current) => current + 1)}
    />
  );
  if (businessLoad.businesses.length > 1) return (
    <SelectBusiness
      onLogout={onLogout}
      professionalRole={professionalRole}
      businesses={businessLoad.businesses}
    />
  );
  if (businessLoad.businesses.length === 0) return <Navigate to="/conta-profissional" replace />;
  return <Navigate to="/dashboard" replace />;
}
