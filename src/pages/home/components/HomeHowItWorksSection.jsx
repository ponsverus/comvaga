import { useEffect, useRef, useState } from 'react';
import { ZapIcon } from '../../../shared/ui/icons';

function useAnimateOnView(threshold = 0.6) {
  const ref = useRef(null);
  const [active, setActive] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setActive(true);
        observer.disconnect();
      }
    }, { threshold });

    observer.observe(node);
    return () => observer.disconnect();
  }, [threshold]);

  return [ref, active];
}

const TAGS = {
  solid: 'bg-primary border-primary text-black',
  outline: 'border-primary text-primary',
  green: 'bg-green-500/10 border-transparent text-green-400',
  red: 'bg-red-500/10 border-transparent text-red-400',
};

function Tag({ tone, children }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full border px-3 py-1 text-xs uppercase ${TAGS[tone]}`}>
      {children}
    </span>
  );
}

function Rows({ rows }) {
  return rows.map(([label, detail, value, extra, tone]) => (
    <div key={`${label}-${detail}`} className="flex items-center justify-between gap-3 border-t border-gray-800 py-3">
      <div>
        <div className="uppercase text-white">{label}</div>
        <div className="text-xs text-gray-500">{detail}</div>
      </div>
      {tone ? (
        <Tag tone={tone}>{value}</Tag>
      ) : (
        <div className="text-right">
          <div className="text-xl text-white">{value}</div>
          {extra && <div className="text-xs text-gray-500">{extra}</div>}
        </div>
      )}
    </div>
  ));
}

const SPLITS = [
  { label: '1 de 60', minutes: 60, times: ['10:50'] },
  { label: '2 de 30', minutes: 30, times: ['10:50', '11:20'] },
  { label: '3 de 20', minutes: 20, times: ['10:50', '11:10', '11:30'] },
];

function ReuseDemo() {
  const [selected, setSelected] = useState(SPLITS[1]);

  return (
    <>
      <div className="flex flex-wrap gap-2 mb-3">
        {SPLITS.map((split) => (
          <button
            key={split.label}
            type="button"
            aria-pressed={split === selected}
            onClick={() => setSelected(split)}
            className={`rounded-full border px-4 py-2 text-xs uppercase transition-colors ${
              split === selected ? 'bg-primary border-primary text-black' : 'border-gray-700 text-gray-300 hover:border-primary'
            }`}
          >
            {split.label}
          </button>
        ))}
      </div>
      <Rows rows={selected.times.map((time) => [time, <span key="reused" className="inline-flex items-center gap-1"><ZapIcon className="w-3 h-3 text-primary" /> REAPROVEITADO</span>, `${selected.minutes} min`, null, 'outline'])} />
    </>
  );
}

const TEAM = [
  { name: 'Rafael', percent: '75,0%', width: 'w-[75%]' },
  { name: 'Bruno', percent: '50,0%', width: 'w-[50%]' },
  { name: 'Diego', percent: '70,0%', width: 'w-[70%]' },
];

function FutureDemo() {
  return (
    <>
      {TEAM.map(({ name, percent, width }) => (
        <div key={name} className="border-t border-gray-800 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <span className="uppercase text-white">{name}</span>
            <Tag tone="outline">{percent}</Tag>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-gray-800">
            <div className={`h-full rounded-full bg-primary ${width}`} />
          </div>
        </div>
      ))}
      <Rows rows={[['Equipe', '18 agendamentos · 65,0% comprometida', 'R$ 810,00', 'receita futura projetada']]} />
    </>
  );
}

const JOBS = [
  { name: 'Corte', detail: '40 MIN • R$ 40,00' },
  { name: 'Barba', detail: '20 MIN • R$ 30,00' },
  { name: 'Sobrancelha', detail: '15 MIN • R$ 20,00' },
];

function MultiDemo() {
  const [selected, setSelected] = useState(['Corte', 'Barba']);

  const toggle = (name) =>
    setSelected((current) => (current.includes(name) ? current.filter((item) => item !== name) : [...current, name]));

  return (
    <>
      {JOBS.map(({ name, detail }) => {
        const active = selected.includes(name);
        return (
          <div key={name} className="flex items-center justify-between gap-3 border-t border-gray-800 py-3">
            <div>
              <div className="uppercase text-white">{name}</div>
              <div className="text-xs text-gray-500">{detail}</div>
            </div>
            <button
              type="button"
              aria-pressed={active}
              onClick={() => toggle(name)}
              className={`rounded-full border px-4 py-2 text-xs uppercase transition-colors ${
                active ? 'bg-primary border-primary text-black' : 'border-gray-700 text-gray-300 hover:border-primary'
              }`}
            >
              {active ? 'Selecionado' : 'Selecionar'}
            </button>
          </div>
        );
      })}
      <Rows rows={[['Margem', 'Uma vez, no fim do bloco', '5 min']]} />
    </>
  );
}

const STEPS = [
  {
    num: '01',
    title: 'Rotina real',
    text: 'Cada profissional trabalha com seus próprios dias, horários e pausas. A agenda se adapta à rotina individual de cada um, permitindo fluxos de trabalho independentes.',
    rows: [
      ['Rafael', 'SEG-SÁB', '09:00 – 18:00', 'PAUSA 12:00'],
      ['Bruno', 'TER-DOM', '12:00 – 20:00', 'PAUSA 16:00'],
      ['Diego', 'SEG, QUA, SEX, SÁB', '08:00 – 14:00', 'PAUSA 11:00'],
    ],
  },
  {
    num: '02',
    title: 'Futuro',
    text: 'Pule a contagem manual de horários para prever seus resultados. A Comvaga calcula automaticamente o volume da sua agenda preenchida e o valor exato em receita.',
    Demo: FutureDemo,
  },
  {
    num: '03',
    title: 'Zona de calor',
    text: 'Em vez de espalhar clientes aleatoriamente pelo dia, o sistema prioriza horários encostados em agendamentos já confirmados, compactando o expediente e eliminando buracos na agenda.',
    rows: [
      ['09:00', 'CONFIRMADO', 'Ocupado', null, 'red'],
      ['09:40', 'ENCOSTADO 09:00', 'Sugerido primeiro', null, 'solid'],
      ['14:00', 'ISOLADO NO DIA', 'Livre', null, 'green'],
    ],
  },
  {
    num: '04',
    title: 'Agendamento múltiplo sequencial',
    text: 'Quando o cliente seleciona mais de um trabalho, o sistema soma o tempo de cada um, adiciona a margem operacional no fim do bloco e o trata como um único agendamento, só confirmando se o bloco inteiro couber no turno do profissional.',
    Demo: MultiDemo,
  },
  {
    num: '05',
    title: 'Reaproveitamento inteligente',
    text: 'Cancelou? O sistema reage em milissegundos e redistribui a janela vaga na vitrine como novas oportunidades: um horário de 60 minutos pode ser reservado inteiro ou dois de 30 ou virar três de 20, sempre identificado com um ícone discreto para o cliente.',
    Demo: ReuseDemo,
  },
  {
    num: '06',
    title: 'Controle de conflitos',
    text: 'Por trás de tudo isso está a mesma lógica de integridade usada em bancos de dados relacionais de alta performance, garantindo que dois agendamentos nunca colidam.',
    rows: [
      ['10:00', 'PRIMEIRO CLIENTE', 'Confirmado', null, 'green'],
      ['10:00', 'SEGUNDO CLIENTE', 'Indisponível', null, 'red'],
      ['10:40', 'PRÓXIMA VAGA LIVRE', 'Disponível', null, 'outline'],
    ],
  },
];

export default function HomeHowItWorksSection() {
  const [problemTagRef, problemTagActive] = useAnimateOnView();
  const [solvedTagRef, solvedTagActive] = useAnimateOnView();

  return (
    <>
      <section className="pt-20 sm:pt-24 pb-6 sm:pb-8 px-4 bg-dark-100">
        <div className="max-w-4xl mx-auto text-center">
          <span
            ref={problemTagRef}
            className={`inline-block text-[10px] font-normal uppercase tracking-widest text-red-400 bg-red-500/10 border border-red-500/20 rounded-full px-3 py-1 mb-6${problemTagActive ? ' home-tag-problem' : ''}`}
          >
            Problema
          </span>
          <h2 className="uppercase text-3xl sm:text-4xl md:text-5xl font-black mb-8 leading-tight">
            Agenda comum só registra.<br />
            <span className="uppercase text-primary">Ela não pensa.</span>
          </h2>
          <div className="space-y-5 text-lg text-gray-300 leading-relaxed max-w-2xl mx-auto">
            <p>
              Agendar um horário é fácil. Difícil é manter a agenda sempre otimizada: sem ter que engessar turnos ignorando a rotina e as pausas de cada profissional, sem ter que somar atendimento por atendimento para prever a receita e o rendimento do dia, sem buracos e horários mortos espalhados entre os atendimentos, sem contas exaustivas toda vez que o cliente escolhe mais de um trabalho, sem um cancelamento virar um intervalo vago o resto do dia em vez de virar novas oportunidades de horário, e sem risco de dois clientes agendados na mesma janela.
            </p>
            <p>
              Cada um desses pequenos problemas, sozinho, parece pequeno. Juntos, ao longo do mês, custam tempo e dinheiro que ninguém percebe estar perdendo.
            </p>
          </div>
        </div>
      </section>

      <section id="como-funciona" className="pt-6 sm:pt-8 pb-0 sm:pb-0 bg-dark-100 w-full">
        <div className="max-w-4xl mx-auto text-center mb-12 px-4">
          <span
            ref={solvedTagRef}
            className={`inline-block text-[10px] font-normal uppercase tracking-widest text-green-400 bg-green-500/10 border border-green-500/20 rounded-full px-3 py-1 mb-6${solvedTagActive ? ' home-tag-solved' : ''}`}
          >
            Resolvido
          </span>
          <h2 className="uppercase text-3xl sm:text-4xl md:text-5xl font-black text-white leading-tight">
            É assim que a Comvaga faz a sua agenda <br />
            <span className="uppercase text-primary">Pensar por você:</span>
          </h2>
        </div>

        <div className="w-full bg-gray-800 border-y border-gray-800 grid md:grid-cols-2 lg:grid-cols-3 gap-px">
          {STEPS.map(({ num, title, text, rows, Demo }) => (
            <div key={num} className="bg-dark-100 flex flex-col items-start px-4 py-8 sm:px-8 md:p-10 lg:px-12">
              <div className="w-14 h-14 bg-gradient-to-br from-primary to-yellow-600 rounded-full flex items-center justify-center text-black font-normal text-xl shadow-lg shadow-primary/50 mb-6 shrink-0">
                {num}
              </div>
              <h3 className="text-2xl font-normal mb-3 text-white">{title}</h3>
              <p className="text-gray-400 leading-relaxed">{text}</p>
              <div className="w-full mt-auto pt-7">
                {Demo ? <Demo /> : <Rows rows={rows} />}
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
