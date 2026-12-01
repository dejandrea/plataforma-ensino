import {useCallback, useEffect, useState, type FormEvent} from 'react';
import {supabase} from '../../lib/supabaseClient';

type Material = {title: string; url: string};
type Meeting = {
  id: string;
  title: string;
  durationMinutes: number;
  objectives?: string[];
  mission?: string;
  planUrl?: string;
  raeUrl?: string;
  planVersion?: string;
  planSnapshot?: string;
  teacherMaterials?: Material[];
  studentMaterials?: Material[];
};
type RecordData = {
  present: boolean;
  status: 'held' | 'not_held';
  minutes: number;
  completed: boolean;
  route?: string;
  followUp?: string;
} & Record<string, string | boolean | number | undefined>;
type SessionData = {
  link: null | {
    meetingId: string;
    courseId: string;
    course: string;
    meeting: Meeting;
    record: RecordData | null;
    courseProgress?: {
      sequence: {title: string; state: string}[];
      history: {id: string; title: string; startsAt: string; held: boolean; feedback?: string}[];
    };
    preparation?: {title: string; completed: boolean}[];
  };
  enrollments: {courseId: string; title: string; meetings: Meeting[]}[];
};
const input = 'block w-full rounded-lg bg-gray-900 p-2 ring-1 ring-white/15';
const button = 'rounded-lg bg-brand-purple px-3 py-2 font-bold disabled:opacity-50';
const states: Record<string, string> = {
  unscheduled: 'A agendar', scheduled: 'Agendado', held: 'Realizado',
  completed: 'Concluído pedagogicamente', consolidation: 'Precisa de consolidação',
};
const recordFields = {
  objectives: 'Objetivos alcançados', outcome: 'Resultado pedagógico', difficulties: 'Dificuldades',
  autonomy: 'Autonomia', privateNotes: 'Observações privadas', feedback: 'Feedback ao aluno',
  nextSteps: 'Orientações para o próximo encontro',
};

async function call(name: string, args: Record<string, unknown>) {
  const {data, error} = await supabase.rpc(name, args);
  if (error) throw error;
  return data;
}

function Materials({title, values}: {title: string; values?: Material[]}) {
  if (!values?.length) return null;
  return <section>
    <h4 className="font-semibold">{title}</h4>
    <ul>{values.map(material => <li key={material.title + material.url}>
      <a className="underline" href={material.url} target="_blank" rel="noreferrer">{material.title}</a>
    </li>)}</ul>
  </section>;
}

export function PedagogicalSession({sessionId, staff, canRecord}: {sessionId: string; staff: boolean; canRecord: boolean}) {
  const [data, setData] = useState<SessionData>();
  const [course, setCourse] = useState('');
  const [meeting, setMeeting] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const load = useCallback(async () => {
    const value: SessionData = await call('get_pedagogical_session', {p_session: sessionId});
    setData(value);
    setCourse(value.link?.courseId ?? '');
    setMeeting(value.link?.meetingId ?? '');
  }, [sessionId]);
  useEffect(() => { void load().catch((reason: {message: string}) => setError(reason.message)); }, [load]);

  async function save(name: string, args: Record<string, unknown>, message: string) {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await call(name, {p_session: sessionId, ...args});
      await load();
      setNotice(message);
    } catch (reason) {
      setError((reason as {message?: string}).message ?? 'Falha ao salvar.');
    } finally {
      setBusy(false);
    }
  }

  function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const text = Object.fromEntries(Object.entries(recordFields).map(([key]) => [key, String(values.get(key) ?? '')]));
    void save('record_pedagogical_session', {p_record: {
      ...text, present: values.has('present'), status: values.get('status'), minutes: Number(values.get('minutes')),
      completed: values.has('completed'), route: values.get('route'), followUp: values.get('followUp'),
    }}, 'Realização registrada.');
  }

  if (!staff && !data?.link) return null;
  const link = data?.link;
  const current = link?.meeting;
  const realization = link?.record;
  const options = data?.enrollments.find(item => item.courseId === course)?.meetings ?? [];
  const choice = options.find(item => item.id === meeting);

  return <section className="mt-6 space-y-3 rounded-3xl bg-surface p-5 text-sm text-white ring-1 ring-white/10">
    <h2 className="text-lg font-bold">{staff ? 'Vínculo Pedagógico' : 'Encontro Pedagógico'}</h2>
    {error && <p role="alert" className="text-red-200">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {staff && data && !realization && <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <label>Matrícula
          <select aria-label="Matrícula" className={input} value={course} disabled={busy} onChange={event => {
            setCourse(event.target.value);
            setMeeting('');
          }}>
            <option value="">Sessão avulsa</option>
            {data.enrollments.map(item => <option key={item.courseId} value={item.courseId}>{item.title}</option>)}
          </select>
        </label>
        <label>Encontro
          <select aria-label="Encontro" className={input} value={meeting} disabled={busy || !course} onChange={event => setMeeting(event.target.value)}>
            <option value="">Selecione</option>
            {link && course === link.courseId && !options.some(item => item.id === link.meetingId) &&
              <option value={link.meetingId}>{current?.title}</option>}
            {options.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
      </div>
      {choice && <p>{choice.title} · {choice.durationMinutes} min · {choice.objectives?.join(' · ')}</p>}
      <button type="button" className={button} disabled={busy || (!!course && !meeting) || (meeting || null) === (link?.meetingId ?? null)}
        onClick={() => void save('set_pedagogical_session_link', {p_meeting: meeting || null}, 'Vínculo atualizado.')}>Salvar vínculo</button>
    </div>}
    {current && <>
      <p className="font-semibold">{link.course} · {current.title}</p>
      {staff && <>
        {current.objectives?.length ? <ul className="list-disc pl-5">{current.objectives.map(objective => <li key={objective}>{objective}</li>)}</ul> : null}
        {current.mission && <p>{current.mission}</p>}
        <div className="flex flex-wrap gap-3">
          {current.raeUrl && <a className="underline" href={current.raeUrl} target="_blank" rel="noreferrer">Abrir RAE</a>}
          {current.planUrl && <a className="underline" href={current.planUrl} target="_blank" rel="noreferrer">Abrir plano</a>}
        </div>
        {current.planSnapshot && <details>
          <summary>Plano registrado · versão {current.planVersion}</summary>
          <p className="whitespace-pre-wrap break-words">{current.planSnapshot}</p>
        </details>}
        <Materials title="Materiais docentes" values={current.teacherMaterials}/>
        {link.courseProgress && <details>
          <summary>Sequência curricular e histórico</summary>
          <ul>{link.courseProgress.sequence.map((item, index) =>
            <li key={index}>{item.title} · {states[item.state]}</li>)}</ul>
          <ul className="mt-2 space-y-2">{link.courseProgress.history.filter(item => item.id !== sessionId && item.held).map(item =>
            <li key={item.id}>{item.title} · {new Date(item.startsAt).toLocaleDateString('pt-BR')}
              {item.feedback && <p className="whitespace-pre-wrap">{item.feedback}</p>}
            </li>)}</ul>
        </details>}

        {!!link.preparation?.length && <section>
          <h4 className="font-semibold">Preparação assíncrona</h4>
          <ul>{link.preparation.map(item => <li key={item.title}>{item.title} · {item.completed ? 'Concluída' : 'Pendente'}</li>)}</ul>
        </section>}
      </>}
      <Materials title="Materiais do aluno" values={current.studentMaterials}/>
      {!staff && realization?.feedback && <p className="whitespace-pre-wrap">{realization.feedback}</p>}
      {!staff && realization?.nextSteps && <p className="whitespace-pre-wrap">{realization.nextSteps}</p>}
      {staff && canRecord && <details>
        <summary>{realization ? 'Corrigir realização' : 'Registrar realização'}</summary>
        <form className="grid gap-3 py-3 sm:grid-cols-2" onSubmit={record} key={JSON.stringify(realization)}>
          <label><input type="checkbox" name="present" defaultChecked={realization?.present ?? false}/> Aluno presente</label>
          <label><input type="checkbox" name="completed" defaultChecked={realization?.completed}/> Encontro concluído pedagogicamente</label>
          <label>Realização<select name="status" className={input} defaultValue={realization?.status ?? 'held'}>
            <option value="held">Realizada</option><option value="not_held">Não realizada</option>
          </select></label>
          <label>Minutos realizados<input type="number" min={0} max={1440} required name="minutes" className={input}
            defaultValue={realization?.minutes ?? ''}/></label>
          <label>Rota<select name="route" className={input} defaultValue={realization?.route ?? ''}>
            <option value="">Sem rota</option><option>A</option><option>B</option><option>C</option>
          </select></label>
          <label>Próximo passo<select name="followUp" className={input} defaultValue={realization?.followUp ?? ''}>
            <option value="">Sem complemento</option><option value="consolidation">Consolidação</option><option value="expansion">Expansão</option>
          </select></label>
          {Object.entries(recordFields).map(([key, label]) => <label key={key}>{label}
            <textarea name={key} className={input} defaultValue={String(realization?.[key] ?? '')} maxLength={key === 'autonomy' ? 500 : 10000}/>
          </label>)}
          <button className={button} disabled={busy}>Salvar realização</button>
        </form>
      </details>}
    </>}
  </section>;
}
