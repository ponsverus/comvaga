export default function TextLimitNotice({ id, limit, className = 'text-gray-400' }) {
  return (
    <p id={id} role="status" className={`mt-1 text-xs ${className}`}>
      O texto foi reduzido para {limit} caracteres. Revise antes de continuar.
    </p>
  );
}
