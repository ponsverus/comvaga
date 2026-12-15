import { useEffect, useMemo, useRef, useState } from 'react';
import { ptBR } from '../../../feedback/messages/ptBR';
import { supabase } from '../../../shared/api/supabase';
import { withAuthRetry } from '../../../shared/lib/auth/authSession';

const msgs = ptBR.partnerBusinessCenter;

export function usePartnerBusinessSearch(feedback) {
  const [term, setTerm] = useState('');
  const [searchRefreshKey, setSearchRefreshKey] = useState(0);
  const [searchResult, setSearchResult] = useState(null);
  const searchRequest = useMemo(() => ({ query: term.trim(), revision: searchRefreshKey }), [term, searchRefreshKey]);
  const currentSearch = searchResult?.request === searchRequest ? searchResult : null;
  const searchRows = currentSearch?.rows || [];
  const searchFailed = currentSearch?.failed ?? false;
  const searching = searchRequest.query.length >= 3 && !currentSearch;
  const [searchOpen, setSearchOpen] = useState(false);
  const desktopSearchRef = useRef(null);
  const desktopSearchInputRef = useRef(null);
  const searchResultsRef = useRef(null);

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

  const handleSearchChange = (event) => setTerm(event.target.value);
  const refreshSearch = () => setSearchRefreshKey((revision) => revision + 1);
  const toggleSearch = () => {
    if (searchOpen) setTerm('');
    setSearchOpen(!searchOpen);
  };

  return {
    term,
    searchRows,
    searchFailed,
    searching,
    searchOpen,
    desktopSearchRef,
    desktopSearchInputRef,
    searchResultsRef,
    handleSearchChange,
    toggleSearch,
    refreshSearch,
  };
}
