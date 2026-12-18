import { useEffect, useRef, useState } from 'react';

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
  const [selected, setSelected] = useState(SPLITS[2]);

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
      <Rows rows={selected.times.map((time) => [time, '↻ Horário reaberto', `${selected.minutes} min`, null, 'outline'])} />
    </>
  );
}

const STEPS = [
  {
    num: '01',
    title: 'Rotina real',
    text: 'Cada profissional tem seus próprios dias, horários e pausas. A agenda se adapta à rotina de cada um.',
    rows: [
      ['Rafael', 'Seg a sáb', '09:00 – 18:00', 'pausa 12:00'],
      ['Bruno', 'Ter a dom', '12:00 – 20:00', 'pausa 16:00'],
      ['Diego', 'Seg, qua, sex, sáb', '08:00 – 14:00', 'pausa 11:00'],
    ],
  },
  {
    num: '02',
    title: 'Futuro',
    text: 'A Comvaga calcula o volume da agenda e o valor em receita, sem soma manual.',
    rows: [
      ['Hoje', '9 agendamentos', 'R$ 385,00'],
      ['Amanhã', '7 agendamentos', 'R$ 290,00'],
      ['Quinta', '9 agendamentos', 'R$ 420,00'],
    ],
  },
  {
    num: '03',
    title: 'Zona de calor',
    text: 'O sistema prioriza horários encostados nos já confirmados, compactando o expediente.',
    rows: [
      ['09:00', 'Confirmado', 'Ocupado', null, 'outline'],
      ['09:40', 'Encostado nas 09:00', 'Sugerido primeiro', null, 'solid'],
      ['14:00', 'Isolado no dia', 'Livre', null, 'outline'],
    ],
  },
  {
    num: '04',
    title: 'Agendamento múltiplo',
    text: 'O sistema soma os trabalhos e a margem, e só confirma se o bloco inteiro couber no turno.',
    rows: [
      ['Corte', 'Trabalho 1', '40 min'],
      ['Margem', 'Entre os trabalhos', '10 min'],
      ['Barba', 'Trabalho 2', '20 min'],
      ['Bloco', 'Cabe no turno', '70 min', null, 'solid'],
    ],
  },
  {
    num: '05',
    title: 'Reaproveitamento',
    text: 'Cancelou? A janela volta para a vitrine, inteira ou dividida. Toque para ver.',
  },
  {
    num: '06',
    title: 'Controle de conflitos',
    text: 'Dois agendamentos nunca colidem: horário confirmado deixa de estar disponível.',
    rows: [
      ['10:00', 'Primeiro cliente', 'Confirmado', null, 'green'],
      ['10:00', 'Segundo cliente', 'Indisponível', null, 'red'],
      ['10:40', 'Próxima opção livre', 'Disponível', null, 'outline'],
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
          {STEPS.map(({ num, title, text, rows }) => (
            <div key={num} className="bg-dark-100 flex flex-col items-start px-4 py-8 sm:px-8 md:p-10 lg:px-12">
              <div className="w-14 h-14 bg-gradient-to-br from-primary to-yellow-600 rounded-full flex items-center justify-center text-black font-normal text-xl shadow-lg shadow-primary/50 mb-6 shrink-0">
                {num}
              </div>
              <h3 className="text-2xl font-normal mb-3 text-white">{title}</h3>
              <p className="text-gray-400 leading-relaxed">{text}</p>
              <div className="w-full mt-auto pt-7">
                {rows ? <Rows rows={rows} /> : <ReuseDemo />}
              </div>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
