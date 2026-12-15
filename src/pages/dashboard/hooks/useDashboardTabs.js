import { useMemo, useState } from 'react';

export function useDashboardTabs({ location, isOwner, isPartner }) {
  const tabs = useMemo(() => (
    isPartner
      ? ['overview', 'appointments', 'history', 'clients', 'services', 'professionals']
      : isOwner
        ? ['overview', 'appointments', 'history', 'clients', 'services', 'professionals', 'business-info', 'plans']
        : ['overview', 'appointments', 'history', 'clients', 'services', 'professionals']
  ), [isPartner, isOwner]);
  const requestedTab = location.state?.activeTab || new URLSearchParams(location.search).get('tab');
  const routeTab = tabs.includes(requestedTab) ? requestedTab : null;
  const [tabLocation, setTabLocation] = useState({ locationKey: location.key, routeTab });
  const [activeTab, setActiveTab] = useState(routeTab || 'appointments');
  if (tabLocation.locationKey !== location.key || tabLocation.routeTab !== routeTab) {
    setTabLocation({ locationKey: location.key, routeTab });
    if (routeTab) setActiveTab(routeTab);
  }
  const [notifAppointments, setNotifAppointments] = useState(0);

  const selectTab = (tab) => {
    setActiveTab(tab);
    if (tab === 'appointments') setNotifAppointments(0);
  };

  return { tabs, activeTab, setActiveTab, selectTab, notifAppointments, setNotifAppointments };
}
