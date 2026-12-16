import { useState } from 'react';
import { DEFAULT_PROFESSIONAL_AVAILABILITY } from '../../../entities/professional/availability';
import { formatPhoneForDisplay } from '../../../shared/lib/phone';
import { EMPTY_SERVICE_FORM } from '../rules/formValues';

function businessInfoDraft(business) {
  return {
    name: business?.name || '',
    about: business?.about || '',
    meta_title: business?.meta_title || '',
    meta_description: business?.meta_description || '',
    phone: formatPhoneForDisplay(business?.phone) || '',
    zip_code: business?.zip_code || '',
    street: business?.street || '',
    number: business?.number || '',
    complement: business?.complement || '',
    neighborhood: business?.neighborhood || '',
    city: business?.city || '',
    state: business?.state || '',
    instagram: business?.instagram || '',
    facebook: business?.facebook || '',
    theme: business?.theme || 'dark',
    announcement: business?.announcement || '',
  };
}

export function useDashboardForms(business) {
  const [showNewService, setShowNewService] = useState(false);
  const [editingServiceId, setEditingServiceId] = useState(null);

  const [formService, setFormService] = useState(EMPTY_SERVICE_FORM);

  const [showEditProfessional, setShowEditProfessional] = useState(false);
  const [editingProfessionalId, setEditingProfessionalId] = useState(null);
  const [formProfessional, setFormProfessional] = useState({ name: '', occupation: '', years_experience: '', availability: DEFAULT_PROFESSIONAL_AVAILABILITY });

  const [formInfo, setFormInfo] = useState(() => businessInfoDraft(null));
  const [previousBusiness, setPreviousBusiness] = useState(null);
  if (business !== previousBusiness) {
    setPreviousBusiness(business);
    if (business) setFormInfo(businessInfoDraft(business));
  }

  return {
    showNewService,
    setShowNewService,
    editingServiceId,
    setEditingServiceId,
    formService,
    setFormService,
    formInfo,
    setFormInfo,
    showEditProfessional,
    setShowEditProfessional,
    editingProfessionalId,
    setEditingProfessionalId,
    formProfessional,
    setFormProfessional,
  };
}
