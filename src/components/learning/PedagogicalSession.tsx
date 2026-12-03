import {useCallback, useEffect, useState} from 'react';
import {ConfirmedPedagogicalRecord, PedagogicalRecordForm, type Confirmation, type PedagogicalRecord} from './PedagogicalRecordForm';
import {supabase} from '../../lib/supabaseClient';

type Material = {title: string; url: string};
type Meeting = {
  id: string;
  code?: string;
  raeCode?: string;
  competencies?: string[];
  title: string;
  displayTitle?: string;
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
    meeting?: Meeting;
    draft?: PedagogicalRecord;
    confirmation?: Confirmation;
    priorConfirmations?: Confirmation[];
    legacyRealizations?: RecordData[];
    legacyDrafts?: PedagogicalRecord[];
    title?: string;
    enrolledAt?: string;
    student?: string;
    teacher?: string;
    startsAt?: string;
    endsAt?: string;
    hasEnded?: boolean;
    sessionStatus?: string;
    sessionTrack?: string;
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

export function PedagogicalSession({sessionId, staff, canRecord, onSessionChanged}: {sessionId: string; staff: boolean; canRecord: boolean; onSessionChanged?: () => Promise<void>}) {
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
      if (name === 'set_pedagogical_session_link' ||
          (name === 'record_pedagogical_session' && (args.p_record as {action: string}).action === 'confirm')) {
        await onSessionChanged?.();
      }
    } catch (reason) {
      setError((reason as {message?: string}).message ?? 'Falha ao salvar.');
    } finally {
      setBusy(false);
    }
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
    {staff && data && !realization && !link?.draft && <div className="space-y-2">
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
              <option value={link.meetingId}>{current?.displayTitle ?? current?.title}</option>}
            {options.map(item => <option key={item.id} value={item.id}>{item.displayTitle ?? item.title}</option>)}
          </select>
        </label>
      </div>
      {choice && <p>{choice.displayTitle ?? choice.title} · {choice.durationMinutes} min · {choice.objectives?.join(' · ')}</p>}
      <button type="button" className={button} disabled={busy || (!!course && !meeting) || (meeting || null) === (link?.meetingId ?? null)}
        onClick={() => void save('set_pedagogical_session_link', {p_meeting: meeting || null}, 'Vínculo atualizado.')}>Salvar vínculo</button>
    </div>}
    {current && <>
      <p className="font-semibold">{link?.course} · {current.title}</p>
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
        {link?.courseProgress && <details>
          <summary>Sequência curricular e histórico</summary>
          <ul>{link?.courseProgress.sequence.map((item, index) =>
            <li key={index}>{item.title} · {states[item.state]}</li>)}</ul>
          <ul className="mt-2 space-y-2">{link?.courseProgress.history.filter(item => item.id !== sessionId && item.held).map(item =>
            <li key={item.id}>{item.title} · {new Date(item.startsAt).toLocaleDateString('pt-BR')}
              {item.feedback && <p className="whitespace-pre-wrap">{item.feedback}</p>}
            </li>)}</ul>
        </details>}

        {!!link?.preparation?.length && <section>
          <h4 className="font-semibold">Preparação assíncrona</h4>
          <ul>{link?.preparation.map(item => <li key={item.title}>{item.title} · {item.completed ? 'Concluída' : 'Pendente'}</li>)}</ul>
        </section>}
      </>}
      <Materials title="Materiais do aluno" values={current.studentMaterials}/>
      {!staff && realization?.feedback && <p className="whitespace-pre-wrap">{realization.feedback}</p>}
      {!staff && realization?.nextSteps && <p className="whitespace-pre-wrap">{realization.nextSteps}</p>}
    </>}
    {staff && link && <>
      <dl className="grid gap-2 text-white/80 sm:grid-cols-2">
        <div><dt>Aluno</dt><dd>{link.student || 'Não verificado'}</dd></div>
        <div><dt>Professora responsável</dt><dd>{link.teacher || 'Não verificada'}</dd></div>
        <div><dt>Curso e matrícula</dt><dd>{link.course || 'Sessão avulsa'}{link.enrolledAt && ` · ${new Date(link.enrolledAt).toLocaleString('pt-BR')}`}</dd></div>
        <div><dt>Encontro</dt><dd>{current?.title || link.title}{current?.code && ` · ${current.code}`}</dd></div>
        <div><dt>RAE</dt><dd>{current?.raeCode || 'Código não registrado'}{current?.planVersion && ` · versão ${current.planVersion}`}</dd></div>
        <div><dt>Horário agendado</dt><dd>{link.startsAt && new Date(link.startsAt).toLocaleString('pt-BR')} – {link.endsAt && new Date(link.endsAt).toLocaleString('pt-BR')}</dd></div>
      </dl>
      {link.confirmation && <ConfirmedPedagogicalRecord confirmation={link.confirmation}/>}
      {link.priorConfirmations?.map((confirmation, index) =>
        <ConfirmedPedagogicalRecord key={`${confirmation.confirmedAt}-${index}`} confirmation={confirmation} previous/>)}
      {realization && !link.confirmation && <ConfirmedPedagogicalRecord title="Registro histórico"
        confirmation={{fields:{...realization,attendance:realization.present ? 'present' : 'unverified',achieved:realization.completed}}}/>}
      {link.legacyRealizations?.map((entry,index) => <ConfirmedPedagogicalRecord key={index} title="Realização anterior"
        confirmation={{fields:{...entry,attendance:entry.present ? 'present' : 'unverified',achieved:entry.completed}}}/>)}
      {link.draft && link.draft.format !== 'compact_v1' && <ConfirmedPedagogicalRecord title="Rascunho no formato anterior"
        confirmation={{fields:link.draft}}/>}
      {link.legacyDrafts?.map((fields,index) => <ConfirmedPedagogicalRecord key={index} title="Rascunho histórico"
        confirmation={{fields}}/>)}
      {canRecord && <details>
        <summary>{realization ? 'Consultar ou corrigir ficha pedagógica' : link.sessionStatus === 'cancelled' ? 'Registrar cancelamento' : 'Registro pedagógico pendente'}</summary>
        <PedagogicalRecordForm key={JSON.stringify(link.draft ?? link.confirmation ?? realization)}
          initial={link.draft ?? (link.confirmation ? {...link.confirmation.fields,correctionReason:''} : realization ?? undefined)}
          cancelled={link.sessionStatus === 'cancelled'}
          allowTechnology={!current && link.sessionTrack === 'mentoring'} historicalTechnology={link.confirmation?.technology}
          competencies={current?.competencies ?? []} correction={!!realization} busy={busy}
          onSave={record => save('record_pedagogical_session', {p_record:record},
            (record as {action:string}).action === 'draft' ? 'Rascunho salvo.' : 'Ficha confirmada.')}/>
      </details>}
      {!canRecord && !realization && <p>A ficha fica disponível após o horário previsto.</p>}
      {link.sessionStatus === 'cancelled' && realization && <p>Sessão cancelada. O registro histórico foi preservado.</p>}
    </>}
  </section>;
}
