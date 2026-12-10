import { ptBR } from '../feedback/messages/ptBR.js';

export default function TextLimitNotice({ id, limit, className = 'text-gray-400' }) {
  return (
    <p id={id} role="status" className={`mt-1 text-xs ${className}`}>
      {ptBR.alerts.text_truncated.replace('{limit}', String(limit))}
    </p>
  );
}
