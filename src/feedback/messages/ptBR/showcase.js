const invalidBookingDuration = {
  title: 'Confira o tempo',
  body: 'Escolha um tempo em minutos inteiros, de 5 a 1000.',
  variant: 'warning',
  buttonText: 'Entendi',
};
const bookingDurationLimitExceeded = {
  title: 'Limite por agendamento',
  body: 'O limite por agendamento é de 1000 minutos. Remova um item para continuar.',
  variant: 'warning',
  buttonText: 'Entendi',
};

const bookingItemLimitExceeded = {
  title: 'Limite da reserva em lote',
  body: 'Selecione até 10 atendimentos por vez. Agendamentos feitos neste minuto também contam para o limite; se necessário, aguarde um minuto antes de confirmar.',
  variant: 'warning',
  buttonText: 'Entendi',
};

export const showcase = {
  generic_title: 'Aviso',
  booking_resume_unavailable: {
    title: 'Escolha outro atendimento',
    body: 'O atendimento escolhido antes do login está indisponível. Consulte esta Vitrine para escolher outro atendimento.',
    variant: 'warning',
    buttonText: 'Entendi',
  },
  booking_resume_error: {
    title: 'Retome sua escolha',
    body: 'Houve um erro ao conferir o atendimento escolhido antes do login. Recarregue esta Vitrine para tentar novamente ou escolha o atendimento na lista.',
    variant: 'warning',
    buttonText: 'Entendi',
  },
  booking_intent_not_saved: {
    title: 'Continue após entrar',
    body: 'Sua escolha ficou sem registro neste navegador. Após entrar, volte a esta Vitrine e selecione o atendimento novamente.',
    variant: 'warning',
    buttonText: 'Entendi',
  },
  booking_item_limit_exceeded: bookingItemLimitExceeded,
  invalid_booking_duration: invalidBookingDuration,
  booking_duration_limit_exceeded: bookingDurationLimitExceeded,

  profile_unconfirmed: {
    title: 'Perfil pendente',
    body: 'Houve falha ao confirmar seu cadastro neste acesso. Atualize a página para tentar novamente.',
    buttonText: 'Entendi',
  },

  load_timeout: 'A vitrine demorou demais para carregar. Tente novamente.',
  load_error: 'Erro ao carregar a vitrine.',

  section_load_errors: {
    gallery: {
      title: 'Galeria indisponível',
      successTitle: 'Galeria atualizada',
      body: 'Houve um erro ao carregar as fotos da galeria. Tente novamente.',
    },
    reviews: {
      title: 'Depoimentos indisponíveis',
      successTitle: 'Depoimentos atualizados',
      body: 'Houve um erro ao carregar os depoimentos. Tente novamente.',
    },
    professionals: {
      title: 'Profissionais indisponíveis',
      successTitle: 'Profissionais atualizados',
      body: 'Houve um erro ao carregar os profissionais. Tente novamente para continuar com o agendamento.',
    },
    services: {
      services: {
        title: 'Servs indisponíveis',
        successTitle: 'Servs atualizados',
        body: 'Houve um erro ao carregar os servs. Tente novamente para continuar com o agendamento.',
      },
      consultations: {
        title: 'Consultas indisponíveis',
        successTitle: 'Consultas atualizadas',
        body: 'Houve um erro ao carregar as consultas. Tente novamente para continuar com o agendamento.',
      },
      classes: {
        title: 'Aulas indisponíveis',
        successTitle: 'Aulas atualizadas',
        body: 'Houve um erro ao carregar as aulas. Tente novamente para continuar com o agendamento.',
      },
    },
  },

  favorite_need_login: {
    title: 'Login necessário',
    body: 'Realize o login para favoritar este negócio.',
    buttonText: 'Entendi',
  },
  favorite_only_client: {
    title: 'Acesso restrito',
    body: 'Apenas contas do tipo CLIENTE podem favoritar negócios.',
    buttonText: 'Entendi',
  },
  favorite_invalid_business: {
    title: 'Negócio inválido',
    body: 'Negócio inválido.',
    buttonText: 'Entendi',
  },
  favorite_toggle_error: {
    title: 'Erro',
    body: 'Erro ao atualizar o favorito agora. Tente novamente.',
    buttonText: 'OK',
  },
  schedule_need_login_confirm: {
    title: 'Login necessário',
    body: 'Você precisa fazer login para agendar. Deseja fazer login agora?',
    confirmText: 'Ir para login',
    cancelText: 'Talvez depois',
  },
  schedule_only_client: {
    title: 'Acesso restrito',
    body: 'Você está logado como PROFISSIONAL.\nPara agendar, entre com uma conta CLIENTE.',
    buttonText: 'Entendi',
  },
  schedule_blocked: {
    title: 'Agenda indisponível',
    body: 'Agendamentos online suspensos neste canal. Por favor, entre em contato direto com o proprietário deste estabelecimento para reservar seu horário.',
    buttonText: 'Entendi',
  },
  schedule_time_unavailable: {
    title: 'Horário oficial indisponível',
    body: 'Houve um erro ao confirmar o horário. Tente novamente.',
    buttonText: 'Entendi',
    retryButtonText: 'Tentar novamente',
    retryingButtonText: 'Verificando...',
  },
  schedule_alert_titles: {
    booking: 'Agendamento',
    slots: 'Horários',
  },
  schedule_errors: {
    booking_item_limit_exceeded: bookingItemLimitExceeded.body,
    invalid_booking_duration: invalidBookingDuration.body,
    booking_duration_limit_exceeded: bookingDurationLimitExceeded.body,
    no_slots: 'Sem vagas para a data escolhida. Selecione outro dia no calendário para continuar o agendamento.',
    slots_load_error: 'Erro ao buscar horários. Tente novamente.',
    plan_blocked: 'Agenda indisponível. Este negócio precisa ativar um plano para receber novos agendamentos.',
    rate_limit: 'Muitas tentativas de agendamento. Aguarde um minuto e tente novamente.',
    slot_expired: 'Esse horário expirou. Escolha outro.',
    slot_outside_working_hours: {
      services: 'Os servs selecionados ficam fora do horário de atendimento. Escolha outro horário.',
      consultations: 'As consultas selecionadas ficam fora do horário de atendimento. Escolha outro horário.',
      classes: 'As aulas selecionadas ficam fora do horário de atendimento. Escolha outro horário.',
    },
    slot_conflict: 'Alguém acabou de reservar esse horário. Escolha outro.',
    booking_conflicts_with_break: 'Esse horário coincide com um intervalo do profissional. Escolha outro horário.',
    day_off_schedule: 'O profissional está de folga nessa data. Escolha outro dia.',
    invalid_service: 'Este atendimento está indisponível para novos agendamentos. Escolha outro atendimento.',
    professional_inactive: 'Este profissional está indisponível para novos agendamentos. Escolha outro profissional.',
    invalid_client: 'Seu perfil de cliente precisa ser validado. Confira seu cadastro em Minha Área e tente novamente.',
    invalid_assisted_client: 'O cadastro do cliente selecionado precisa ser validado. Selecione outro cliente para continuar.',
    not_allowed: 'Você só pode criar agendamentos para a sua própria agenda.',
    connection: 'Houve um erro ao confirmar o resultado do agendamento. Acesse Minha Área, na aba Agendamentos, aguarde alguns instantes, atualize a página e verifique se ele aparece antes de escolher outro horário.',
    assisted_connection: 'Houve um erro ao confirmar o resultado do agendamento. Acesse o Dashboard, na seção Agendamentos, aguarde alguns instantes, atualize a página e verifique se ele aparece antes de agendar novamente.',
    unexpected: 'Houve um erro ao concluir o agendamento. Tente novamente em alguns instantes.',
  },

  business: {
    section_title: {
      services:  'Servs',
      consultations: 'Consultas',
      classes:     'Aulas',
    },
    counter_singular: {
      services:  'serv.',
      consultations: 'consulta',
      classes:     'aula',
    },
    counter_plural: {
      services:  'servs',
      consultations: 'consultas',
      classes:     'aulas',
    },
    empty_list: {
      services:  ':(',
      consultations: 'Sem consultas para este profissional.',
      classes:     'Sem aulas para este profissional.',
    },
    load_more_error_title: 'Erro ao carregar',
    load_more_error: {
      services:  'Erro ao carregar mais servs. Tente novamente.',
      consultations: 'Erro ao carregar mais consultas. Tente novamente.',
      classes:     'Erro ao carregar mais aulas. Tente novamente.',
      fallback: 'Erro ao carregar mais itens. Tente novamente.',
    },
  },

  reviews_load_more_error: {
    title: 'Erro ao carregar depoimentos',
    body: 'Erro ao carregar mais depoimentos. Tente novamente.',
    variant: 'warning',
    screen: 'light',
    buttonText: 'OK',
  },
  review_need_login_confirm: {
    title: 'Login necessário',
    body: 'Você precisa fazer login para deixar um depoimento. Deseja fazer login agora?',
    confirmText: 'Ir para login',
    cancelText: 'Talvez depois',
  },
  review_only_client: {
    title: 'Acesso restrito',
    body: 'Apenas contas do tipo CLIENTE podem deixar depoimentos.',
    buttonText: 'Entendi',
  },
  review_invalid_business: {
    title: 'Negócio inválido',
    body: 'Negócio inválido.',
    buttonText: 'Entendi',
  },
  review_sent: {
    title: 'Depoimento registrado',
    body: 'Seu depoimento foi enviado com sucesso.',
    variant: 'success',
    screen: 'light',
    buttonText: 'OK',
  },
  review_refresh_succeeded: {
    title: 'Depoimentos atualizados',
    body: 'A lista de depoimentos e as notas foram atualizadas.',
    variant: 'success',
  },
  review_refresh_error: {
    title: 'Depoimentos desatualizados',
    body: 'Seu depoimento foi publicado. Houve um erro ao atualizar a lista de depoimentos.',
  },
  review_rate_limit: {
    title: 'Limite de depoimentos atingido',
    body: 'Você já enviou muitos depoimentos hoje. Tente novamente mais tarde.',
    buttonText: 'Entendi',
  },
  review_send_error: {
    title: 'Erro ao enviar depoimento',
    body: 'Erro ao enviar seu depoimento agora. Tente novamente em instantes.',
    buttonText: 'Entendi',
  },
};
