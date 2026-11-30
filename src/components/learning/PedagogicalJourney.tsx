import {useEffect, useState} from 'react';
import {Link} from 'react-router-dom';
import {supabase} from '../../lib/supabaseClient';

type Journey = {
  courseId: string;
  title: string;
  lessons: number;
  lessonsCompleted: number;
  lessonsWithoutSnapshot: number;
  baseMeetings: number;
  baseCompleted: number;
  requiredMeetings: number;
  requiredCompleted: number;
  planned: number;
  asynchronous: number;
  synchronous: number;
  progression: number;
  consolidation: number;
  expansion: number;
  recognized: number;
  complementary: number;
  heldSessions: number;
  upcomingSessions: number;
  sequence: {title: string; state: keyof typeof states}[];
  history: {
    id: string;
    title: string;
    startsAt: string;
    held: boolean;
    room: boolean;
    minutes?: number;
    feedback?: string;
    kind: keyof typeof kinds;
  }[];
};
const states = {
  unscheduled: 'A agendar', scheduled: 'Agendado', held: 'Realizado',
  completed: 'Concluído pedagogicamente', consolidation: 'Precisa de consolidação',
};
const kinds = {progression: 'Progressão', consolidation: 'Consolidação', expansion: 'Expansão'};
const format = new Intl.DateTimeFormat('pt-BR', {dateStyle: 'short', timeStyle: 'short'});

export function PedagogicalJourney() {
  const [journeys, setJourneys] = useState<Journey[]>([]);
  const [error, setError] = useState('');
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (!opened) return;
    let active = true;
    void supabase.rpc('get_my_pedagogical_journeys').then(({data, error: failure}) => {
      if (!active) return;
      if (failure) setError('O histórico pedagógico está temporariamente indisponível.');
      else setJourneys(data ?? []);
    });
    return () => { active = false; };
  }, [opened]);

  return <details className="mt-8 space-y-4 rounded-3xl bg-surface p-5 text-sm text-white ring-1 ring-white/10"
    onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
    <summary className="cursor-pointer text-lg font-bold">Histórico pedagógico por matrícula</summary>
    {error && <p role="alert">{error}</p>}
    {journeys.map(journey => {
      const metrics = [
        ['Aulas assíncronas concluídas', `${journey.lessonsCompleted} de ${journey.lessons}`],
        ['Encontros-base concluídos', `${journey.baseCompleted} de ${journey.baseMeetings}`],
        ['Encontros obrigatórios concluídos', `${journey.requiredCompleted} de ${journey.requiredMeetings}`],
        ['Próximos encontros agendados', journey.upcomingSessions],
        ['Sessões realizadas', journey.heldSessions],
        ['Carga curricular prevista', `${journey.planned} min`],
        ['Carga assíncrona contabilizada', `${journey.asynchronous} min`],
        ['Carga síncrona realizada', `${journey.synchronous} min`],
        ['Progressão', `${journey.progression} min`],
        ['Consolidação', `${journey.consolidation} min`],
        ['Expansão', `${journey.expansion} min`],
        ['Carga complementar', `${journey.complementary} min`],
        ['Carga total contabilizada', `${journey.recognized} min`],
      ];
      return <section className="space-y-3 border-t border-white/10 pt-4" key={journey.courseId}>
        <h2 className="text-base font-semibold">{journey.title}</h2>
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {metrics.map(([label, value]) => <div key={label}>
            <dt className="text-white/65">{label}</dt>
            <dd className="font-bold">{value}</dd>
          </div>)}
        </dl>
        {journey.lessonsWithoutSnapshot > 0 && <p>Aulas concluídas com duração histórica ainda não confirmada: {journey.lessonsWithoutSnapshot}.</p>}
        {journey.sequence.length > 0 && <details>
          <summary>Sequência curricular dos encontros</summary>
          <ol className="list-decimal space-y-2 pl-5">{journey.sequence.map((item, index) =>
            <li key={index}>{item.title} · {states[item.state]}</li>)}</ol>
        </details>}
        <ul className="space-y-2">
          {journey.history.map(item => <li key={item.id}>
            {item.room ? <Link className="font-semibold underline" to={`/sala/aula/${item.id}`}>{item.title}</Link> : <strong>{item.title}</strong>}
            <span> · {format.format(new Date(item.startsAt))} · {kinds[item.kind]} · {item.held ? `${item.minutes} min` : 'Agendado'}</span>
            {item.feedback && <p className="whitespace-pre-wrap">{item.feedback}</p>}
          </li>)}
        </ul>
      </section>;
    })}
  </details>;
}
