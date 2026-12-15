import { ptBR } from '../../feedback/messages/ptBR';

export default function SectionLoadStatus({ section, messages }) {
  if (section?.status === 'ready') return null;
  const text = section?.status === 'failed' ? messages?.title : ptBR.alerts.section_loading;
  return <p role="status" className="py-4 text-sm text-gray-400">{text}</p>;
}
