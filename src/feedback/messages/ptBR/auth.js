import { FIELD_LIMITS } from '../../../shared/lib/fieldLimits.js';

export const login = {
  rate_limit_exceeded: {
    title: 'Muitas tentativas de acesso',
    body: 'Há muitas tentativas de acesso em pouco tempo. Aguarde alguns minutos e tente novamente.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  auth_error: {
    title: 'Acesso indisponível no momento.',
    body:
      'Confira seu e-mail ou username, sua senha e o tipo selecionado.\n' +
      'Se estiver tudo certo, aguarde alguns instantes e tente de novo.\n' +
      'Se o problema persistir, acesse Suporte no rodapé da página.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  profile_access_unavailable: {
    title: 'Houve um erro ao carregar seu acesso',
    body:
      'Sua senha foi aceita, mas houve um erro ao confirmar seu perfil agora.\n' +
      'Tente novamente em alguns segundos.\n' +
      'Se persistir, acesse SUPORTE no rodapé da página.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  credentials_invalid: {
    title: 'Dados de acesso incorretos',
    body:
      'Confira seu e-mail ou username, sua senha e o tipo de acesso escolhido. ' +
      'Se esqueceu a senha, use Trocar senha. ' +
      'Se ainda precisa criar uma conta, use Criar conta.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  email_not_confirmed: {
    title: 'Confirme seu e-mail',
    body:
      'Seu e-mail ainda precisa ser confirmado. Abra o link de cadastro enviado à sua caixa de entrada e confira também o spam. ' +
      'Se o link estiver vencido ou faltar na sua caixa, clique em TROCAR SENHA nesta página de login. ' +
      'Abra o novo link para confirmar seu e-mail e definir uma nova senha; depois, entre com a nova senha.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  account_type_required: {
    title: 'Escolha o tipo de conta',
    body: 'Selecione CLIENTE ou PROFISSIONAL antes de entrar.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  account_type_mismatch: {
    title: 'Tipo de conta incorreto',
    body:
      'Esta conta pertence a outro tipo de acesso.\n' +
      'Volte e selecione o tipo correto para entrar.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  profile_not_ready: {
    title: 'Perfil indisponível',
    body:
      'Seu acesso foi autenticado, mas ainda falta carregar seu perfil. ' +
      'Aguarde alguns instantes e tente entrar de novo. Se persistir, procure o suporte.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  session_expired_or_invalid: {
    title: 'Link expirado ou inválido',
    body:
      'Solicite um novo link e tente novamente.\n' +
      'Por cuidado, links de resgate podem expirar.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  partner_use_partner_login: {
    title: 'Use o Login Parceiro',
    body:
      'Esta conta pertence a um profissional parceiro.\n' +
      'Acesse pelo Login Parceiro para entrar na central de negócios.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  reset_email_required: {
    title: 'Informe seu e-mail',
    body:
      'Digite seu e-mail para receber o link de resgate.\n' +
      'Se precisar, acesse SUPORTE no rodapé da página.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'OK',
  },
  reset_sent: {
    title: 'Confira seu e-mail',
    body:
      'Se houver uma conta com esse e-mail, você receberá um link para definir uma nova senha. ' +
      'Confira a caixa de entrada e o spam.',
    variant: 'success',
    screen: 'light',
    buttonText: 'OK',
  },
  reset_error: {
    title: 'Houve um erro ao enviar o link agora.',
    body:
      'Tente novamente em instantes.\n' +
      'Se persistir, acesse SUPORTE no rodapé da página.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  recovery_password_too_short: {
    title: 'Senha muito curta',
    body: 'A nova senha precisa ter pelo menos 7 caracteres.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  recovery_password_mismatch: {
    title: 'Senhas diferentes',
    body: 'Houve uma divergência nas senhas digitadas. Revise os campos e tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  recovery_password_same_as_old: {
    title: 'Escolha uma nova senha',
    body: 'A nova senha precisa ser diferente da senha atual.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  recovery_password_updated: {
    title: 'Senha atualizada',
    body:
      'Sua senha foi atualizada com sucesso.\n' +
      'Agora você pode entrar novamente.',
    variant: 'success',
    screen: 'light',
    buttonText: 'OK',
  },
  recovery_password_update_error: {
    title: 'Erro ao atualizar senha',
    body:
      'Tente novamente.\n' +
      'Se persistir, acesse SUPORTE no rodapé da página.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
};

export const signupChoice = {
  navigate_error: {
    title: 'Houve um erro ao prosseguir. Tente novamente.',
    body:
      'Ocorreu uma falha ao abrir esta fase.\n' +
      'Tente novamente em alguns instantes.\n' +
      'Persistindo o erro, use o SUPORTE no rodapé da página para falar com a gente.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
};

export const signupRequest = {
  request_timeout: {
    title: 'Pedido de cadastro sem retorno',
    body:
      'Ainda falta saber se seu pedido foi recebido. Confira seu e-mail e o spam antes de tentar de novo. ' +
      'Se receber o link de cadastro, abra-o para continuar. ' +
      'Se já tem conta, entre pela área de acesso correspondente.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  received: {
    title: 'Confira seu e-mail',
    body:
      'Confira sua caixa de entrada e o spam. O envio pode levar alguns minutos; em caso de erro temporário, o sistema tenta de novo. ' +
      'Se receber um link de cadastro, abra-o para confirmar seu e-mail. ' +
      'Se o link estiver vencido ou faltar na sua caixa, vá à página de login e clique em TROCAR SENHA — esse link fica somente na página de login. ' +
      'O novo link permite confirmar seu e-mail e definir uma nova senha. Se já tem conta com e-mail confirmado, entre normalmente.',
    variant: 'info',
    screen: 'light',
    buttonText: 'Entendi',
  },
  request_too_large: {
    title: 'Cadastro excedeu o tamanho permitido',
    body: 'Confira os dados do cadastro, remova textos extras dos campos e tente novamente.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'OK',
  },
  password_too_long: {
    title: 'Senha muito longa',
    body: 'Escolha uma senha menor e tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
};

export const signupClient = {
  name_required: {
    title: 'Nome obrigatório',
    body: 'Informe seu nome para continuar.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  email_invalid: {
    title: 'E-mail inválido',
    body: 'Informe um e-mail válido para continuar.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  password_too_short: {
    title: 'Senha muito curta',
    body: 'A senha deve ter no mínimo 7 caracteres.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
};

export const signupProfessional = {
  continue_to_dashboard: 'Acessar o painel',
  access_refresh_failed: {
    title: 'Dados do negócio salvos',
    body: 'Os dados foram salvos, mas ainda sem conseguir verificar seu acesso ao painel.',
    variant: 'warning',
    screen: 'dark',
  },
  name_required: {
    title: 'Nome obrigatório',
    body: 'Informe seu nome para continuar.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  phone_required: {
    title: 'Telefone obrigatório',
    body: 'Informe seu WhatsApp para continuar.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  phone_invalid: {
    title: 'WhatsApp inválido',
    body: 'Informe um WhatsApp válido para continuar.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  email_invalid: {
    title: 'E-mail inválido',
    body: 'Informe um e-mail válido para continuar.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  password_too_short: {
    title: 'Senha muito curta',
    body: 'A senha deve ter no mínimo 7 caracteres.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  business_name_required: {
    title: 'Nome do negócio obrigatório',
    body: 'Informe o nome do seu negócio para continuar.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  business_slug_invalid: {
    title: 'URL inválida',
    body: `O link da vitrine deve ter de ${FIELD_LIMITS.businesses_slug_min} a ${FIELD_LIMITS.businesses_slug_max} caracteres. Use letras e números, com hífens entre as palavras.`,
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  business_type_required: {
    title: 'Tipo de negócio obrigatório',
    body: 'Informe o tipo do seu negócio (ex.: barbearia, clínica...).',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  address_street_required: {
    title: 'Endere. incompleto',
    body: 'Informe a rua do negócio.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  address_number_required: {
    title: 'Endere. incompleto',
    body: 'Informe o número do endere.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  address_neighborhood_required: {
    title: 'Bairro obrigatório',
    body: 'Informe o bairro onde o negócio está localizado para completar o cadastro e continuar.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  address_zip_required: {
    title: 'CEP obrigatório',
    body: 'Informe o CEP do negócio para completar o cadastro e continuar.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  address_city_required: {
    title: 'Endere. incompleto',
    body: 'Informe a cidade.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  address_state_required: {
    title: 'Endere. incompleto',
    body: 'Informe o estado.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  business_slug_taken: {
    title: 'URL já está em uso',
    body: 'Esta URL já está em uso. Escolha outro nome para o negócio.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  profile_not_created: {
    title: 'Perfil ausente',
    body:
      'Seu perfil está ausente no sistema.\n' +
      'Aguarde alguns segundos e tente fazer login.\n' +
      'Se persistir, acesse SUPORTE no rodapé da página.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  partner_cannot_create_business: {
    title: 'Use uma conta administradora',
    body:
      'Esta conta pertence a um profissional parceiro.\n' +
      'Para criar negócios, entre com uma conta administradora.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  owner_account_ineligible: {
    title: 'Cadastro de proprietário indisponível',
    body:
      'Esta conta está fora do perfil exigido para concluir o cadastro de proprietário. ' +
      'Se precisar de ajuda, entre em contato com o suporte.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  business_create_error: {
    title: 'Erro ao criar negócio',
    body:
      'Erro ao criar o negócio agora. ' +
      'Tente novamente em alguns instantes.\n' +
      'Se persistir, acesse SUPORTE no rodapé da página.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  resume_load_error: {
    title: 'Erro ao carregar a retomada',
    body:
      'Houve uma falha ao carregar os dados de retomada.\n' +
      'Recarregue a página e tente novamente.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  resume_error: {
    title: 'Erro na retomada do cadastro',
    body:
      'O processo de retomada falhou neste momento. ' +
      'Tente novamente em alguns instantes.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  plan_selection_failed: {
    title: 'Confira o plano do seu negócio',
    body:
      'Seu negócio foi criado. Houve uma falha ao verificar se o plano escolhido foi aplicado. ' +
      'Confira o plano atual em Dashboard > Planos e ajuste a escolha, se necessário.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
};
