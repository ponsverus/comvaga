import { FIELD_LIMITS } from '../../../../shared/lib/fieldLimits.js';

const galleryDailyLimitMessage = {
  title: 'Limite diário da galeria atingido',
  body: 'As fotos já publicadas ficam na galeria. Você pode enviar novas fotos a partir da meia-noite, no horário de Brasília.',
  variant: 'warning',
  screen: 'dark',
  buttonText: 'Entendi',
};

export const business = {
  business_delete_confirm: {
    title: 'Excluir negócio?',
    body:
      'Tem certeza que deseja excluir este negócio?\n' +
      'Este comando encerra e apaga os registros do negócio para sempre.',
    variant: 'warning',
    screen: 'dark',
    confirmText: 'Excluir',
    cancelText: 'Cancelar',
    buttonText: 'Excluir',
  },
  business_deleted: {
    title: 'Negócio excluído',
    body: 'O negócio foi excluído com sucesso.',
    variant: 'success',
    screen: 'light',
    buttonText: 'OK',
  },
  business_delete_error: {
    title: 'Erro ao excluir',
    body: 'Erro ao excluir negócio. Tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  business_delete_plan_active: {
    title: 'Plano ativo',
    body:
      'Para este negócio, primeiro cancele o plano ativo.\n' +
      'Depois que a assinatura ficar cancelada, será possível excluí-lo.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  business_delete_future_bookings: {
    title: 'Agendamentos futuros',
    body:
      'Este negócio possui agendamentos de hoje ou futuros.\n' +
      'Cancele ou reagende esses agendamentos antes de excluir o negócio.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  logo_updated: {
    title: 'Logo atualizada',
    body: 'Sua logo foi atualizada com sucesso.',
    variant: 'success',
    screen: 'light',
    buttonText: 'OK',
  },
  logo_update_error: {
    title: 'Erro ao atualizar logo',
    body: 'Tente atualizar sua logo novamente em instantes.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  logo_upload_unconfirmed: {
    title: 'Confira o envio da logo',
    body: 'O envio da logo ficou sem retorno. Volte ao painel do negócio original e confira qual logo está aparecendo. Reenvie a nova logo apenas se a troca ainda sem aparecer.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  logo_invalid_format: {
    title: 'Formato inválido',
    body: 'Envie uma imagem em PNG, JPG ou WebP.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  logo_too_large: {
    title: 'Logo muito grande',
    body: 'A imagem excede o limite permitido. Escolha um arquivo menor e tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },

  business_info_updated: {
    title: 'Salvo',
    body: 'Os dados do negócio foram salvos com sucesso.',
    variant: 'success',
    screen: 'light',
    buttonText: 'OK',
  },
  business_info_update_error: {
    title: 'Erro ao salvar',
    body: 'Erro ao salvar os dados do negócio agora. Tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  business_phone_invalid: {
    title: 'WhatsApp inválido',
    body: 'Informe um WhatsApp válido para continuar.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  business_seo_too_long: {
    title: 'Texto muito longo',
    body: `Use até ${FIELD_LIMITS.businesses_meta_title} caracteres no título e até ${FIELD_LIMITS.businesses_meta_description} na meta description do Google.`,
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  business_description_too_long: {
    title: 'Muito longo',
    body: `O texto do campo "Sobre" ultrapassou o limite de ${FIELD_LIMITS.businesses_about} caracteres. Reduza o texto e tente novamente.`,
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  business_announcement_too_long: {
    title: 'Anúncio muito longo',
    body: `Escreva uma frase de até ${FIELD_LIMITS.businesses_announcement} caracteres para o anúncio da Vitrine.`,
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },

  gallery_invalid_format: {
    title: 'Formato inválido',
    body: 'Envie apenas PNG, JPG ou WEBP.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  gallery_too_large: {
    title: 'Arquivo grande',
    body: 'Cada imagem pode ter no máximo 15 MB.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  gallery_upload_error: {
    title: 'Erro no upload',
    body: 'Erro ao enviar uma das imagens. Tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  gallery_upload_pending: {
    title: 'Envio em andamento',
    body: 'Há fotos sendo enviadas. Aguarde o término e tente novamente.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'OK',
  },
  gallery_upload_interrupted: {
    title: 'Envio interrompido',
    body: 'Você saiu do painel deste negócio durante o envio. As fotos já publicadas continuam na galeria, e a que estava em envio ainda pode aparecer. Volte à galeria desse negócio e reenvie apenas as fotos que estiverem faltando.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  gallery_last_upload_unconfirmed: {
    title: 'Confira o envio da última foto',
    body: 'O envio da última foto ficou sem resposta. Volte à galeria do negócio original e reenvie a foto apenas se ela estiver faltando.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  gallery_upload_expired: {
    title: 'Envio incompleto',
    body: 'Verifique a galeria e reenvie somente as imagens ausentes.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'OK',
  },
  gallery_updated: {
    title: 'Galeria atualizada',
    body: 'As imagens foram adicionadas.',
    variant: 'success',
    screen: 'light',
    buttonText: 'OK',
  },
  gallery_partial_upload: {
    title: 'Galeria atualizada parcialmente',
    body: 'Algumas imagens foram adicionadas, mas outras falharam ao ser enviadas. Tente novamente com as imagens que faltaram.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'OK',
  },
  gallery_partial_rate_limit: {
    title: 'Envio pausado',
    body: 'As fotos já publicadas ficam na galeria. Aguarde um minuto e tente enviar as restantes.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  gallery_daily_limit_reached: galleryDailyLimitMessage,
  gallery_daily_limit_reached_with_count: {
    ...galleryDailyLimitMessage,
    body: `Cada negócio pode publicar até {dailyLimit} fotos por dia. ${galleryDailyLimitMessage.body}`,
  },
  gallery_no_images_added: {
    title: 'Nenhuma imagem adicionada',
    body: 'Nenhuma imagem foi adicionada à galeria. Verifique os arquivos e tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  gallery_update_error: {
    title: 'Erro',
    body: 'Erro ao concluir o envio das imagens. Tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  gallery_delete_confirm: {
    title: 'Excluir imagem?',
    body: 'Tem certeza que deseja excluir esta imagem da galeria?',
    variant: 'warning',
    screen: 'dark',
    confirmText: 'Excluir',
    cancelText: 'Cancelar',
    buttonText: 'Excluir',
  },
  gallery_image_deleted: {
    title: 'Imagem excluída',
    body: 'A imagem foi excluída da galeria.',
    variant: 'success',
    screen: 'light',
    buttonText: 'OK',
  },
  gallery_delete_error: {
    title: 'Erro',
    body: 'Erro ao excluir esta imagem agora. Tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },

  service_offer_price_invalid: {
    title: 'Oferta inválida',
    body: 'A oferta precisa ser maior que R$ 0,00 e menor que o valor original. Caso contrário, deixe o campo em branco.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  service_price_invalid: {
    title: 'Valor inválido',
    body: `Informe um valor de R$ 0,00 até R$ ${FIELD_LIMITS.services_price_max.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}.`,
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  service_name_required: {
    title: 'Informe o nome',
    body: 'Preencha o campo Nome antes de salvar.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  service_duration_invalid: {
    title: 'Tempo inválido',
    body: 'Informe um tempo de 5 a 1000 minutos, usando apenas valores inteiros.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  business: {

    tab_title: {
      services:  'Servs',
      consultations: 'Consultas',
      classes:     'Aulas',
    },

    button_add: {
      services:  'Add serv.',
      consultations: 'Consulta',
      classes:     'Aula',
    },

    modal_new: {
      services:  'Novo serv.',
      consultations: 'Nova consulta',
      classes:     'Nova aula',
    },

    modal_edit: {
      services:  'Editar serv.',
      consultations: 'Editar consulta',
      classes:     'Editar aula',
    },

    item_singular: {
      services:  'Serv.',
      consultations: 'Consulta',
      classes:     'Aula',
    },

    counter_singular: {
      services:  'Serv.',
      consultations: 'Consulta',
      classes:     'Aula',
    },
    counter_plural: {
      services:  'Servs',
      consultations: 'Consultas',
      classes:     'Aulas',
    },

    empty_list: {
      services:  ':(',
      consultations: 'Sem consultas para este profissional.',
      classes:     'Sem aulas para este profissional.',
    },

    services: {
      service_created: {
        title: 'Serv. criado',
        body: 'O novo serv. já está disponível para agendamento.',
        variant: 'success', screen: 'light', buttonText: 'OK',
      },
      service_updated: {
        title: 'Serv. atualizado',
        body: 'Os ajustes foram salvos com sucesso.',
        variant: 'success', screen: 'light', buttonText: 'OK',
      },
      service_create_error: {
        title: 'Erro ao criar',
        body: 'Ocorreu uma falha ao criar este serv. Tente novamente.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      service_update_error: {
        title: 'Erro ao salvar',
        body: 'Ocorreu uma falha ao atualizar este serv. Tente novamente.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      service_duplicate_name: {
        title: 'Nome repetido',
        body: 'Este profissional já possui um serv. com este nome.',
        variant: 'warning', screen: 'dark', buttonText: 'OK',
      },
      service_delete_confirm: {
        title: 'Excluir serv?',
        body: 'Tem certeza que deseja excluir este serv?',
        variant: 'warning', screen: 'dark',
        confirmText: 'Excluir', cancelText: 'Cancelar', buttonText: 'Excluir',
      },
      service_deleted: {
        title: 'Serv. excluído',
        body: 'O serv. foi excluído da lista.',
        variant: 'success', screen: 'light', buttonText: 'OK',
      },
      service_activated: {
        title: 'Serv. ativado',
        body: 'O serv. foi ativado com sucesso.',
        variant: 'success', screen: 'light', buttonText: 'OK',
      },
      service_deactivated: {
        title: 'Serv. inativado',
        body: 'O serv. foi inativado com sucesso.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      service_toggle_error: {
        title: 'Erro',
        body: 'Erro ao alterar o status do serv. agora. Tente novamente.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      load_more_error: {
        title: 'Erro ao carregar',
        body: 'Erro ao carregar esta página. Tente novamente.',
        variant: 'warning', screen: 'dark', buttonText: 'OK',
      },
      service_delete_error: {
        title: 'Erro',
        body: 'Houve um erro ao excluir o serv. Tente novamente.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      service_future_bookings_blocked: {
        title: 'Serv. com agendamentos',
        body:
          'Este serv. possui agendamentos marcados para hoje ou para uma data futura.\n' +
          'Cancele ou reagende esses agendamentos antes de inativar ou excluir.',
        variant: 'warning', screen: 'dark', buttonText: 'Entendi',
      },
      service_professional_required: {
        title: 'Selecione um profissional',
        body: 'Escolha um profissional para o serv.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
    },

    consultations: {
      service_created: {
        title: 'Consulta criada',
        body: 'A nova consulta já está disponível para agendamento.',
        variant: 'success', screen: 'light', buttonText: 'OK',
      },
      service_updated: {
        title: 'Consulta atualizada',
        body: 'Os ajustes foram salvos com sucesso.',
        variant: 'success', screen: 'light', buttonText: 'OK',
      },
      service_create_error: {
        title: 'Erro ao criar',
        body: 'Ocorreu uma falha ao criar esta consulta. Tente novamente.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      service_update_error: {
        title: 'Erro ao salvar',
        body: 'Ocorreu uma falha ao atualizar esta consulta. Tente novamente.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      service_duplicate_name: {
        title: 'Nome repetido',
        body: 'Este profissional já possui uma consulta com este nome.',
        variant: 'warning', screen: 'dark', buttonText: 'OK',
      },
      service_delete_confirm: {
        title: 'Excluir consulta?',
        body: 'Tem certeza que deseja excluir esta consulta?',
        variant: 'warning', screen: 'dark',
        confirmText: 'Excluir', cancelText: 'Cancelar', buttonText: 'Excluir',
      },
      service_deleted: {
        title: 'Consulta excluída',
        body: 'A consulta foi removida da lista.',
        variant: 'success', screen: 'light', buttonText: 'OK',
      },
      service_activated: {
        title: 'Consulta ativada',
        body: 'A consulta foi ativada com sucesso.',
        variant: 'success', screen: 'light', buttonText: 'OK',
      },
      service_deactivated: {
        title: 'Consulta inativada',
        body: 'A consulta foi inativada com sucesso.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      service_toggle_error: {
        title: 'Erro',
        body: 'Erro ao alterar o status da consulta agora. Tente novamente.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      load_more_error: {
        title: 'Erro ao carregar',
        body: 'Erro ao carregar mais consultas. Tente novamente.',
        variant: 'warning', screen: 'dark', buttonText: 'OK',
      },
      service_delete_error: {
        title: 'Erro',
        body: 'Houve um erro ao excluir a consulta. Tente novamente.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      service_future_bookings_blocked: {
        title: 'Consulta com agendamentos',
        body:
          'Esta consulta possui agendamentos marcados para hoje ou para uma data futura.\n' +
          'Cancele ou reagende esses agendamentos antes de inativar ou excluir.',
        variant: 'warning', screen: 'dark', buttonText: 'Entendi',
      },
      service_professional_required: {
        title: 'Selecione um profissional',
        body: 'Escolha um profissional para esta consulta.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
    },

    classes: {
      service_created: {
        title: 'Aula criada',
        body: 'A nova aula já está disponível para agendamento.',
        variant: 'success', screen: 'light', buttonText: 'OK',
      },
      service_updated: {
        title: 'Aula atualizada',
        body: 'Os ajustes foram salvos com sucesso.',
        variant: 'success', screen: 'light', buttonText: 'OK',
      },
      service_create_error: {
        title: 'Erro ao criar',
        body: 'Ocorreu uma falha ao criar esta aula. Tente novamente.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      service_update_error: {
        title: 'Erro ao salvar',
        body: 'Ocorreu uma falha ao atualizar esta aula. Tente novamente.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      service_duplicate_name: {
        title: 'Nome repetido',
        body: 'Este profissional já possui uma aula com este nome.',
        variant: 'warning', screen: 'dark', buttonText: 'OK',
      },
      service_delete_confirm: {
        title: 'Excluir aula?',
        body: 'Tem certeza que deseja excluir esta aula?',
        variant: 'warning', screen: 'dark',
        confirmText: 'Excluir', cancelText: 'Cancelar', buttonText: 'Excluir',
      },
      service_deleted: {
        title: 'Aula excluída',
        body: 'A aula foi removida da lista.',
        variant: 'success', screen: 'light', buttonText: 'OK',
      },
      service_activated: {
        title: 'Aula ativada',
        body: 'A aula foi ativada com sucesso.',
        variant: 'success', screen: 'light', buttonText: 'OK',
      },
      service_deactivated: {
        title: 'Aula inativada',
        body: 'A aula foi inativada com sucesso.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      service_toggle_error: {
        title: 'Erro',
        body: 'Erro ao alterar o status da aula agora. Tente novamente.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      load_more_error: {
        title: 'Erro ao carregar',
        body: 'Erro ao carregar mais aulas. Tente novamente.',
        variant: 'warning', screen: 'dark', buttonText: 'OK',
      },
      service_delete_error: {
        title: 'Erro',
        body: 'Houve um erro ao excluir a aula. Tente novamente.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
      service_future_bookings_blocked: {
        title: 'Aula com agendamentos',
        body:
          'Esta aula possui agendamentos marcados para hoje ou para uma data futura.\n' +
          'Cancele ou reagende esses agendamentos antes de inativar ou excluir.',
        variant: 'warning', screen: 'dark', buttonText: 'Entendi',
      },
      service_professional_required: {
        title: 'Selecione um profissional',
        body: 'Escolha um profissional para esta aula.',
        variant: 'danger', screen: 'dark', buttonText: 'OK',
      },
    },
  },

};
