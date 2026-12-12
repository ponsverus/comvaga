import { IMAGE_ACCEPT } from '../utils/media';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useLocation } from 'react-router';
import { CalendarIcon, ProfessionalIcon, TrendingUpIcon, UsersIcon } from '../components/icons';
import AppFooter from '../components/AppFooter';
import SectionLoadStatus from '../components/SectionLoadStatus';
import { ptBR } from '../feedback/messages/ptBR';
import { useSectionLoadFeedback } from '../feedback/useSectionLoadFeedback';
import MobileImagePickerButton from '../components/MobileImagePickerButton';
import { Eye, LogOut, AlertCircle } from 'lucide-react';
import { formatPhoneForDisplay } from '../utils/phone';
import { formatMoneyBR } from '../utils/money';
import { NOW_RPC_SEQUENCE } from '../utils/officialDate';
import { useFeedback } from '../feedback/useFeedback';
import { useBusinessGroup } from '../businessTerms';
import { useSupportHref } from '../supportContext';
import BusinessGroupNotice from '../components/BusinessGroupNotice';
import ServiceModal from './dashboard/components/ServiceModal';
import ProfessionalModal from './dashboard/components/ProfessionalModal';
import DashboardAnnouncementBar from './dashboard/components/DashboardAnnouncementBar';
import { getDashboardAnnouncements } from './dashboard/Announcements';
import { DashboardTopCard, InfoPill, RevenueTrendBadge, TrendBadge } from './dashboard/components/DashboardTopCards';
import OverviewSection from './dashboard/sections/OverviewSection';
import AppointmentsSection from './dashboard/sections/AppointmentsSection';
import HistorySection from './dashboard/sections/HistorySection';
import ClientsSection from './dashboard/sections/ClientsSection';
import ServicesSection from './dashboard/sections/ServicesSection';
import ProfessionalsSection from './dashboard/sections/ProfessionalsSection';
import BusinessInfoSection from './dashboard/sections/BusinessInfoSection';
import PlansSection from './dashboard/sections/PlansSection';
import {
  DEFAULT_PROFESSIONAL_AVAILABILITY,
  EMPTY_SERVICE_FORM,
  WEEKDAYS,
  compareAppointmentDateTimeDesc,
  getBizLabel,
} from './dashboard/utils';
import { getPublicUrl } from './dashboard/api/dashboardApi';
import { useDashboardBootstrap } from './dashboard/hooks/useDashboardBootstrap';
import { useDashboardBillingStatus } from './dashboard/hooks/useDashboardBillingStatus';
import { useDashboardClients } from './dashboard/hooks/useDashboardClients';
import { useDashboardHistory } from './dashboard/hooks/useDashboardHistory';
import { useDashboardMetrics } from './dashboard/hooks/useDashboardMetrics';
import { useDashboardMutations } from './dashboard/hooks/useDashboardMutations';
import { useDashboardRealtime } from './dashboard/hooks/useDashboardRealtime';

function formatCurrency(value) {
  return `R$ ${formatMoneyBR(value)}`;
}

const BILLING_CHECKOUT_MESSAGE_KEYS = {
  success: 'dashboard.billing_checkout_success',
  cancel: 'dashboard.billing_checkout_cancel',
  expired: 'dashboard.billing_checkout_expired',
};

export default function Dashboard({ user, onLogout, userType = 'professional', professionalRole = null }) {
  const navigate = useNavigate();
  const supportHref = useSupportHref();
  const location = useLocation();
  const feedback = useFeedback();
  const logoInputRef = useRef(null);

  const uiAlert = useCallback(async (key, variant = 'info', params = {}) => {
    if (feedback?.showMessage) return feedback.showMessage(key, { variant, ...params });
  }, [feedback]);
  const uiConfirm = useCallback(async (key, variant = 'warning') => { if (feedback?.confirm) return !!(await feedback.confirm(key, { variant })); return false; }, [feedback]);

  const {
    partnerProfessional,
    business,
    setBusiness,
    professionals,
    teamProfessionals,
    services,
    servicePagesByProfessional,
    appointments,
    appointmentsHasMore,
    appointmentsLoadingMore,
    galleryItems,
    setGalleryItems,
    galleryHasMore,
    galleryLoadingMore,
    galleryPageFailure,
    ownerBusinessCount,
    bootstrapState,
    sections,
    error,
    serverNow,
    clockUnavailable,
    today,
    reloadBusiness,
    reloadProfessionals,
    reloadServices,
    loadServicesPage,
    reloadAppointments,
    applyAppointmentStatus,
    loadMoreAppointments,
    loadMoreGallery,
    reloadGallery,
    reloadFull,
  } = useDashboardBootstrap({
    userId: user?.id,
    professionalRole,
    locationBusinessId: location?.state?.businessId || null,
    navigate,
    rpcSequence: NOW_RPC_SEQUENCE,
    uiAlert,
  });
  const isOwner = business?.owner_id === user?.id;
  const tabs = useMemo(() => (
    partnerProfessional
      ? ['overview', 'appointments', 'history', 'clients', 'services', 'professionals']
      : isOwner
        ? ['overview', 'appointments', 'history', 'clients', 'services', 'professionals', 'business-info', 'plans']
        : ['overview', 'appointments', 'history', 'clients', 'services', 'professionals']
  ), [partnerProfessional, isOwner]);
  const requestedTab = location.state?.activeTab || new URLSearchParams(location.search).get('tab');
  const routeTab = tabs.includes(requestedTab) ? requestedTab : null;
  const [tabLocation, setTabLocation] = useState({ locationKey: location.key, routeTab });
  const [activeTab, setActiveTab] = useState(routeTab || 'appointments');
  if (tabLocation.locationKey !== location.key || tabLocation.routeTab !== routeTab) {
    setTabLocation({ locationKey: location.key, routeTab });
    if (routeTab) setActiveTab(routeTab);
  }
  const partnerProfessionalId = partnerProfessional?.id ?? null;
  const dashboardAccessGranted = isOwner || !!partnerProfessional;

  const {
    billingStatus,
    setBillingStatus,
    billingLoading,
    billingStatusLoadError,
    reloadBillingStatus,
  } = useDashboardBillingStatus({ business, isOwner });

  const checkProfessionalAccess = useCallback(async (professionalId) => {
    if (!dashboardAccessGranted) {
      await uiAlert('dashboard.partner_access_restricted', 'warning');
      return false;
    }
    if (!partnerProfessional) return true;
    if (partnerProfessional.id === professionalId) return true;
    await uiAlert('dashboard.partner_access_restricted', 'warning');
    return false;
  }, [dashboardAccessGranted, partnerProfessional, uiAlert]);

  const [selectedRevenueDate, setRevenueByDate] = useState('');
  const [selectedRevenueMonth, setRevenueByMonth] = useState('');
  const revenueByDate = selectedRevenueDate || today;
  const revenueByMonth = selectedRevenueMonth || today.slice(0, 7);
  const handleMetricsLoadError = useCallback(() => {
    uiAlert('dashboard.metrics_load_error', 'warning');
  }, [uiAlert]);
  const {
    todayMetrics,
    metricsTopCards,
    metricsDay,
    periodMetrics,
    nextDayScheduleMetrics,
    metricsFutureBookings,
    nextAppointment,
    metricsTopCardsLoading,
    dailyMetricsLoading,
    periodMetricsLoading,
    nextDayScheduleMetricsLoading,
    metricsFutureBookingsLoading,
    refreshOverview,
  } = useDashboardMetrics({
    businessId: business?.id,
    today,
    revenueByDate,
    revenueByMonth,
    partnerProfessionalId,
    onLoadError: handleMetricsLoadError,
  });

  const [showNewService, setShowNewService]       = useState(false);
  const [editingServiceId, setEditingServiceId]     = useState(null);

  const [formService, setFormService] = useState(EMPTY_SERVICE_FORM);

  const [formInfo, setFormInfo] = useState({
    name: '',
    about: '',
    meta_title: '',
    meta_description: '',
    phone: '',
    zip_code: '',
    street: '',
    number: '',
    complement: '',
    neighborhood: '',
    city: '',
    state: '',
    instagram: '',
    facebook: '',
    theme: 'dark',
    announcement: '',
  });

  const [notifAppointments, setNotifAppointments] = useState(0);

  const [showEditProfessional, setShowEditProfessional]       = useState(false);
  const [editingProfessionalId, setEditingProfessionalId]     = useState(null);
  const [formProfessional, setFormProfessional] = useState({ name: '', occupation: '', years_experience: '', availability: DEFAULT_PROFESSIONAL_AVAILABILITY });

  const [previousBusiness, setPreviousBusiness] = useState(null);
  if (business !== previousBusiness) {
    setPreviousBusiness(business);
    if (business) {
      setFormInfo({
        name: business.name || '',
        about: business.about || '',
        meta_title: business.meta_title || '',
        meta_description: business.meta_description || '',
        phone: formatPhoneForDisplay(business.phone) || '',
        zip_code: business.zip_code || '',
        street: business.street || '',
        number: business.number || '',
        complement: business.complement || '',
        neighborhood: business.neighborhood || '',
        city: business.city || '',
        state: business.state || '',
        instagram: business.instagram || '',
        facebook: business.facebook || '',
        theme: business.theme || 'dark',
        announcement: business.announcement || '',
      });
    }
  }

  const { group: businessGroup, status: businessGroupStatus, retry: retryBusinessGroup } =
    useBusinessGroup(business?.business_type, null, business?.id);

  const sectionTitle     = useMemo(() => getBizLabel(businessGroup, 'tab_title'), [businessGroup]);
  const btnAddLabel      = useMemo(() => getBizLabel(businessGroup, 'button_add'), [businessGroup]);
  const modalNewLabel    = useMemo(() => getBizLabel(businessGroup, 'modal_new'), [businessGroup]);
  const modalEditLabel   = useMemo(() => getBizLabel(businessGroup, 'modal_edit'), [businessGroup]);
  const counterSingular  = useMemo(() => getBizLabel(businessGroup, 'counter_singular'), [businessGroup]);
  const counterPlural    = useMemo(() => getBizLabel(businessGroup, 'counter_plural'), [businessGroup]);
  const emptyListMsg     = useMemo(() => getBizLabel(businessGroup, 'empty_list'), [businessGroup]);
  const serviceLoadMoreErrorKey = useMemo(() => `dashboard.business.${businessGroup}.load_more_error`, [businessGroup]);
  const handleServicesPageError = useCallback(() => {
    uiAlert(serviceLoadMoreErrorKey, 'warning');
  }, [serviceLoadMoreErrorKey, uiAlert]);

  const ownerIsRegisteredAsProfessional = useMemo(() =>
    professionals.some(p => p.user_id === user?.id),
  [professionals, user?.id]);

  const sectionMessages = ptBR.dashboard.section_load_errors;
  const serviceMessages = sectionMessages.services[businessGroup];
  const sectionKey = activeTab === 'business-info' ? 'gallery' : activeTab;
  const teamReady = sections.professionals?.status === 'ready';
  useSectionLoadFeedback(
    bootstrapState === 'ready' ? sections[sectionKey] : undefined,
    sectionKey === 'services' ? serviceMessages : sectionMessages[sectionKey]
  );

  useSectionLoadFeedback(
    bootstrapState === 'ready' && sectionKey === 'gallery' ? galleryPageFailure : undefined,
    ptBR.alerts.gallery_page_failed,
  );

  const refreshReadyAppointments = useCallback((options) => (
    sections.appointments?.status === 'ready' ? reloadAppointments(options) : true
  ), [reloadAppointments, sections.appointments?.status]);

  useDashboardRealtime({
    activeTab,
    today,
    businessId: business?.id,
    partnerProfessionalId,
    hasProfessionals: professionals.length > 0,
    refreshAppointments: refreshReadyAppointments,
    refreshOverview,
    setNotifAppointments,
  });
  const {
    appointmentsHistory,
    historyHasMore,
    historyLoadingMore,
    historyError,
    historyData,
    setHistoryData,
    loadMoreHistory,
  } = useDashboardHistory({
    businessId: business?.id,
    today,
    partnerProfessionalId,
    isVisible: activeTab === 'history',
  });
  const {
    clients,
    clientsLoading,
    clientsError,
    clientsHasMore,
    clientsLoadingMore,
    loadMoreClients,
  } = useDashboardClients({
    businessId: business?.id,
  });

  const {
    logoUploading,
    infoSaving,
    themeSaving,
    galleryUploading,
    submittingService,
    submittingProfessional,
    submittingAdminProf,
    deletingBusiness,
    registerOwnerAsProfessional,
    uploadLogoBusiness,
    saveBusinessInfo,
    saveTheme,
    deleteBusiness,
    uploadGallery,
    deleteGalleryImage,
    createService,
    updateService,
    deleteService,
    toggleStatusService,
    toggleStatusProfessional,
    deleteProfessional,
    updateProfessional,
    approvePartner,
    confirmAppointment,
    cancelAppointment,
  } = useDashboardMutations({
    userId: user?.id,
    business,
    businessGroup,
    partnerProfessional,
    reloadBusiness,
    reloadProfessionals,
    reloadServices,
    reloadAppointments,
    applyAppointmentStatus,
    reloadGallery,
    refreshOverview,
    refreshAfterAction: feedback.refreshAfterAction,
    navigate,
    checkProfessionalAccess,
    uiAlert,
    uiConfirm,
    setBusiness,
    setGalleryItems,
    formInfo,
    setFormInfo,
    formService,
    setFormService,
    services,
    editingServiceId,
    setEditingServiceId,
    setShowNewService,
    formProfessional,
    editingProfessionalId,
    setEditingProfessionalId,
    setShowEditProfessional,
  });

  const appointmentsByProfessional = useMemo(() => {
    const fonte = partnerProfessionalId
      ? appointments.filter(a => a.professional_id === partnerProfessionalId)
      : appointments;
    const map = new Map();
    for (const a of fonte) { const pid = a.professional_id || a.professionals?.id || 'sem-prof'; const name = a.professionals?.name || 'Profissional'; if (!map.has(pid)) map.set(pid, { pid, name, items: [] }); map.get(pid).items.push(a); }
    const groups = Array.from(map.values()).map(gr => ({ ...gr, items: gr.items.slice().sort(compareAppointmentDateTimeDesc) }));
    const sort_order = new Map((professionals || []).map((p, idx) => [p.id, idx]));
    groups.sort((a, b) => (sort_order.get(a.pid) ?? 9999) - (sort_order.get(b.pid) ?? 9999));
    return groups;
  }, [appointments, professionals, partnerProfessionalId]);

  const servicesByProfessional = useMemo(() => {
    const map = new Map(); for (const p of professionals) map.set(p.id, []); for (const s of services) { if (!map.has(s.professional_id)) map.set(s.professional_id, []); map.get(s.professional_id).push(s); } return map;
  }, [professionals, services]);

  const servicesCountByProfessional = useMemo(() => {
    const map = new Map();
    for (const p of professionals) {
      const total = servicePagesByProfessional?.[p.id]?.totalCount;
      map.set(p.id, Number.isFinite(Number(total)) ? Number(total) : (servicesByProfessional.get(p.id) || []).length);
    }
    return map;
  }, [servicePagesByProfessional, servicesByProfessional, professionals]);

  const todayProfessionalRevenue   = useMemo(() => { const arr = todayMetrics?.today?.by_professional || []; if (!Array.isArray(arr)) return []; return arr.map(x => { if (!x) return null; const name = String(x.name ?? '').trim(); const amount = Number(x.revenue ?? x.amount ?? 0); if (!name) return null; return [name, Number.isFinite(amount) ? amount : 0]; }).filter(Boolean).sort((a, b) => Number(b[1]) - Number(a[1])); }, [todayMetrics]);
  const filteredProfessionalRevenue = useMemo(() => { const arr = metricsDay?.selected_day?.by_professional || []; if (!Array.isArray(arr)) return []; return arr.map(x => { if (!x) return null; const name = String(x.name ?? '').trim(); const amount = Number(x.revenue ?? x.amount ?? 0); if (!name) return null; return [name, Number.isFinite(amount) ? amount : 0]; }).filter(Boolean).sort((a, b) => Number(b[1]) - Number(a[1])); }, [metricsDay]);
  const periodProfessionalRevenue = useMemo(() => { const arr = periodMetrics?.period?.by_professional || []; if (!Array.isArray(arr)) return []; return arr.map(x => { if (!x) return null; const name = String(x.name ?? '').trim(); const amount = Number(x.revenue ?? x.amount ?? 0); const percentageChange = x.delta_percent === null || x.delta_percent === undefined ? null : Number(x.delta_percent); if (!name) return null; return [name, Number.isFinite(amount) ? amount : 0, Number(x.completed || 0), Number.isFinite(percentageChange) ? percentageChange : null]; }).filter(Boolean).sort((a, b) => Number(b[1]) - Number(a[1])); }, [periodMetrics]);
  const topRevenue = metricsTopCards?.revenue_today || {};
  const topAppointments = metricsTopCards?.appointments_today || {};
  const topProfessionals = metricsTopCards?.professionals || {};
  const topServices = metricsTopCards?.services || {};
  const topCardsReady = !!metricsTopCards;


  const TAB_LABELS = { 'overview': 'Geral', 'appointments': 'Agendamentos', 'history': 'Histórico', 'clients': 'Clientes', 'services': sectionTitle, 'professionals': 'Profissionais', 'account': 'Dados', 'business-info': 'Info do negócio', 'plans': 'Planos' };
  useEffect(() => {
    const searchParams = new URLSearchParams(location?.search || '');
    const billingResult = String(searchParams.get('billing') || '').toLowerCase();
    const messageKey = BILLING_CHECKOUT_MESSAGE_KEYS[billingResult];
    if (!messageKey) return;

    feedback?.showMessage?.(messageKey);
    searchParams.delete('billing');
    const nextSearch = searchParams.toString();
    navigate(
      {
        pathname: location.pathname,
        search: nextSearch ? `?${nextSearch}` : '',
      },
      {
        replace: true,
        state: location.state,
      }
    );
  }, [feedback, location.pathname, location?.search, location.state, navigate]);

  const businessId = business?.id;
  const businessSlug = business?.slug;
  const bookForClient = useCallback((client) => {
    if (!businessSlug || !client?.client_id) return;
    navigate(`/v/${businessSlug}`, {
      state: {
        assistedBooking: {
          clientId: client.client_id,
          clientName: client.client_name || '',
          businessId,
          returnTo: '/dashboard',
        },
      },
    });
  }, [navigate, businessId, businessSlug]);
  const handleDashboardLogout = useCallback(() => {
    onLogout(partnerProfessional || professionalRole === 'partner' ? '/login/parceiro' : '/login');
  }, [onLogout, partnerProfessional, professionalRole]);
  const dashboardError = typeof error === 'string'
    ? { title: 'Erro ao carregar', body: error, primaryLabel: 'Tentar novamente', primaryAction: 'retry' }
    : error;
  const handleDashboardErrorPrimaryAction = useCallback(() => {
    if (dashboardError?.primaryAction === 'partner-business-center') {
      navigate('/selecionar-negocio-parceiro', { replace: true });
      return;
    }
    reloadFull();
  }, [dashboardError?.primaryAction, navigate, reloadFull]);

  if (bootstrapState === 'loading') return (
    <div className="min-h-screen bg-black flex items-center justify-center">
      <div className="text-center">
        <div className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
        <div className="uppercase text-primary text-xl">Carregando...</div>
      </div>
    </div>
  );

  if (bootstrapState === 'error' && error) return (
    <div className="min-h-screen bg-black flex items-center justify-center p-4">
      <div className="max-w-md w-full bg-dark-100 border border-red-500/50 rounded-custom p-8 text-center">
        <AlertCircle className="w-16 h-16 text-red-500 mx-auto mb-4" />
        <h1 className="text-2xl font-normal text-white mb-2">{dashboardError?.title || 'Erro ao carregar'}</h1>
        <p className="text-gray-400 mb-6">{dashboardError?.body || 'Erro inesperado.'}</p>
        <button onClick={handleDashboardErrorPrimaryAction} className="w-full px-6 py-3 bg-primary/20 border border-primary/50 text-primary rounded-button mb-3 font-normal uppercase">{dashboardError?.primaryLabel || 'Tentar novamente'}</button>
        <button onClick={handleDashboardLogout} className="w-full px-6 py-3 bg-red-600 hover:bg-red-700 text-white rounded-button font-normal uppercase">Sair</button>
      </div>
    </div>
  );

  if (bootstrapState !== 'ready' || !business) return (
    <div className="min-h-screen bg-black flex items-center justify-center">
      <div className="text-center">
        <div className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4"></div>
        <div className="uppercase text-primary text-xl">Carregando...</div>
      </div>
    </div>
  );

  const announcements = getDashboardAnnouncements({
    isOwner,
    billingStatusLoadError,
    billingLoading,
    billingStatus,
    activeTab,
    reloadBillingStatus,
    setActiveTab,
    clockUnavailable,
    reloadFull,
  });

  return (
    <div className="min-h-screen bg-black text-white">

      <div className="sticky top-0 z-50">
        <DashboardAnnouncementBar announcements={announcements} />

        <header className="bg-dark-100 border-b border-gray-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="flex justify-between items-center h-20">
              <div className="flex items-center gap-3">
                <div className="relative shrink-0">
                  <div className="w-12 h-12 rounded-full overflow-hidden border border-gray-800 bg-dark-200 flex items-center justify-center shrink-0">
                    {business.logo_path
                      ? <img src={getPublicUrl('logos', business.logo_path)} alt="Logo" className="w-full h-full object-cover" />
                      : <div className="w-12 h-12 bg-gradient-to-br from-primary to-yellow-600 rounded-full flex items-center justify-center"><ProfessionalIcon className="w-7 h-7 text-black" /></div>}
                  </div>
                  {isOwner && (
                    <MobileImagePickerButton
                      label="Alterar logo"
                      uploading={logoUploading}
                      onClick={() => logoInputRef.current?.click()}
                      lightBackground
                    />
                  )}
                </div>
                <div>
                  <h1 className="text-xl font-normal">{business.name}</h1>
                  {isOwner
                    ? ownerBusinessCount > 1
                      ? <button type="button" onClick={() => navigate('/selecionar-negocio')} className="uppercase text-xs text-primary hover:text-primary transition-colors -mt-0.5 block">Selecionar negócio</button>
                      : <span className="uppercase text-xs text-gray-500 -mt-0.5 block">Dashboard</span>
                    : <button type="button" onClick={() => navigate('/selecionar-negocio-parceiro')} className="text-xs text-primary hover:text-yellow-500 -mt-0.5 block uppercase transition-colors">Selecionar negócio</button>}
                </div>
              </div>
              <div className="flex items-center gap-2 sm:gap-3">
                <Link to={`/v/${business.slug}`} target="_blank" className="hidden sm:flex items-center gap-2 px-4 py-2 md:py-0 md:h-9 bg-dark-200 border border-gray-800 hover:border-primary rounded-button text-sm font-normal uppercase">
                  <Eye className="w-4 h-4" />Ver vitrine
                </Link>
                {isOwner && (
                  <label className="hidden sm:inline-block">
                    <input ref={logoInputRef} type="file" accept={IMAGE_ACCEPT} className="hidden" onChange={(e) => uploadLogoBusiness(e.target.files?.[0])} disabled={logoUploading} />
                    <span className={`inline-flex items-center justify-center text-center rounded-button font-normal border transition-all uppercase focus:outline-none ${logoUploading ? 'bg-gray-900 border-gray-800 text-gray-600 cursor-not-allowed' : 'bg-primary/10 hover:bg-primary/20 border-primary/30 text-primary cursor-pointer'} px-4 py-2 text-sm md:h-9 md:py-0`}>
                      {logoUploading ? 'Enviando...' : 'Alterar logo'}
                    </span>
                  </label>
                )}
                <button onClick={handleDashboardLogout} className="flex items-center gap-2 px-4 py-1.5 sm:py-2 bg-red-600 hover:bg-red-700 rounded-button text-sm font-normal uppercase">
                  <LogOut className="w-4 h-4" /><span className="uppercase hidden sm:inline">Sair</span>
                </button>
              </div>
            </div>
          </div>
        </header>
      </div>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8 items-start">
          <DashboardTopCard
            highlight
            icon={<span className="font-condensed text-green-400 font-normal text-3xl leading-none">$</span>}
            label="Faturamento"
            value={metricsTopCardsLoading ? '...' : topCardsReady ? formatCurrency(topRevenue.amount) : '--'}
          >
            {topCardsReady ? (
              <RevenueTrendBadge data={topRevenue} />
            ) : null}
          </DashboardTopCard>

          <DashboardTopCard
            icon={<CalendarIcon className="w-8 h-8 text-blue-400" />}
            label="Agendamentos"
            value={metricsTopCardsLoading ? '...' : topCardsReady ? Number(topAppointments.total || 0) : '--'}
          >
            {topCardsReady ? (
              <TrendBadge data={topAppointments} />
            ) : null}
          </DashboardTopCard>

          <DashboardTopCard
            icon={<UsersIcon className="w-8 h-8 text-purple-400" />}
            label="Profissionais"
            value={metricsTopCardsLoading ? '...' : topCardsReady ? Number(topProfessionals.total || 0) : '--'}
          >
            {topCardsReady ? (
              <InfoPill label="Ativos" value={Number(topProfessionals.active || 0)} />
            ) : null}
          </DashboardTopCard>

          <DashboardTopCard
            icon={<TrendingUpIcon className="w-8 h-8 text-primary" />}
            label={sectionTitle || 'Atendimentos'}
            value={metricsTopCardsLoading ? '...' : topCardsReady ? Number(topServices.total || 0) : '--'}
          >
            {topCardsReady ? (
              <InfoPill label="Média" value={formatCurrency(topServices.average_price)} />
            ) : null}
          </DashboardTopCard>
        </div>

        <div className="relative left-1/2 right-1/2 -mx-[50vw] w-screen bg-yellow-400 border-y border-yellow-300/50 mb-8 overflow-hidden h-10 flex items-center">
          <div className="announcement-bar-wrapper flex">
            {[1, 2].map((i) => (
              <div key={i} className="announcement-bar-track flex items-center shrink-0 whitespace-nowrap" aria-hidden={i === 2}>
                {[...Array(12)].map((_, index) => (
                  <div key={index} className="flex items-center">
                    <span className="text-black font-bold text-sm uppercase mx-4">Clique para ir</span>
                    <span className="text-black mx-4">●</span>
                    <Link to={`/v/${business.slug}`} target="_blank" className="text-black font-normal text-sm uppercase hover:underline underline-offset-4 transition-all mx-4">Ver vitrine</Link>
                    <span className="text-black mx-4">●</span>
                    <a href={supportHref} target="_blank" rel="noreferrer" className="text-black font-normal text-sm uppercase hover:underline underline-offset-4 transition-all mx-4">Suporte</a>
                    <span className="text-black mx-4">●</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>

        <div className="bg-dark-100 border border-gray-800 rounded-custom overflow-visible">
          <div className="flex overflow-x-auto border-b border-gray-800">
            {tabs.map(tab => {
              const notif = tab === 'appointments' ? notifAppointments : 0;
              return (
                <button key={tab}
                  onClick={() => { setActiveTab(tab); if (tab === 'appointments') setNotifAppointments(0); }}
                  className={`relative flex-shrink-0 px-6 py-4 text-sm transition-all uppercase font-normal ${activeTab === tab ? 'bg-primary/20 text-primary border-b-2 border-primary' : 'text-gray-400 hover:text-white'}`}>
                  {TAB_LABELS[tab] || 'Atendimentos'}
                  {notif > 0 && (<span className="absolute top-2 right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-black text-[10px] font-bold flex items-center justify-center leading-none">{notif > 99 ? '99+' : notif}</span>)}
                </button>
              );
            })}
          </div>

          <div className="p-6">

            {!businessGroup && ['overview', 'history', 'clients', 'services', 'professionals'].includes(activeTab) && (
              <BusinessGroupNotice status={businessGroupStatus} onRetry={retryBusinessGroup} />
            )}

            {businessGroup && activeTab === 'overview' && (
              <OverviewSection
                todayMetrics={todayMetrics}
                nextAppointment={nextAppointment}
                isOwner={isOwner}
                todayProfessionalRevenue={todayProfessionalRevenue}
                revenueByDate={revenueByDate}
                setRevenueByDate={setRevenueByDate}
                today={today}
                dailyMetricsLoading={dailyMetricsLoading}
                metricsDay={metricsDay}
                filteredProfessionalRevenue={filteredProfessionalRevenue}
                revenueByMonth={revenueByMonth}
                setRevenueByMonth={setRevenueByMonth}
                periodMetrics={periodMetrics}
                periodMetricsLoading={periodMetricsLoading}
                periodProfessionalRevenue={periodProfessionalRevenue}
                nextDayScheduleMetrics={nextDayScheduleMetrics}
                nextDayScheduleMetricsLoading={nextDayScheduleMetricsLoading}
                metricsFutureBookings={metricsFutureBookings}
                metricsFutureBookingsLoading={metricsFutureBookingsLoading}
                counterSingular={counterSingular}
              />
            )}

            {activeTab === 'appointments' && (
              sections.appointments?.status === 'ready' ? (
                <AppointmentsSection
                  appointmentsByProfessional={appointmentsByProfessional}
                  today={today}
                  serverNow={serverNow}
                  canSendReminder={isOwner && !clockUnavailable}
                  businessName={business?.name || ''}
                  confirmAppointment={confirmAppointment}
                  cancelAppointment={cancelAppointment}
                  hasMore={appointmentsHasMore}
                  loadingMore={appointmentsLoadingMore}
                  onLoadMore={loadMoreAppointments}
                />
              ) : <SectionLoadStatus section={sections.appointments} messages={sectionMessages.appointments} />
            )}

            {businessGroup && activeTab === 'history' && (
              <HistorySection
                businessName={business?.name || ''}
                businessGroup={businessGroup}
                historyData={historyData}
                setHistoryData={setHistoryData}
                today={today}
                appointmentsHistory={appointmentsHistory}
                historyHasMore={historyHasMore}
                loadMoreHistory={loadMoreHistory}
                historyLoadingMore={historyLoadingMore}
                historyError={historyError}
              />
            )}

            {businessGroup && activeTab === 'clients' && (
              <ClientsSection
                clients={clients}
                clientsLoading={clientsLoading}
                clientsError={clientsError}
                clientsHasMore={clientsHasMore}
                clientsLoadingMore={clientsLoadingMore}
                loadMoreClients={loadMoreClients}
                onBookForClient={bookForClient}
                itemLabel={counterSingular}
              />
            )}

            {businessGroup && activeTab === 'services' && (
              sections.services?.status === 'ready' ? (
                <ServicesSection
                  businessGroup={businessGroup}
                  sectionTitle={sectionTitle}
                  partnerProfessional={partnerProfessional}
                  setShowNewService={setShowNewService}
                  setEditingServiceId={setEditingServiceId}
                  setFormService={setFormService}
                  btnAddLabel={btnAddLabel}
                  professionals={professionals}
                  servicesByProfessional={servicesByProfessional}
                  servicePagesByProfessional={servicePagesByProfessional}
                  loadServicesPage={loadServicesPage}
                  onLoadPageError={handleServicesPageError}
                  counterSingular={counterSingular}
                  counterPlural={counterPlural}
                  emptyListMsg={emptyListMsg}
                  checkProfessionalAccess={checkProfessionalAccess}
                  deleteService={deleteService}
                  toggleStatusService={toggleStatusService}
                />
              ) : <SectionLoadStatus section={sections.services} messages={serviceMessages} />
            )}

            {businessGroup && activeTab === 'professionals' && (
              <>
                {!isOwner && !teamReady && (
                  <SectionLoadStatus section={sections.professionals} messages={sectionMessages.professionals} />
                )}
                <ProfessionalsSection
                  isOwner={isOwner}
                  ownerIsRegisteredAsProfessional={ownerIsRegisteredAsProfessional}
                  registerOwnerAsProfessional={registerOwnerAsProfessional}
                  submittingAdminProf={submittingAdminProf}
                  professionals={!isOwner && teamReady ? teamProfessionals : professionals}
                  todayDow={clockUnavailable || !serverNow?.date ? null : serverNow.dow}
                  partnerProfessional={partnerProfessional}
                  services={services}
                  servicesCountByProfessional={servicesCountByProfessional}
                  showServiceCounts={teamReady || sections.services?.status === 'ready'}
                  counterPlural={counterPlural}
                  approvePartner={approvePartner}
                  deleteProfessional={deleteProfessional}
                  toggleStatusProfessional={toggleStatusProfessional}
                  setEditingProfessionalId={setEditingProfessionalId}
                  setFormProfessional={setFormProfessional}
                  setShowEditProfessional={setShowEditProfessional}
                />
              </>
            )}

            {activeTab === 'business-info' && isOwner && (
              <BusinessInfoSection
                saveBusinessInfo={saveBusinessInfo}
                infoSaving={infoSaving}
                formInfo={formInfo}
                setFormInfo={setFormInfo}
                saveTheme={saveTheme}
                themeSaving={themeSaving}
                galleryUploading={galleryUploading}
                uploadGallery={uploadGallery}
                galleryItems={galleryItems}
                gallerySection={sections.gallery}
                galleryMessages={sectionMessages.gallery}
                galleryHasMore={galleryHasMore && !galleryPageFailure}
                galleryLoadingMore={galleryLoadingMore}
                loadMoreGallery={loadMoreGallery}
                getPublicUrl={getPublicUrl}
                deleteGalleryImage={deleteGalleryImage}
                  deletingBusiness={deletingBusiness}
                  deleteBusiness={deleteBusiness}
                  navigate={navigate}
                />
            )}

            {activeTab === 'plans' && isOwner && (
              <PlansSection
                businessId={business.id}
                professionals={professionals}
                billingStatus={billingStatus}
                billingLoading={billingLoading}
                onBillingStatusChange={setBillingStatus}
                reloadBillingStatus={reloadBillingStatus}
              />
            )}

          </div>
        </div>
      </div>

      <ServiceModal
        show={showNewService && !!businessGroup}
        editingServiceId={editingServiceId}
        modalNewLabel={modalNewLabel}
        modalEditLabel={modalEditLabel}
        formService={formService}
        setFormService={setFormService}
        partnerProfessional={partnerProfessional}
        professionals={professionals}
        submittingService={submittingService}
        onClose={() => {
          setShowNewService(false);
          setEditingServiceId(null);
          setFormService(EMPTY_SERVICE_FORM);
        }}
        onSubmit={editingServiceId ? updateService : createService}
      />

      <ProfessionalModal
        show={showEditProfessional}
        formProfessional={formProfessional}
        setFormProfessional={setFormProfessional}
        weekdays={WEEKDAYS}
        submittingProfessional={submittingProfessional}
        onClose={() => {
          setShowEditProfessional(false);
          setEditingProfessionalId(null);
        }}
        onSubmit={updateProfessional}
      />

      <AppFooter userType={userType} professionalRole={professionalRole} onLogout={handleDashboardLogout} />

    </div>
  );
}
