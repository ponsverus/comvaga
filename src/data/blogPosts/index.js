import onlineSchedulingSystem from './sistema-de-agendamento-online.js';
import onlineSchedulingForBarbershops from './agenda-online-para-barbearia.js';

export const BLOG_POSTS = [onlineSchedulingSystem, onlineSchedulingForBarbershops];

export function getBlogPost(slug) {
  return BLOG_POSTS.find((post) => post.slug === slug) || null;
}
