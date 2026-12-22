import UsernameField from '../../features/accountIdentity/UsernameField';
import { maskedPrivateValue } from '../../shared/lib/textValues.js';
import { fetchCurrentClientId } from '../../entities/client/clientsApi';
import { IMAGE_ACCEPT } from '../../shared/lib/media/imageProcessing';
import { useState, useEffect, useCallback, useMemo } from 'react';
import { Link, useNavigate } from 'react-router';
import { LogOut } from 'lucide-react';
import { SearchIcon, TimePastIcon, UserIcon } from '../../shared/ui/icons';
import AppFooter from '../../shared/ui/AppFooter';
import SectionLoadStatus from '../../feedback/ui/SectionLoadStatus';
import { ptBR } from '../../feedback/messages/ptBR';
import { useSectionLoadFeedback } from '../../feedback/useSectionLoadFeedback';
import MobileImagePickerButton from '../../shared/ui/MobileImagePickerButton';
import { useFeedback } from '../../feedback/useFeedback';
import { getPublicUrl } from '../../shared/api/storageUrls';
import { getRequestErrorKey } from '../../shared/lib/errors/requestError';
import {
  fetchClientProfile,
} from './api/clientAreaApi';
import Heart from './components/Heart';
import BookingsSection from './components/BookingsSection';
import FavoritesSection from './components/FavoritesSection';
import SearchResults from './components/SearchResults';
import { useClientAccount } from './hooks/useClientAccount';
import { useClientActivity } from './hooks/useClientActivity';
import { useClientSearch } from './hooks/useClientSearch';
import { PAGE_SIZE } from './activityPagination';


export default function ClientArea({ user, onLogout, userType = 'client' }) {
  const navigate = useNavigate();
  const feedback = useFeedback();

  const uiAlert = useCallback((key, variant = 'info', params = {}) => {
    if (feedback?.showMessage) return feedback.showMessage(key, { variant, ...params });
    return Promise.resolve();
  }, [feedback]);

  const uiConfirm = async (key, variant = 'warning') => {
    return !!(await feedback.confirm(key, { variant }));
  };

  const [activeTab,       setActiveTab]       = useState('appointments');
  const userId = user?.id;
  const account = useMemo(() => ({ userId }), [userId]);
  const [loadedAccount, setLoadedAccount] = useState(null);
  const loading = loadedAccount !== account;
  const {
    searchOpen,
    searchTerm,
    searchRows,
    searching,
    searchError,
    desktopSearchRef,
    desktopSearchInputRef,
    clearSearch,
    handleSearchChange,
    toggleDesktopSearch,
  } = useClientSearch(feedback);

  const {
    avatarPath,
    uploadingAvatar,
    fileInputRef,
    profileName,
    setProfileName,
    savingProfile,
    newEmail,
    setNewEmail,
    clientPhone,
    setClientPhone,
    newPassword,
    setNewPassword,
    confirmPassword,
    setConfirmPassword,
    savingAccountField,
    deletingAccount,
    isEmailVisible,
    isAccountFieldEditing,
    accountFieldChanged,
    accountInputStateClass,
    startAccountEditing,
    saveAccountField,
    openFilePicker,
    onPickAvatar,
    saveName,
    saveEmail,
    savePhone,
    savePassword,
    handleDeleteClientAccount,
    applyProfile,
  } = useClientAccount({ user, onLogout, navigate, uiAlert, uiConfirm });

  const [clientIdentity, setClientIdentity] = useState(null);
  const clientId = clientIdentity?.account === account ? clientIdentity.id : null;
  const {
    appointments,
    favorites,
    appointmentsHasMore,
    favoritesHasMore,
    appointmentsLoadingMore,
    favoritesLoadingMore,
    favoritesPageFailure,
    removingFavoriteId,
    reviewsByAppointment,
    reviewLoading,
    reviewTarget,
    reviewRating,
    setReviewRating,
    reviewText,
    setReviewText,
    appointmentsByStatus,
    fetchAppointments,
    fetchFavorites,
    applyInitialAppointments,
    applyInitialFavorites,
    clearActivity,
    sections,
    loadSection,
    subscribeRealtime,
    cancelAppointment,
    rebookAppointment,
    openReview,
    submitAppointmentReview,
    removeFavorite,
    loadMoreAppointments,
    loadMoreFavorites,
  } = useClientActivity({ clientId, uiAlert, uiConfirm, feedback, navigate });

  useEffect(() => {
    if (!account.userId) return;
    let active = true;
    const isActive = () => active;
    clearActivity();

    loadSection('account', {
      isActive,
      load: () => fetchClientProfile(account.userId),
      apply: applyProfile,
    });

    async function loadActivity() {
      try {
        const currentClientId = await fetchCurrentClientId();
        if (!active) return;
        if (!currentClientId) throw new Error('Perfil de cliente indisponível');
        setClientIdentity({ account, id: currentClientId });
        loadSection('appointments', {
          isActive,
          load: () => fetchAppointments({ clientId: currentClientId, limit: PAGE_SIZE + 1 }),
          apply: applyInitialAppointments,
        });
        loadSection('favorites', {
          isActive,
          load: () => fetchFavorites({ clientId: currentClientId, limit: PAGE_SIZE + 1 }),
          apply: applyInitialFavorites,
        });
      } catch (error) {
        if (!active) return;
        const requestKey = getRequestErrorKey(error);
        uiAlert(requestKey || 'clientArea.load_data_error', 'warning');
      } finally {
        if (active) setLoadedAccount(account);
      }
    }
    void loadActivity();
    return () => { active = false; };
  }, [account, fetchAppointments, fetchFavorites, applyProfile, applyInitialAppointments,
    applyInitialFavorites, clearActivity, loadSection, uiAlert]);

  const sectionMessages = ptBR.clientArea.section_load_errors;
  useSectionLoadFeedback(loading ? undefined : sections[activeTab], sectionMessages[activeTab]);
  useSectionLoadFeedback(!loading && activeTab === 'appointments' ? sections.reviews : undefined, sectionMessages.reviews);
  useSectionLoadFeedback(
    !loading && activeTab === 'favorites' ? favoritesPageFailure : undefined,
    ptBR.clientArea.load_more_favorites_error,
  );
  const profileReady = sections.account?.status === 'ready';

  useEffect(() => subscribeRealtime(), [subscribeRealtime]);

  const dataEditButtonClass = 'shrink-0 rounded-full bg-primary px-3 py-1 text-[12px] font-normal uppercase text-black transition-colors hover:bg-primary/90 disabled:opacity-50';
  const dataSaveButtonClass = 'shrink-0 rounded-full border border-primary/30 px-3 py-1 text-[12px] font-normal uppercase text-primary transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-40';
  const dataInputClass = 'w-full bg-transparent px-0 py-2 text-[14px] text-white placeholder-gray-600 outline-none focus:text-white';
  const dataPillInputClass = 'w-full rounded-full border border-gray-800 bg-transparent px-4 py-2 text-center text-[14px] text-white placeholder-gray-600 outline-none focus:border-primary/50 focus:text-white';

  const renderAccountAction = (field, saveFn, saving) => (
    isAccountFieldEditing(field) ? (
      <button
        type="button"
        disabled={saving || !accountFieldChanged(field)}
        onClick={() => saveAccountField(field, saveFn)}
        className={`uppercase ${dataSaveButtonClass}`}
      >
        {saving ? 'Salvando' : 'Salvar'}
      </button>
    ) : (
      <button
        type="button"
        disabled={saving || (!profileReady && (field === 'name' || field === 'phone'))}
        onClick={() => startAccountEditing(field)}
        className={`uppercase ${dataEditButtonClass}`}
      >
        Editar
      </button>
    )
  );
  const avatarUrl = profileReady ? getPublicUrl('avatars', avatarPath) : '';
  const clientName  = String((profileReady && profileName) || user?.user_metadata?.name || '—').trim();
  const avatarFallback = clientName?.[0]?.toUpperCase() || '?';
  if (loading) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center">
        <div className="uppercase text-primary text-2xl animate-pulse">Carregando...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black text-white">
      <header className="bg-dark-100 border-b border-gray-800 sticky top-0 z-50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="flex justify-between items-center h-16 sm:h-20">
            <div className="relative">
              <Link to="/" className="flex items-center gap-3">
                <div className="relative w-10 h-10 sm:w-12 sm:h-12 rounded-full overflow-hidden border border-gray-800 bg-dark-200 flex items-center justify-center">
                  {avatarUrl
                    ? <img src={avatarUrl} alt="Avatar" className="w-full h-full object-cover" />
                    : <span className="text-white font-normal">{avatarFallback}</span>
                  }
                </div>
                <div className="hidden sm:block">
                  <h1 className="uppercase text-xl sm:text-2xl font-normal">Minha área</h1>
                  <p className="uppercase text-xs text-blue-400 -mt-1">Cliente</p>
                </div>
              </Link>
              {profileReady && (
                <MobileImagePickerButton
                  label="Alterar foto do perfil"
                  uploading={uploadingAvatar}
                  onClick={openFilePicker}
                />
              )}
            </div>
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
                    onClick={toggleDesktopSearch}
                    className="flex h-11 w-11 shrink-0 items-center justify-center text-gray-300 transition-colors hover:text-primary"
                    aria-label="Pesquisar negócio ou profissional"
                  >
                    <SearchIcon strokeWidth={1.6} className="h-[18px] w-[18px]" />
                  </button>
                  <input
                    ref={desktopSearchInputRef}
                    type="search"
                    value={searchTerm}
                    onChange={handleSearchChange}
                    placeholder={ptBR.identity.search_placeholder}
                    className={`placeholder:uppercase ${[
                      'min-w-0 flex-1 bg-transparent pr-4 text-sm uppercase text-white placeholder:text-gray-500 focus:outline-none transition-opacity duration-200',
                      searchOpen ? 'opacity-100' : 'pointer-events-none opacity-0',
                    ].join(' ')}`}
                    tabIndex={searchOpen ? 0 : -1}
                  />
                  {searching && searchOpen && String(searchTerm || '').trim().length >= 3 && (
                    <div className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2">
                      <div className="h-4 w-4 rounded-full border border-primary border-t-transparent animate-spin" />
                    </div>
                  )}
                </div>
                {searchOpen && (
                  <SearchResults
                    searchTerm={searchTerm}
                    searching={searching}
                    searchError={searchError}
                    searchRows={searchRows}
                    onSelectResult={clearSearch}
                  />
                )}
              </div>
              <input ref={fileInputRef} type="file" accept={IMAGE_ACCEPT} onChange={onPickAvatar} className="hidden" />
              <button onClick={openFilePicker} disabled={uploadingAvatar || !profileReady} className="hidden h-9 px-5 bg-dark-200 border border-gray-800 hover:border-primary/50 rounded-button text-sm transition-all uppercase focus:outline-none sm:inline-block">
                {uploadingAvatar ? 'Enviando...' : 'Foto'}
              </button>
              <button onClick={() => onLogout?.()} className="h-7 sm:h-9 flex items-center gap-2 px-5 max-sm:px-4 md:px-4 bg-red-600 hover:bg-red-700 text-white rounded-button text-sm transition-all uppercase focus:outline-none">
                <LogOut className="w-4 h-4" />
                <span className="uppercase hidden sm:inline">Sair</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="mb-8 md:hidden">
          <div className="mx-auto max-w-md">
            <div className="relative flex h-11 items-center overflow-hidden rounded-full border border-white/10 bg-black/40 backdrop-blur-md">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center text-gray-300">
                <SearchIcon strokeWidth={1.6} className="h-[18px] w-[18px]" />
              </div>
              <input
                type="search"
                value={searchTerm}
                onChange={handleSearchChange}
                placeholder={ptBR.identity.search_placeholder}
                className="placeholder:uppercase min-w-0 flex-1 bg-transparent pr-4 text-sm uppercase text-white placeholder:text-gray-500 focus:outline-none"
              />
              {searching && String(searchTerm || '').trim().length >= 3 && (
                <div className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2">
                  <div className="h-4 w-4 rounded-full border border-primary border-t-transparent animate-spin" />
                </div>
              )}
            </div>
            <SearchResults
              mobile
              searchTerm={searchTerm}
              searching={searching}
              searchError={searchError}
              searchRows={searchRows}
              onSelectResult={clearSearch}
            />
          </div>
        </div>

        <div className="mb-8">
          <h2 className="text-3xl sm:text-4xl font-normal mb-2">Olá {clientName} :)</h2>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 mb-8 items-start">
          <button onClick={() => setActiveTab('appointments')} className="bg-dark-100 border border-gray-800 rounded-custom p-6 hover:border-primary/50 transition-all text-left">
            <TimePastIcon className="w-8 h-8 text-blue-400 mb-3" />
            <h3 className="uppercase text-lg font-normal mb-1">{sections.appointments?.status === 'ready' ? `${appointments.length} ` : ''}Agendamentos</h3>
          </button>
          <button onClick={() => setActiveTab('favorites')} className="bg-dark-100 border border-gray-800 rounded-custom p-6 hover:border-primary/50 transition-all text-left">
            <Heart filled size={32} className="text-red-500 mb-3" />
            <h3 className="uppercase text-lg font-normal mb-1">{sections.favorites?.status === 'ready' ? `${favorites.length} ` : ''}Favoritos</h3>
          </button>
          <button onClick={() => setActiveTab('account')} className="bg-dark-100 border border-gray-800 rounded-custom p-6 hover:border-primary/50 transition-all text-left">
            <UserIcon className="w-8 h-8 text-primary mb-3" />
            <h3 className="uppercase text-lg font-normal mb-1">Dados</h3>
          </button>
        </div>

        <div className="bg-dark-100 border border-gray-800 rounded-custom overflow-hidden">
          <div className="flex border-b border-gray-800">
            {['appointments', 'favorites', 'account'].map(tab => (
              <button
                key={tab}
                onClick={() => setActiveTab(tab)}
                className={`uppercase flex-1 py-4 px-6 font-normal transition-all text-sm sm:text-base ${
                  activeTab === tab ? 'bg-primary/20 text-primary border-b-2 border-primary' : 'text-gray-400 hover:text-white'
                }`}
              >
                {tab === 'appointments' ? 'Agendamentos' : tab === 'favorites' ? 'Favoritos' : 'Dados'}
              </button>
            ))}
          </div>

          <div className={activeTab === 'account' ? '' : 'p-4 sm:p-6'}>
            <h2 className="sr-only">
              {activeTab === 'appointments' ? 'Agendamentos' : activeTab === 'favorites' ? 'Favoritos' : 'Dados da conta'}
            </h2>

            {activeTab === 'appointments' && (
              sections.appointments?.status === 'ready' ? (
                <BookingsSection
                  clientName={clientName}
                  groups={appointmentsByStatus}
                  hasMore={appointmentsHasMore}
                  loadingMore={appointmentsLoadingMore}
                  onLoadMore={loadMoreAppointments}
                  onCancel={cancelAppointment}
                  onRebook={rebookAppointment}
                  onOpenReview={openReview}
                  reviewsByBooking={reviewsByAppointment}
                  reviewTarget={reviewTarget}
                  reviewRating={reviewRating}
                  setReviewRating={setReviewRating}
                  reviewText={reviewText}
                  setReviewText={setReviewText}
                  reviewLoading={reviewLoading}
                  onSubmitReview={submitAppointmentReview}
                />
              ) : <SectionLoadStatus section={sections.appointments || { status: 'failed' }} messages={sectionMessages.appointments} />
            )}

            {activeTab === 'favorites' && (
              sections.favorites?.status === 'ready' ? (
                <FavoritesSection
                  favorites={favorites}
                  removingFavoriteId={removingFavoriteId}
                  hasMore={favoritesHasMore}
                  loadingMore={favoritesLoadingMore}
                  onRemove={removeFavorite}
                  onLoadMore={loadMoreFavorites}
                />
              ) : <SectionLoadStatus section={sections.favorites || { status: 'failed' }} messages={sectionMessages.favorites} />
            )}

            {activeTab === 'account' && (
              <>
                {!profileReady && (
                  <div className="px-4 sm:px-6">
                    <SectionLoadStatus section={sections.account} messages={sectionMessages.account} />
                  </div>
                )}
                <div className="flex items-start gap-3 border-b border-gray-800 px-4 py-3 sm:px-6">
                  <span className="uppercase w-[74px] shrink-0 py-2 text-[14px] leading-5 text-gray-500">Nome</span>
                  <div className="min-w-0 flex-1">
                    <input
                      type="text"
                      value={profileReady ? profileName : ''}
                      onChange={(e) => setProfileName(e.target.value)}
                      readOnly={!profileReady || !isAccountFieldEditing('name')}
                      className={`placeholder:uppercase ${dataInputClass} uppercase ${accountInputStateClass(isAccountFieldEditing('name'))}`}
                      placeholder="Nome do perfil"
                    />
                  </div>
                  {renderAccountAction('name', saveName, savingProfile)}
                </div>

                <UsernameField key={userId} userId={userId} />

                <div className="flex items-start gap-3 border-b border-gray-800 px-4 py-3 sm:px-6">
                  <span className="uppercase w-[74px] shrink-0 py-2 text-[14px] leading-5 text-gray-500">E-mail</span>
                  <div className="min-w-0 flex-1">
                    <input
                      type={isEmailVisible || isAccountFieldEditing('email') ? 'email' : 'text'}
                      value={isAccountFieldEditing('email') ? newEmail : maskedPrivateValue}
                      onChange={(e) => setNewEmail(e.target.value)}
                      readOnly={!isAccountFieldEditing('email')}
                      className={`placeholder:uppercase ${dataInputClass} uppercase truncate pr-2 ${accountInputStateClass(isAccountFieldEditing('email'))}`}
                      placeholder="E-mail de acesso"
                    />
                  </div>
                  {renderAccountAction('email', saveEmail, savingAccountField)}
                </div>

                <div className="flex items-start gap-3 border-b border-gray-800 px-4 py-3 sm:px-6">
                  <span className="uppercase w-[74px] shrink-0 py-2 text-[14px] leading-5 text-gray-500">Telefone</span>
                  <div className="min-w-0 flex-1">
                    <input
                      type="tel"
                      value={profileReady ? clientPhone : ''}
                      onChange={(e) => setClientPhone(e.target.value)}
                      readOnly={!profileReady || !isAccountFieldEditing('phone')}
                      className={`placeholder:uppercase ${dataInputClass} uppercase ${accountInputStateClass(isAccountFieldEditing('phone'))}`}
                      placeholder="WhatsApp"
                    />
                  </div>
                  {renderAccountAction('phone', savePhone, savingAccountField)}
                </div>

                <div className="px-4 py-3 sm:px-6">
                  <div className="mb-3 flex items-center justify-between gap-3">
                    <span className="uppercase text-[14px] leading-5 text-gray-500">Senha</span>
                    {renderAccountAction('password', savePassword, savingAccountField)}
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="password"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      readOnly={!isAccountFieldEditing('password')}
                      className={`placeholder:uppercase ${dataPillInputClass} ${accountInputStateClass(isAccountFieldEditing('password'))}`}
                      placeholder="Nova senha"
                    />
                    <input
                      type="password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      readOnly={!isAccountFieldEditing('password')}
                      className={`placeholder:uppercase ${dataPillInputClass} ${accountInputStateClass(isAccountFieldEditing('password'))}`}
                      placeholder="Confirmar"
                    />
                  </div>
                </div>

                <div className="border-t border-gray-800 px-4 py-4 sm:px-6">
                  <button
                    type="button"
                    onClick={handleDeleteClientAccount}
                    disabled={deletingAccount}
                    className="w-full rounded-full border border-red-500/30 py-3 text-center text-[12px] font-normal uppercase text-red-400 transition-colors hover:border-red-400/60 hover:text-red-300 disabled:opacity-50"
                  >
                    {deletingAccount ? 'Excluindo' : 'Excluir conta'}
                  </button>
                </div>
              </>
            )}

          </div>
        </div>
      </div>

      <AppFooter userType={userType} onLogout={onLogout} />
    </div>
  );
}
