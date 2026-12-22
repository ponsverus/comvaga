import UsernameInput from './UsernameInput';
import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../shared/api/supabase';
import { withAuthRetry } from '../../shared/lib/auth/authSession';
import { normalizeUsername, isValidUsername } from '../../shared/lib/username';
import { getRequestErrorKey } from '../../shared/lib/errors/requestError';
import { ptBR } from '../../feedback/messages/ptBR';
import { useFeedback } from '../../feedback/useFeedback';

export default function UsernameField({ userId }) {
  const feedback = useFeedback();
  const [profile, setProfile] = useState(null);
  const [value, setValue] = useState('');
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const scope = useRef(null);
  const ready = Boolean(userId && profile?.userId === userId);
  const load = useCallback(async (isCurrent) => {
    const { data, error } = await withAuthRetry(() => supabase.from('users').select('username').eq('id', userId).single(), 6000, 'account-username');
    if (!isCurrent()) return null;
    if (error) throw error;
    if (!data || !(data.username === null || typeof data.username === 'string')) throw new Error('username_unavailable');
    setProfile({ userId, username: data.username || '' });
    setValue(data.username || '');
    setEditing(false);
    return true;
  }, [userId]);
  useEffect(() => {
    const current = {};
    scope.current = current;
    const isCurrent = () => scope.current === current;
    if (userId) load(isCurrent).catch(() => {
      if (isCurrent()) feedback.showSectionFailure(ptBR.identity.load_error, { retry: { isCurrent, run: () => load(isCurrent) } });
    });
    return () => { if (isCurrent()) scope.current = null; };
  }, [feedback, load, userId]);

  const save = async () => {
    if (!ready || saving) return;
    const username = normalizeUsername(value);
    if (!isValidUsername(username)) { feedback.showMessage('identity.invalid'); return; }
    const current = scope.current;
    const isCurrent = () => scope.current === current;
    setSaving(true);
    try {
      const { data, error } = await withAuthRetry(() => supabase.rpc('set_account_username', { p_username: username, p_user_id: userId }), 8000, 'set-account-username');
      if (!isCurrent()) return;
      if (error) throw error;
      if (data?.error) throw Object.assign(new Error(data.error), { code: data.error });
      if (data?.username !== username) throw new Error('username_save_unconfirmed');
      setProfile({ userId, username });setValue(username);setEditing(false);
      feedback.showMessage('identity.saved');
    } catch (error) {
      if (!isCurrent()) return;
      const request = getRequestErrorKey(error);
      if (request === 'alerts.rate_limit_exceeded') feedback.showMessage('identity.rate_limited');
      else if (error?.code === 'username_taken' || error?.code === '23505') feedback.showMessage('identity.taken');
      else if (error?.code === 'username_invalid' || error?.code === '23514') feedback.showMessage('identity.invalid');
      else if (request && request !== 'alerts.request_timeout') feedback.showMessage(request);
      else if (request === 'alerts.request_timeout' || error?.message === 'username_save_unconfirmed') {
        feedback.showSectionFailure(ptBR.identity.save_unknown, { retry: { isCurrent, run: () => load(isCurrent) } });
      } else feedback.showMessage('identity.save_error');
    } finally { if (isCurrent()) setSaving(false); }
  };
  const text = ptBR.identity;
  return <div className="flex items-start gap-3 border-b border-gray-800 px-4 py-3 sm:px-6">
    <label htmlFor={`username-${userId}`} className="w-[74px] shrink-0 py-2 text-[14px] leading-5 text-gray-500 uppercase">{text.label}</label>
    <div className="min-w-0 flex-1">
      <UsernameInput id={`username-${userId}`}
        value={ready ? value : ''} onChange={event => setValue(event.target.value)} readOnly={!ready || !editing || saving}
        className="w-full bg-transparent px-0 py-2 text-[14px] text-white placeholder-gray-600 outline-none" />
    </div>
    <button type="button" disabled={!ready || saving || (editing && normalizeUsername(value) === profile.username)}
      onClick={() => editing ? save() : setEditing(true)}
      className={editing ? 'shrink-0 rounded-full border border-primary/30 px-3 py-1 text-[12px] uppercase text-primary disabled:opacity-40' : 'shrink-0 rounded-full bg-primary px-3 py-1 text-[12px] uppercase text-black disabled:opacity-40'}>
      {!ready ? text.loading : saving ? text.saving : editing ? text.save : text.edit}
    </button>
  </div>;
}
