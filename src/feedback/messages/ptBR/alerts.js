import { MEDIA_LIMITS } from '../../../shared/lib/media/mediaLimits.js';
import { FIELD_LIMITS } from '../../../shared/lib/fieldLimits.js';

const formatNumber = new Intl.NumberFormat('pt-BR');
const pdfError = { variant: 'danger', screen: 'dark' };

export const alerts = {
  actions: {
    ok: 'OK',
    cancel: 'Cancelar',
    previous: 'Anterior',
    next: 'Próxima',
    retry: 'Tentar novamente',
    retrying: 'Carregando...',
    close: 'Fechar',
  },
  missing_message: {
    title: 'Aviso',
    body: 'Mensagem inexistente: {key}',
    variant: 'danger',
    screen: 'dark',
  },
  pdf_reloading: {
    title: 'Preparando o PDF',
    body: 'Vamos recarregar a página rapidinho para deixar o PDF pronto para quando você precisar. Aguarde um instante.',
    variant: 'info',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  pdf_reload_required: {
    title: 'PDF indisponível no momento',
    body: 'Recarregue a página e tente gerar o PDF novamente.',
    variant: 'info',
    screen: 'dark',
    confirmText: 'Recarregar',
    cancelText: 'Fechar',
  },
  pdf_prepare_error: {
    ...pdfError,
    title: '{section}',
    body: 'Falha ao preparar o PDF. Recarregue a página e tente novamente.',
  },
  pdf_share_error: {
    ...pdfError,
    title: 'Compartilhamento',
    body: 'Falha ao compartilhar o PDF. Tente novamente.',
  },
  action_refresh_targets: {
    appointments: 'a lista de agendamentos',
    overview: 'os indicadores do painel',
    business: 'os dados do negócio',
    gallery: 'a galeria',
    professionals: 'a lista de profissionais',
    catalog: {
      services: 'a lista de servs',
      consultations: 'a lista de consultas',
      classes: 'a lista de aulas',
    },
  },
  action_refresh_failed: {
    title: 'Dados a atualizar',
    body: 'A tarefa foi concluída. Houve um erro ao atualizar {data}.',
    variant: 'warning',
  },
  refresh_unconfirmed: {
    title: 'Dados a atualizar',
    body: 'Ainda falta confirmar se a tela foi atualizada. Tente atualizar de novo.',
    variant: 'warning',
  },
  action_refresh_retry_failed: {
    title: 'Dados a atualizar',
    body: 'A nova tentativa de atualizar {data} falhou.',
    variant: 'warning',
  },
  action_refresh_succeeded: {
    title: 'Dados atualizados',
    body: 'A consulta foi concluída e os dados já aparecem na tela.',
    variant: 'success',
    screen: 'light',
  },
  gallery_page_failed: {
    title: 'Erro ao carregar mais fotos',
    body: 'Houve um erro ao carregar mais fotos da galeria. Tente novamente.',
  },
  section_loading: 'Carregando dados...',
  section_refresh_failed: {
    body: 'A tentativa de atualizar esta parte da tela falhou. Tente novamente.',
  },
  section_refresh_succeeded: {
    title: 'Área atualizada',
    body: 'O conteúdo desta área está atualizado.',
    variant: 'success',
    screen: 'light',
  },
  text_truncated: {
    title: 'Limite de caracteres',
    body: 'O texto foi reduzido para {limit} caracteres. Revise antes de continuar.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'OK',
  },
  text_too_long: {
    title: 'Limite de caracteres',
    body: 'Reduza o texto do campo “{field}” para até {limit} caracteres.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'OK',
  },
  business_announcement_invalid: {
    title: 'Anúncio inválido',
    body: `Revise o texto do anúncio. Remova os caracteres inseridos com a tecla Tab e outros caracteres invisíveis e use até ${FIELD_LIMITS.businesses_announcement} caracteres.`,
    variant: 'warning',
    screen: 'dark',
    buttonText: 'OK',
  },
  business_instagram_invalid: {
    title: 'Perfil do Instagram inválido',
    body: 'Informe um nome de usuário ou um link de perfil do Instagram. Links de outros sites ou de posts ficam fora deste campo.',
    variant: 'warning', screen: 'dark', buttonText: 'OK',
  },
  business_facebook_invalid: {
    title: 'Perfil do Facebook inválido',
    body: 'Informe um nome de usuário ou um link de perfil ou página do Facebook. Links de outros sites ou de posts ficam fora deste campo.',
    variant: 'warning', screen: 'dark', buttonText: 'OK',
  },
  business_zip_invalid: {
    title: 'CEP inválido',
    body: 'Informe um CEP com oito dígitos, como 12345-678.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'OK',
  },
  business_state_invalid: {
    title: 'UF inválida',
    body: 'Informe uma sigla de estado válida, como SP ou MG.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'OK',
  },
  review_publish_confirm: {
    title: 'Publicar depoimento?',
    body: 'Seu nome, sua foto de perfil (se houver), sua nota e seu comentário (se houver) ficam visíveis publicamente na vitrine e podem ser encontrados por buscadores.',
    variant: 'warning',
    screen: 'dark',
    confirmText: 'Autorizar e publicar',
    cancelText: 'Cancelar',
  },
  action_failed_support: {
    title: 'Algo fugiu do esperado',
    body:
      'Houve um erro inesperado durante o processamento.\n' +
      'Isso pode ser uma instabilidade temporária.\n' +
      'Se o problema persistir, acesse SUPORTE no rodapé da página para falar com a gente.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  request_timeout: {
    title: 'Demorou demais',
    body: 'O carregamento levou mais tempo que o normal.\nTente novamente em instantes.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  rate_limit_exceeded: {
    title: 'Muitas tentativas',
    body: 'Você realizou muitas tentativas em pouco tempo.\nAguarde um minuto e tente novamente.',
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  image_dimensions_too_large: {
    title: 'Imagem com medidas muito grandes',
    body: `Escolha uma imagem de até ${formatNumber.format(MEDIA_LIMITS.inputMaxDimension)} pixels por lado e até ${formatNumber.format(MEDIA_LIMITS.inputMaxPixels / 1_000_000)} megapixels.`,
    variant: 'warning',
    screen: 'dark',
    buttonText: 'Entendi',
  },
  business_not_loaded: {
    title: 'Falha ao ler os dados do negócio',
    body: 'Ocorreu um erro técnico durante o carregamento dos dados.\nRecarregue a página e tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'OK',
  },
  route_load_failed: {
    title: 'Algo deu errado',
    body: 'O carregamento da tela falhou. Por favor, atualize a página e tente novamente.',
    variant: 'danger',
    screen: 'dark',
    buttonText: 'Tentar novamente',
  },
};
