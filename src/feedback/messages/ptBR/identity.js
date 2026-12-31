import { FIELD_LIMITS } from '../../../shared/lib/fieldLimits.js';
const notice = (title, body, variant = 'warning') => ({ title, body, variant, screen: variant === 'success' ? 'light' : 'dark', buttonText: 'Entendi' });
export const identity = {
  label: 'Username',
  login_label: 'Acesso',
  login_placeholder: 'E-mail ou username',
  search_placeholder: 'Nome, @username ou negócio',
  placeholder: 'Seu username',
  signup_placeholder: 'Username (opcional)',
  edit: 'Editar',
  save: 'Salvar',
  loading: 'Carregando',
  saving: 'Salvando',
  invalid: notice('Username inválido', `Use de ${FIELD_LIMITS.users_username_min} a ${FIELD_LIMITS.users_username_max} caracteres: letras sem acento, números, ponto ou _. Use _ para unir palavras. Evite hífen, pontos seguidos ou ponto no início e no fim. Alguns nomes ficam reservados ao app.`),
  taken: notice('Username em uso', 'Esse username está indisponível. Escolha outro.'),
  rate_limited: notice('Muitas tentativas', 'Aguarde antes de tentar salvar outro username. Há limites de tentativas e de trocas para proteger sua conta.'),
  saved: notice('Username salvo', 'Você já pode usar seu username ou e-mail para entrar. Seu tipo de acesso continua o mesmo. Se houve uma troca, o nome anterior fica reservado por 2 dias e você pode recuperá-lo nesse prazo.', 'success'),
  load_error: notice('Erro ao carregar o username', 'Houve um erro ao buscar seu username. Tente de novo.'),
  save_error: notice('Erro ao salvar o username', 'Houve um erro ao salvar. Tente de novo em instantes.'),
  save_unknown: notice('Confira seu username', 'Ainda falta saber se o username foi salvo. Confira o valor atual antes de tentar outro nome.'),
  recovery_email_required: notice('Use seu e-mail para trocar a senha', 'Digite seu e-mail de acesso neste campo e use Trocar senha. Por privacidade, o username fica apenas para entrar com a senha.'),
};
