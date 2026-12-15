import { useNavigate } from 'react-router';
import { ProfessionalIcon, UserIcon } from '../../shared/ui/icons';
import { LogOut, Plus } from 'lucide-react';
import { getPublicUrl } from '../../shared/api/storageUrls';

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

export default function SelectBusiness({ onLogout, professionalRole = null, businesses }) {
  const navigate = useNavigate();

  const handleSelect = (businessId) => {
    navigate('/dashboard', { state: { businessId }, replace: true });
  };

  return (
    <div className="min-h-screen bg-black text-white px-4 py-10 relative overflow-hidden">
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-1/4 -left-20 w-96 h-96 bg-primary/5 rounded-full blur-[120px] animate-pulse" />
        <div className="absolute bottom-1/4 -right-20 w-96 h-96 bg-primary/5 rounded-full blur-[120px] animate-pulse animation-delay-1s" />
      </div>

      <div className="relative z-10 mx-auto w-full max-w-4xl">
        <div className="mb-8 flex items-center justify-between gap-4">
          <img src="/comvaga-logo.png" alt="COMVAGA" className="h-14 w-auto object-contain" />
          <button
            type="button"
            onClick={() => onLogout?.()}
            className="inline-flex items-center justify-center gap-2 rounded-button bg-red-600 px-4 py-1.5 text-sm font-normal uppercase transition-colors hover:bg-red-700 sm:py-2"
          >
            <LogOut className="h-4 w-4" />
            <span className="hidden sm:inline">Sair</span>
          </button>
        </div>

        <div className="mx-auto w-full max-w-md">
          <div className="text-center mb-10">
          <h1 className="uppercase text-3xl font-normal mb-2 tracking-wide">Qual negócio?</h1>
          <p className="uppercase text-gray-500 text-sm font-normal">Selecione o negócio que deseja gerenciar</p>
          </div>

          <div className="space-y-3 mb-6">
          {businesses.map((business) => {
            const logoUrl = getPublicUrl('logos', business.logo_path);
            const formatted_address = formatBusinessAddress(business);
            return (
              <button
                key={business.id}
                type="button"
                onClick={() => handleSelect(business.id)}
                className="w-full flex items-center gap-4 p-4 bg-dark-100 border border-gray-800 hover:border-primary/50 hover:bg-dark-100/80 rounded-custom transition-all text-left group"
              >
                <div className="w-12 h-12 rounded-full overflow-hidden border border-gray-700 bg-dark-200 shrink-0 flex items-center justify-center">
                  {logoUrl ? (
                    <img src={logoUrl} alt={business.name} className="w-full h-full rounded-full object-cover" />
                  ) : (
                    <div className="w-full h-full rounded-full bg-gradient-to-br from-primary to-yellow-600 flex items-center justify-center">
                      <ProfessionalIcon className="w-6 h-6 text-black" />
                    </div>
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-normal text-white group-hover:text-primary transition-colors truncate">{business.name}</div>
                  {business.business_type && (
                    <div className="text-xs text-gray-500 uppercase mt-0.5">{business.business_type}</div>
                  )}
                  {formatted_address && (
                    <div className="text-xs text-gray-600 uppercase mt-0.5">{formatted_address}</div>
                  )}
                </div>
                <div className="text-gray-600 group-hover:text-primary transition-colors shrink-0">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m9 18 6-6-6-6" /></svg>
                </div>
              </button>
            );
          })}
          </div>

          <div className="flex items-center gap-3">
          {professionalRole !== 'partner' && (
            <button
              type="button"
              onClick={() => navigate('/criar-negocio')}
              className="flex h-11 flex-1 items-center justify-center rounded-full border border-primary/30 text-[12px] font-normal uppercase leading-none text-primary transition-colors hover:border-primary"
            >
              <span className="uppercase inline-flex items-center justify-center gap-2 leading-none">
                <Plus className="w-4 h-4" />
                Criar outro
              </span>
            </button>
          )}
          <button
            type="button"
            onClick={() => navigate('/conta-profissional')}
            className="flex h-11 flex-1 items-center justify-center rounded-full border border-gray-700 text-[12px] font-normal uppercase leading-none text-gray-300 transition-colors hover:border-primary hover:text-primary"
          >
            <span className="uppercase inline-flex items-center justify-center gap-2 leading-none">
              <UserIcon className="w-4 h-4" />
              Minha conta
            </span>
          </button>
          </div>
        </div>
      </div>
    </div>
  );
}
