import { login } from './auth.js';

export const partnerSignup = {
  alert_title: 'Cadastro parceiro',
  name_required:        { body: 'Informe seu nome para continuar.', variant: 'danger' },
  email_invalid:        { body: 'Informe um e-mail válido para continuar.', variant: 'danger' },
  password_too_short:      { body: 'A senha deve ter pelo menos 7 caracteres.', variant: 'danger' },
  owner_cannot_request_partner_access: { body: 'Esta conta pertence a um profissional administrador. Entre pela página de login e escolha Profissional.', variant: 'danger' },
};

export const partnerLogin = {
  alert_title: 'Login parceiro',
  identifier_required:            { body: 'Informe seu e-mail ou username para entrar.', variant: 'danger' },
  password_too_short:                { body: 'A senha deve ter pelo menos 7 caracteres.', variant: 'danger' },
  credentials_invalid:            { body: 'E-mail, username ou senha incorretos. Confira os dados e se está usando a área de acesso correta. Se esqueceu a senha, use Trocar senha. Se ainda precisa se cadastrar como parceiro, use Solicitar acesso.', variant: 'danger' },
  email_not_confirmed: {
    body: login.email_not_confirmed.body,
    variant: 'warning',
  },
  rate_limit_exceeded:            { body: 'Muitas tentativas em pouco tempo. Aguarde um minuto e tente novamente.', variant: 'warning' },
  auth_error:                     { body: 'Confira seu e-mail ou username, sua senha e se está usando a área de acesso correta. Se estiver tudo certo, aguarde alguns instantes e tente de novo. Se persistir, procure o suporte.', variant: 'danger' },
  profile_access_unavailable:     { body: 'Ocorreu um erro ao confirmar seu perfil. Tente novamente em alguns segundos.', variant: 'danger' },
  profile_not_ready:              { body: 'Estamos com dificuldades para confirmar seu perfil de acesso. Aguarde alguns instantes e tente entrar novamente. Se o problema continuar, entre em contato com o suporte.', variant: 'warning' },
  not_partner:                    { body: 'Este acesso é exclusivo para parceiros. Volte à página de login e escolha o tipo usado no seu cadastro.', variant: 'danger' },
  unexpected_error:               { body: 'Ocorreu um erro inesperado. Tente novamente.', variant: 'danger' },
  reset_email_required:           { body: 'Digite seu e-mail antes de solicitar o resgate de senha.', variant: 'warning' },
  reset_sent:                     { body: login.reset_sent.body, variant: 'success' },
  reset_error:                    { body: 'Erro ao enviar o link agora. Tente novamente.', variant: 'danger' },
  recovery_password_too_short:    { body: 'A nova senha deve ter pelo menos 7 caracteres.', variant: 'danger' },
  recovery_password_mismatch:     { body: 'As senhas divergem. Revise e tente novamente.', variant: 'danger' },
  recovery_password_same_as_old:  { body: 'Use uma senha diferente da senha atual.', variant: 'warning' },
  recovery_password_updated:      { body: 'Senha atualizada com sucesso. Acesse sua conta com a nova senha.', variant: 'success' },
  recovery_password_update_error: { body: 'Erro ao atualizar a senha agora. Tente novamente.', variant: 'danger' },
};

export const partnerBusinessCenter = {
  request_title: 'Acesso solicitado',
  load_error_title: 'Central de negócios',
  search_error_title: 'Erro na busca',
  load_error: 'Erro ao carregar seus negócios.',
  search_error: 'Erro ao pesquisar negócios.',
  request_pending_approval: 'Pedido enviado. Aguarde o aval do responsável pelo negócio.',
  request_active: 'Parceria ativa. Você já pode acessar o dashboard deste negócio.',
  access_inactive: 'Este vínculo está inativo ou excluído neste negócio.',
  owner_cannot_request_partner_access: 'Parcerias indisponíveis para contas administradoras.',
  request_recently_declined: 'Este pedido foi recusado há pouco. Aguarde 24 horas após a recusa antes de pedir acesso novamente.',
  request_user_rate_limited: 'Você enviou vários pedidos em pouco tempo. Aguarde e tente novamente mais tarde.',
  request_business_rate_limited: 'Este negócio recebeu muitos pedidos em pouco tempo. Tente novamente mais tarde.',
  request_queue_full: 'Este negócio precisa revisar os pedidos pendentes antes de receber novos. Tente novamente mais tarde.',
  request_error: 'Erro ao solicitar parceria.',
};
