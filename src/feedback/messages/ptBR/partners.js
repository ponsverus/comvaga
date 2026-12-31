import { login } from './auth.js';
import { overview } from './dashboard/overview.js';

const partnerAlert = (title, body, variant = 'danger') => ({
  title, body, variant, screen: variant === 'success' ? 'light' : 'dark', buttonText: 'OK',
});
const signupAlert = (body, variant) => partnerAlert('Cadastro parceiro', body, variant);
const loginAlert = (body, variant) => partnerAlert('Login parceiro', body, variant);
const requestAlert = (body, variant = 'warning') => partnerAlert('Acesso solicitado', body, variant);

export const partnerSignup = {
  name_required: signupAlert('Informe seu nome para continuar.'),
  email_invalid: signupAlert('Informe um e-mail válido para continuar.'),
  password_too_short: signupAlert('A senha deve ter pelo menos 7 caracteres.'),
};

export const partnerLogin = {
  identifier_required: loginAlert('Informe seu e-mail ou username para entrar.'),
  password_too_short: loginAlert('A senha deve ter pelo menos 7 caracteres.'),
  credentials_invalid: loginAlert('E-mail, username ou senha incorretos. Confira os dados e se está usando a área de acesso correta. Se esqueceu a senha, use Trocar senha. Se ainda precisa se cadastrar como parceiro, use Solicitar acesso.'),
  email_not_confirmed: loginAlert(login.email_not_confirmed.body, 'warning'),
  signin_rate_limit_exceeded: loginAlert(login.rate_limit_exceeded.body, login.rate_limit_exceeded.variant),
  rate_limit_exceeded: loginAlert('Muitas tentativas em pouco tempo. Aguarde um minuto e tente novamente.', 'warning'),
  auth_error: loginAlert('Confira seu e-mail ou username, sua senha e se está usando a área de acesso correta. Se estiver tudo certo, aguarde alguns instantes e tente de novo. Se persistir, procure o suporte.'),
  profile_access_unavailable: loginAlert('Ocorreu um erro ao confirmar seu perfil. Tente novamente em alguns segundos.'),
  profile_not_ready: loginAlert('Estamos com dificuldades para confirmar seu perfil de acesso. Aguarde alguns instantes e tente entrar novamente. Se o problema continuar, entre em contato com o suporte.', 'warning'),
  not_partner: loginAlert('Este acesso é exclusivo para parceiros. Volte à página de login e escolha o tipo usado no seu cadastro.'),
  owner_cannot_request_partner_access: loginAlert('Esta conta pertence a um profissional administrador. Entre pela página de login e escolha Profissional.'),
  unexpected_error: loginAlert('Ocorreu um erro inesperado. Tente novamente.'),
  reset_email_required: loginAlert('Digite seu e-mail antes de solicitar o resgate de senha.', 'warning'),
  reset_sent: loginAlert(login.reset_sent.body, 'success'),
  reset_error: loginAlert('Erro ao enviar o link agora. Tente novamente.'),
  recovery_password_too_short: loginAlert('A nova senha deve ter pelo menos 7 caracteres.'),
  recovery_password_mismatch: loginAlert('As senhas divergem. Revise e tente novamente.'),
  recovery_password_same_as_old: loginAlert('Use uma senha diferente da senha atual.', 'warning'),
  recovery_password_updated: loginAlert('Senha atualizada com sucesso. Acesse sua conta com a nova senha.', 'success'),
  recovery_password_update_error: loginAlert('Erro ao atualizar a senha agora. Tente novamente.'),
};

export const partnerBusinessCenter = {
  load_error: partnerAlert('Central de negócios', 'Erro ao carregar seus negócios.'),
  search_error: partnerAlert('Erro na busca', 'Erro ao pesquisar negócios.'),
  request_pending_approval: requestAlert('Pedido enviado. Aguarde o aval do responsável pelo negócio.', 'success'),
  request_active: requestAlert('Parceria ativa. Você já pode acessar o dashboard deste negócio.', 'success'),
  access_inactive: requestAlert('Este vínculo está inativo ou excluído neste negócio.'),
  owner_cannot_request_partner_access: requestAlert('Parcerias indisponíveis para contas administradoras.'),
  request_recently_declined: requestAlert('Este pedido foi recusado há pouco. Aguarde 24 horas após a recusa antes de pedir acesso novamente.'),
  request_user_rate_limited: requestAlert('Você enviou vários pedidos em pouco tempo. Aguarde e tente novamente mais tarde.'),
  request_business_rate_limited: requestAlert('Este negócio recebeu muitos pedidos em pouco tempo. Tente novamente mais tarde.'),
  request_queue_full: requestAlert('Este negócio precisa revisar os pedidos pendentes antes de receber novos. Tente novamente mais tarde.'),
  partner_plan_unavailable: requestAlert(overview.partner_plan_unavailable.body),
  request_error: requestAlert('Erro ao solicitar parceria.', 'danger'),
};
