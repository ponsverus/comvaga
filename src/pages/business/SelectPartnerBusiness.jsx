import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ArrowRight, LogOut, RefreshCw, Send } from 'lucide-react';
import { ProfessionalIcon, SearchIcon, UserIcon } from '../../shared/ui/icons';
import SearchEmptyState from '../../shared/ui/SearchEmptyState';
import { ptBR } from '../../feedback/messages/ptBR';
import { useFeedback } from '../../feedback/useFeedback';
import { supabase } from '../../shared/api/supabase';
import { withAuthRetry } from '../../shared/lib/auth/authSession';
import { getPublicUrl } from '../../shared/api/storageUrls';

const msgs = ptBR.partnerBusinessCenter;

function formatBusinessAddress(business) {
  const street = String(business?.street || '').trim();
  const number = String(business?.number || '').trim();
  const neighborhood = String(business?.neighborhood || '').trim();
  const city = String(business?.city || '').trim();
  const state = String(business?.state || '').trim().toUpperCase();

  return [
    street && number ? `${street}, ${number}` : street,
    neighborhood,
    state || (!neighborhood ? city : ''),
  ].filter(Boolean).join(' - ');
}

function normalizeTag(row) {
  const status = String(row?.status || '').toLowerCase();
  if (status === 'active') return 'Ativo';
  if (status === 'pending') return 'Aguardando';
  if (status === 'deleted') return 'Excluído';
  if (status === 'inactive') return 'Inativo';
  return row?.tag === 'AVAILABLE' ? 'Disponível' : String(row?.tag || 'Disponível');
}

function tagClass(row) {
  const tag = normalizeTag(row).toLowerCase();
  if (tag === 'ativo') return 'border-green-500/30 bg-green-500/10 text-green-300';
  if (tag === 'aguardando') return 'border-yellow-500/30 bg-yellow-500/10 text-yellow-300';
  if (tag === 'excluído') return 'border-red-500/30 bg-red-500/10 text-red-300';
  if (tag === 'inativo') return 'border-gray-500/30 bg-gray-500/10 text-gray-300';
  return 'border-primary/30 bg-primary/10 text-primary';
}

function BusinessAvatar({ business }) {
  const logoUrl = getPublicUrl('logos', business?.logo_path);
  return (
    <div className="w-12 h-12 rounded-full overflow-hidden border border-gray-700 bg-dark-200 shrink-0 flex items-center justify-center">
      {logoUrl ? (
        <img src={logoUrl} alt={business?.name || 'Negócio'} className="w-full h-full rounded-full object-cover" />
      ) : (
        <div className="w-full h-full rounded-full bg-gradient-to-br from-primary to-yellow-600 flex items-center justify-center">
          <ProfessionalIcon className="w-6 h-6 text-black" />
        </div>
      )}
    </div>
  );
}

function BusinessInfo({ business }) {
  const formatted_address = formatBusinessAddress(business);
  return (
    <div className="flex-1 min-w-0">
      <div className="font-normal text-white truncate">{business?.name}</div>
      {business?.business_type && (
        <div className="text-xs text-gray-500 uppercase mt-0.5">{business.business_type}</div>
      )}
      {formatted_address && (
        <div className="text-xs text-gray-600 uppercase mt-0.5">{formatted_address}</div>
      )}
    </div>
  );
}

export default function SelectPartnerBusiness({ user, onLogout }) {
  const navigate = useNavigate();
  const feedback = useFeedback();
  const userId = user?.id;
  const centerRequest = useMemo(() => ({ userId }), [userId]);
  const [centerResult, setCenterResult] = useState(null);
  const currentCenter = centerResult?.request === centerRequest ? centerResult : null;
  const links = currentCenter?.rows || [];
  const loading = !currentCenter;
  const centerRunRef = useRef(0);
  const [refreshing, setRefreshing] = useState(false);
  const [term, setTerm] = useState('');
  const [searchRefreshKey, setSearchRefreshKey] = useState(0);
  const [searchResult, setSearchResult] = useState(null);
  const searchRequest = useMemo(() => ({ query: term.trim(), revision: searchRefreshKey }), [term, searchRefreshKey]);
  const currentSearch = searchResult?.request === searchRequest ? searchResult : null;
  const searchRows = currentSearch?.rows || [];
  const searchFailed = currentSearch?.failed ?? false;
  const searching = searchRequest.query.length >= 3 && !currentSearch;
  const [requestingId, setRequestingId] = useState(null);
  const [requester, setRequester] = useState(null);
  const requesterName = requester?.userId === userId ? requester?.name : '';
  const profileName = String(user?.user_metadata?.name || '').trim();
  const [searchOpen, setSearchOpen] = useState(false);
  const desktopSearchRef = useRef(null);
  const desktopSearchInputRef = useRef(null);
  const searchResultsRef = useRef(null);

  const showRequestAlert = (message, variant = 'warning') => {
    feedback.showCustom({ title: msgs.request_title, body: message, variant, screen: variant === 'success' ? 'light' : 'dark', buttonText: ptBR.alerts.actions.ok });
  };

  useEffect(() => {
    if (profileName || !userId) return;
    let active = true;
    withAuthRetry(() => supabase
      .from('users')
      .select('name')
      .eq('id', userId)
      .maybeSingle(), 6000, 'partner-profile-name')
      .then(({ data }) => {
        const name = String(data?.name || '').trim();
        if (active && name && name.toLowerCase() !== 'sem nome') setRequester({ userId, name });
      })
      .catch((error) => {
        if (active) console.error('Partner profile name load error:', error);
      });
    return () => { active = false; };
  }, [profileName, userId]);

  const loadCenter = useCallback(() => {
    const run = ++centerRunRef.current;
    const isCurrent = () => centerRunRef.current === run;
    return withAuthRetry(() => supabase.rpc('get_partner_business_center'), 7000, 'partner-business-center')
      .then(({ data, error }) => {
        if (!isCurrent()) return;
        if (error) throw error;
        setCenterResult({ request: centerRequest, rows: data || [] });
      })
      .catch((error) => {
        if (!isCurrent()) return;
        setCenterResult((previous) => previous?.request === centerRequest
          ? previous
          : { request: centerRequest, rows: [] });
        console.error('Partner business center load error:', error);
        feedback.showCustom({ title: msgs.load_error_title, body: msgs.load_error, variant: 'danger', screen: 'dark', buttonText: ptBR.alerts.actions.ok });
      })
      .finally(() => {
        if (isCurrent()) setRefreshing(false);
      });
  }, [centerRequest, feedback]);

  useEffect(() => {
    void loadCenter();
    return () => { centerRunRef.current += 1; };
  }, [loadCenter]);

  useEffect(() => {
    if (!searchOpen) return;
    desktopSearchInputRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    if (!searchOpen) return undefined;

    const handlePointerDown = (event) => {
      if (desktopSearchRef.current?.contains(event.target)) return;
      if (searchResultsRef.current?.contains(event.target)) return;
      setSearchOpen(false);
      setTerm('');
    };

    document.addEventListener('pointerdown', handlePointerDown);
    return () => document.removeEventListener('pointerdown', handlePointerDown);
  }, [searchOpen]);

  const selectBusiness = (row) => {
    if (!row?.can_open_dashboard || !row?.business_id || !user?.id) return;
    try {
      window.localStorage?.setItem(`comvaga:last-partner-business:${user.id}`, row.business_id);
    } catch {
      // The dashboard can still open using the business ID in the navigation state.
    }
    navigate('/dashboard', { state: { businessId: row.business_id } });
  };

  useEffect(() => {
    const { query: clean } = searchRequest;
    if (clean.length < 3) return;
    let cancelled = false;
    const timeout = window.setTimeout(() => {
      const search = async () => {
        try {
          const { data, error } = await withAuthRetry(
            () => supabase.rpc('search_partner_businesses', {
              p_term: clean,
              p_limit: 10,
            }),
            7000,
            'partner-business-search'
          );
          if (cancelled) return;
          if (error) throw error;
          setSearchResult({ request: searchRequest, rows: data || [], failed: false });
        } catch (error) {
          if (cancelled) return;
          console.error('Partner business search error:', error);
          setSearchResult({ request: searchRequest, rows: [], failed: true });
          feedback.showCustom({ title: msgs.search_error_title, body: msgs.search_error, variant: 'danger', screen: 'dark', buttonText: ptBR.alerts.actions.ok });
        }
      };
      search();
    }, 300);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [feedback, searchRequest]);

  const requestAccess = async (row) => {
    const name = (
      profileName
      || requesterName
      || String(user?.email || '').split('@')[0]
      || 'Profissional'
    ).trim().replace(/\s+/g, ' ');

    setRequestingId(row.business_id);
    try {
      const { data, error } = await withAuthRetry(
        () => supabase.rpc('request_partner_access', {
          p_business_id: row.business_id,
          p_name: name,
        }),
        8000,
        'partner-access-request'
      );
      if (error) throw error;

      const status = String(data?.status || '');
      if (status === 'pending_approval') {
        showRequestAlert(msgs.request_pending_approval, 'success');
      } else if (status === 'ok') {
        showRequestAlert(msgs.request_active, 'success');
      }

      await loadCenter();
      setSearchRefreshKey((key) => key + 1);
    } catch (error) {
      const raw = String(error?.message || '').toLowerCase();
      if (raw.includes('access_inactive')) {
        showRequestAlert(msgs.access_inactive);
      } else if (raw.includes('future_plan_professional_limit_reached')) {
        showRequestAlert(msgs.future_plan_professional_limit_reached);
      } else if (raw.includes('plan_professional_limit_reached')) {
        showRequestAlert(msgs.plan_professional_limit_reached);
      } else if (raw.includes('partner_plan_unavailable')) {
        showRequestAlert(ptBR.dashboard.partner_plan_unavailable.body);
      } else if (raw.includes('owner_cannot_request_partner_access')) {
        showRequestAlert(msgs.owner_cannot_request_partner_access);
      } else {
        console.error('Partner access request error:', error);
        showRequestAlert(msgs.request_error, 'danger');
      }
    } finally {
      setRequestingId(null);
    }
  };

  const refresh = () => {
    setRefreshing(true);
    void loadCenter();
  };

  const handleSearchChange = (event) => setTerm(event.target.value);

  const renderBusinessRow = (row, { searchResult = false } = {}) => {
    const canOpen = !searchResult && row?.can_open_dashboard;
    const canRequest = searchResult && row?.can_request === true;
    const unavailable = searchResult && !canRequest && !row.professional_id;
    const showAction = canOpen || canRequest;
    const pillLabel = unavailable ? 'Indisponível' : normalizeTag(row);
    const pillClass = unavailable ? 'border-gray-500/30 bg-gray-500/10 text-gray-300' : tagClass(row);
    return (
      <div
        key={`${searchResult ? 'search' : 'link'}:${row.business_id}:${row.professional_id || 'none'}`}
        className="w-full bg-dark-100 border border-gray-800 rounded-custom p-4 transition-all text-left"
      >
        <div className="flex items-start gap-4">
          <BusinessAvatar business={row} />
          <BusinessInfo business={row} />
          <div className="flex shrink-0 items-start pt-0.5">
            <span className={`rounded-full border px-3 py-1 text-[11px] font-normal uppercase ${pillClass}`}>
              {pillLabel}
            </span>
          </div>
        </div>
        {showAction && (
          <div className="mt-4">
            {canOpen && (
              <button
                type="button"
                onClick={() => selectBusiness(row)}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-full bg-primary px-6 text-xs font-normal uppercase text-black transition-colors hover:bg-yellow-400"
              >
                Acessar <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
            {canRequest && (
              <button
                type="button"
                disabled={requestingId === row.business_id}
                onClick={() => requestAccess(row)}
                className="flex h-10 w-full items-center justify-center gap-2 rounded-full border border-primary/30 px-6 text-xs font-normal uppercase text-primary transition-colors hover:border-primary hover:bg-primary/10 disabled:opacity-60"
              >
                <Send className="h-3.5 w-3.5" />
                {requestingId === row.business_id ? 'Enviando' : 'Solicitar'}
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4" />
          <div className="uppercase text-primary text-xl">Carregando...</div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black text-white px-4 py-10 relative overflow-hidden">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 -left-20 w-96 h-96 bg-primary/5 rounded-full blur-[120px] animate-pulse" />
        <div className="absolute bottom-1/4 -right-20 w-96 h-96 bg-primary/5 rounded-full blur-[120px] animate-pulse animation-delay-1s" />
      </div>

      <div className="relative z-10 mx-auto w-full max-w-4xl">
        <h1 className="sr-only">Selecionar negócio parceiro</h1>
        <div className="mb-8 flex items-center justify-between gap-4">
          <img src="/comvaga-logo.png" alt="COMVAGA" className="h-14 w-auto object-contain" />
          <div className="flex items-center gap-2">
            <div ref={desktopSearchRef} className="relative hidden md:block">
              <div
                className={[
                  'relative flex h-11 items-center overflow-hidden rounded-full transition-all duration-300 ease-out',
                  searchOpen
                    ? 'w-72 border border-white/10 bg-black/40 backdrop-blur-md lg:w-96'
                    : 'w-11 border border-transparent bg-transparent',
                ].join(' ')}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (searchOpen) setTerm('');
                    setSearchOpen(!searchOpen);
                  }}
                  className="flex h-11 w-11 shrink-0 items-center justify-center text-gray-300 transition-colors hover:text-primary"
                  aria-label="Pesquisar negócio"
                >
                  <SearchIcon strokeWidth={1.6} className="h-[18px] w-[18px]" />
                </button>
                <input
                  ref={desktopSearchInputRef}
                  type="search"
                  value={term}
                  onChange={handleSearchChange}
                  placeholder="Pesquisar negócio"
                  className={`placeholder:uppercase ${[
                    'min-w-0 flex-1 bg-transparent pr-4 text-sm uppercase text-white placeholder:text-gray-500 focus:outline-none transition-opacity duration-200',
                    searchOpen ? 'opacity-100' : 'pointer-events-none opacity-0',
                  ].join(' ')}`}
                  tabIndex={searchOpen ? 0 : -1}
                />
                {searching && searchOpen && term.trim().length >= 3 && (
                  <div className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2">
                    <div className="h-4 w-4 rounded-full border border-primary border-t-transparent animate-spin" />
                  </div>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={refresh}
              disabled={refreshing}
              className="inline-flex h-11 w-11 items-center justify-center text-gray-300 transition-colors hover:text-primary disabled:opacity-60"
              title="Atualizar"
              aria-label="Atualizar"
            >
              <RefreshCw className={`h-6 w-6 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => onLogout('/login/parceiro')}
              className="inline-flex items-center justify-center gap-2 rounded-button bg-red-600 px-4 py-1.5 text-sm font-normal uppercase transition-colors hover:bg-red-700 sm:py-2"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden sm:inline">Sair</span>
            </button>
          </div>
        </div>

        <div className="mb-8">
          <div className="flex items-center justify-center md:hidden">
            <div className="relative flex h-11 w-full max-w-md items-center rounded-full border border-white/10 bg-black/40 backdrop-blur-md">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center text-gray-300">
                <SearchIcon strokeWidth={1.6} className="h-[18px] w-[18px]" />
              </div>
              <input
                type="search"
                value={term}
                onChange={handleSearchChange}
                placeholder="Pesquisar negócio"
                className="placeholder:uppercase min-w-0 flex-1 bg-transparent pr-4 text-sm uppercase text-white placeholder:text-gray-500 focus:outline-none"
              />
                {searching && term.trim().length >= 3 && (
                  <div className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2">
                    <div className="h-4 w-4 rounded-full border border-primary border-t-transparent animate-spin" />
                  </div>
                )}
            </div>
          </div>

          {term.trim().length >= 3 && !searching && !searchFailed && searchRows.length === 0 && (
            <SearchEmptyState className="mt-3" />
          )}

          {term.trim().length >= 3 && searchRows.length > 0 && (
            <div ref={searchResultsRef} className="mt-4 space-y-3">
              {searchRows.map((row) => renderBusinessRow(row, { searchResult: true }))}
            </div>
          )}
        </div>

        <div className="space-y-3">
          {links.length ? (
            links.map((row) => renderBusinessRow(row))
          ) : (
            <div className="px-4 py-8 text-center text-sm font-normal text-gray-500">
              <div className="mb-2 text-xl">:(</div>
            </div>
          )}
        </div>

        <div className="mt-8 flex justify-center">
          <button
            type="button"
            onClick={() => navigate('/conta-profissional')}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-full border border-gray-700 px-6 text-xs font-normal uppercase text-gray-300 transition-colors hover:border-primary hover:text-primary"
          >
            <UserIcon className="h-4 w-4" />
            Minha conta
          </button>
        </div>
      </div>
    </div>
  );
}
