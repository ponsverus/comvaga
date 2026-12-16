import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { setBusinessPlan } from '../../../entities/business/businessesApi';
import { completeOwnerBusinessOnboarding } from '../../../features/businessOnboarding/createBusinessApi';
import { ptBR } from '../../../feedback/messages/ptBR';
import { fetchUserAccessProfile } from '../../../shared/lib/auth/profileAccess';
import { FIELD_LIMITS, exceedsFieldLimit, getBusinessFormatError } from '../../../shared/lib/fieldLimits';
import { getBusinessConstraintAlert, getBusinessTextLimitError } from '../../../feedback/businessFieldFeedback';
import { normalizeBrazilPhone } from '../../../shared/lib/phone';
import { DEFAULT_PLAN_CODE, clearSelectedPlanIntent, getSelectedPlanIntent, normalizePlanCode } from '../../../shared/lib/planSelection';

const onlyTrim = (value) => String(value || '').trim();

export function useProfessionalResumeSubmission({
  user, onLogin, showMessage, showSectionFailure, profileName, selectedBusinessId, formData, isWaitingRoom,
}) {
  const navigate = useNavigate();
  const accessScopeRef = useRef(null);
  const [savedBusiness, setSavedBusiness] = useState(null);
  const awaitingAccess = savedBusiness?.userId === user?.id && Boolean(savedBusiness);

  const [loading, setLoading] = useState(false);

  useEffect(() => {
    accessScopeRef.current = { reading: false };
    return () => { accessScopeRef.current = null; };
  }, [user?.id]);

  const validateCompleteAddress = () => {
    if (!onlyTrim(formData.street)) return 'signupProfessional.address_street_required';
    if (!onlyTrim(formData.number)) return 'signupProfessional.address_number_required';
    if (!onlyTrim(formData.neighborhood)) return 'signupProfessional.address_neighborhood_required';
    if (!onlyTrim(formData.city)) return 'signupProfessional.address_city_required';
    if (!onlyTrim(formData.state)) return 'signupProfessional.address_state_required';
    if (!onlyTrim(formData.zip_code)) return 'signupProfessional.address_zip_required';
    return null;
  };

  const loadSavedAccess = async (businessId, isCurrent) => {
    let profile;
    try {
      profile = await fetchUserAccessProfile();
    } catch (error) {
      if (isCurrent()) console.warn('Access profile refresh failed:', error);
      return false;
    }
    if (!isCurrent()) return null;
    if (!profile) return false;
    onLogin(user, profile.type, profile.onboardingStatus, profile.accessState, profile.professionalRole);
    navigate('/dashboard', { state: { businessId } });
    return true;
  };

  const continueToDashboard = async (businessId, scope) => {
    const isCurrent = () => accessScopeRef.current === scope;
    if (!isCurrent()) return;
    if (await loadSavedAccess(businessId, isCurrent) !== false || !isCurrent()) return;

    setSavedBusiness({ userId: user.id, id: businessId });
    showSectionFailure(ptBR.signupProfessional.access_refresh_failed, {
      retry: {
        isCurrent,
        failure: () => ptBR.alerts.section_refresh_failed,
        run: async () => {
          if (!isCurrent() || scope.reading) return null;
          scope.reading = true;
          setLoading(true);
          try {
            return await loadSavedAccess(businessId, isCurrent);
          } finally {
            scope.reading = false;
            if (isCurrent()) setLoading(false);
          }
        },
      },
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const scope = accessScopeRef.current;
    if (loading || !scope || scope.reading) return;
    scope.reading = true;
    setLoading(true);

    try {
      if (awaitingAccess) {
        await continueToDashboard(savedBusiness.id, scope);
        return;
      }
      const name = onlyTrim(profileName || user?.user_metadata?.name);
      const businessId = String(selectedBusinessId || '').trim();
      const businessName = onlyTrim(formData.businessName);
      const slug = onlyTrim(formData.urlBusiness);
      const businessType = onlyTrim(formData.businessType);
      const rawPhone = onlyTrim(formData.phone);
      const phone = normalizeBrazilPhone(rawPhone);

      if (!name) { showMessage('signupProfessional.name_required'); return; }
      if (exceedsFieldLimit(name, FIELD_LIMITS.users_name)) {
        showMessage('alerts.text_too_long', { field: ptBR.fieldLabels.name, limit: FIELD_LIMITS.users_name });
        return;
      }
      if (!rawPhone) { showMessage('signupProfessional.phone_required'); return; }
      if (phone === null) { showMessage('signupProfessional.phone_invalid'); return; }
      if (!businessName) { showMessage('signupProfessional.business_name_required'); return; }
      if (!businessType) { showMessage('signupProfessional.business_type_required'); return; }

      const localKey = validateCompleteAddress();
      if (localKey) { showMessage(localKey); return; }
      const formatError = getBusinessFormatError({ ...formData, slug });
      if (formatError) { showMessage(formatError); return; }
      const limitError = getBusinessTextLimitError({ ...formData, name: businessName, business_type: businessType });
      if (limitError) {
        showMessage('alerts.text_too_long', limitError);
        return;
      }

      const { data, error } = await completeOwnerBusinessOnboarding({
        businessId: isWaitingRoom ? null : businessId,
        name,
        businessName,
        slug,
        phone,
        businessType,
        formatted_address: formData,
      });

      if (accessScopeRef.current !== scope) return;
      if (error) {
        const constraintAlert = getBusinessConstraintAlert(error);
        if (constraintAlert) {
          showMessage(constraintAlert.key, constraintAlert.params);
          return;
        }
        const code = String(error.message || '').split(':')[0].trim();

        if (code === 'slug_unavailable') {
          showMessage('signupProfessional.business_slug_taken');
          return;
        }
        if (code === 'partner_cannot_create_business') {
          showMessage('signupProfessional.partner_cannot_create_business');
          return;
        }
        if (code === 'owner_account_required' || code === 'active_client_profile_exists') {
          showMessage('signupProfessional.owner_account_ineligible');
          return;
        }
        if (code === 'user_not_found' || code === 'business_not_found') {
          showMessage('signupProfessional.profile_not_created');
          return;
        }
        if (code === 'invalid_slug') {
          showMessage('signupProfessional.business_slug_invalid');
          return;
        }
        console.error('complete_owner_business_onboarding error:', error);
        showMessage('signupProfessional.business_create_error');
        return;
      }

      if (!data?.business_id) {
        console.error('complete_owner_business_onboarding incomplete payload:', data);
        showMessage('signupProfessional.business_create_error');
        return;
      }

      const selectedPlanCode = normalizePlanCode(user?.user_metadata?.selected_plan)
        || getSelectedPlanIntent()
        || DEFAULT_PLAN_CODE;
      try {
        await setBusinessPlan(data.business_id, selectedPlanCode, 'resume-set-plan');
        if (accessScopeRef.current === scope) clearSelectedPlanIntent();
      } catch (planError) {
        console.warn('set_business_plan error:', planError);
        if (accessScopeRef.current === scope) showMessage('signupProfessional.plan_selection_failed');
      }

      await continueToDashboard(data.business_id, scope);
    } catch (err) {
      if (accessScopeRef.current !== scope) return;
      console.error('SignupProfessionalResume error:', err);
      showMessage('signupProfessional.resume_error');
    } finally {
      scope.reading = false;
      if (accessScopeRef.current === scope) setLoading(false);
    }
  };

  return { awaitingAccess, loading, handleSubmit };
}
