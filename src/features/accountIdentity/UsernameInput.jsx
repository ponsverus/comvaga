import { ptBR } from '../../feedback/messages/ptBR';
export default function UsernameInput({ value, onChange, className, ...props }) {
  return <input type="text" value={value} onChange={onChange} placeholder={ptBR.identity.placeholder}
    autoCapitalize="none" autoCorrect="off" spellCheck={false} className={className} {...props} />;
}
