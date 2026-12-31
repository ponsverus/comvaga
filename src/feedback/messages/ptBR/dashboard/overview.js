import { alerts } from '../alerts.js';
import { BOOKING_WINDOW_DAYS } from '../../../../shared/lib/date/bookingWindow.js';

const clientsAlert = (body) => ({ title: 'Clientes', body, variant: 'danger', screen: 'dark', buttonText: 'OK' });

export const overview = {
  projection_date_invalid: {
    title: 'Escolha outra data',
    body: `Selecione uma data entre hoje e os próximos ${BOOKING_WINDOW_DAYS} dias para consultar a agenda e a receita prevista.`,
  },
  day_projection_load_error: {
    title: 'Agenda e receita indisponíveis',
    body: 'Houve um erro ao buscar a agenda e a receita prevista para o dia escolhido. Tente novamente.',
    successTitle: 'Agenda e receita atualizadas',
  },
  inline_errors: {
    session_expired: 'Login expirado. Entre novamente na sua conta.',
    session_invalid: 'Acesso inválido. Entre novamente.',
    business_selection_load_error: 'Houve um erro ao carregar seus negócios.',
    no_businesses: 'Nenhum negócio cadastrado.',
    business_access_denied: 'Seu acesso a este negócio foi negado.',
    bootstrap_load_timeout: 'O carregamento do dashboard demorou demais. Tente novamente em instantes.',
    bootstrap_load_unexpected: 'Erro inesperado.',
  },
  clients_load_timeout: clientsAlert('O carregamento dos clientes demorou demais. Tente novamente em instantes.'),
  clients_load_error: clientsAlert('Erro ao carregar clientes.'),
  clients_load_more_timeout: clientsAlert('O carregamento de mais clientes demorou demais. Tente novamente em instantes.'),
  clients_load_more_error: clientsAlert('Erro ao carregar mais clientes.'),
  clients_rate_limit_exceeded: { ...alerts.rate_limit_exceeded, title: 'Clientes', buttonText: 'OK' },
  history_load_error: {
    title: 'Histórico indisponível',
    body: 'Histórico indisponível no momento. Tente novamente em instantes.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  metrics_load_error: {
    title: 'Erro ao carregar métricas',
    body: 'Erro ao carregar as métricas agora. Tente novamente.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'OK',
  },
  account_email_invalid: {
    title: 'E-mail inválido',
    body: 'Digite um e-mail válido para continuar.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  account_email_update_sent: {
    title: 'Acesso enviado',
    body: 'Enviamos um link para o seu e-mail atual e outro para o novo. Você precisa clicar em ambos para a troca.',
    variant: 'success',
    screen: 'light',
    buttonText: 'OK',
  },
  account_email_update_error: {
    title: 'Erro',
    body: 'Erro ao solicitar a troca de e-mail agora. Tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  account_password_too_short: {
    title: 'Senha fraca',
    body: 'A senha deve ter no mínimo 7 caracteres.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  account_password_mismatch: {
    title: 'Senhas diferentes',
    body: 'As senhas digitadas divergem. Revise e tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  account_password_updated: {
    title: 'Senha atualizada',
    body: 'Sua senha foi alterada com sucesso.',
    variant: 'success',
    screen: 'light',
    buttonText: 'OK',
  },
  account_password_update_error: {
    title: 'Erro',
    body: 'Erro ao alterar a senha agora. Tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },

  partner_access_restricted: {
    title: 'Acesso restrito',
    body: 'Gerencie apenas itens referentes a você.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  partner_dashboard_access_inactive: {
    title: 'Acesso ao negócio indisponível',
    body: 'Seu acesso a este negócio encontra-se inativo no momento. O vínculo pode ter sido inativado pelo administrador. Volte à lista de negócios para consultar seus vínculos disponíveis.',
    buttonText: 'Selecionar negócio',
  },
  partner_approve_error: {
    title: 'Erro ao aprovar',
    body: 'Erro ao aprovar o parceiro agora. Tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  partner_plan_unavailable: {
    title: 'Parceria indisponível',
    body: 'Parcerias desabilitadas neste negócio.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'OK',
  },
};
