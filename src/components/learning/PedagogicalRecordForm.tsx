import {useEffect, useState, type FormEvent} from 'react';
import {supabase} from '../../lib/supabaseClient';

export type Confirmation = {fields: PedagogicalRecord; confirmedAt: string; technology?: {id: string; name: string}};

export type PedagogicalRecord = {
  status?: string;
  attendance?: string;
  minutes?: number;
  achieved?: boolean;
  route?: string;
  technologyId?: string;
  recommendation?: string;
  competencies?: Record<string, {level: string; notes: string}>;
} & Record<string, unknown>;

const narrative = {
  priorKnowledge: 'Conhecimentos prévios', difficulties: 'Dificuldades identificadas',
  routeChanges: 'Mudanças de rota e justificativas', missionStatus: 'Situação da missão',
  missionResult: 'Resultado obtido', tests: 'Testes realizados', errors: 'Erros investigados',
  interventions: 'Intervenções da professora', studentResponse: 'Resposta do aluno',
  autonomy: 'Autonomia demonstrada', reviewTopics: 'Conhecimentos a retomar',
  nextReview: 'Próxima verificação', privateNotes: 'Observações pedagógicas privadas',
};
const levels = {not_met: 'Ainda não atingido', minimum: 'Mínimo', expected: 'Esperado',
  extended: 'Ampliado', unobserved: 'Não observado'};
const field = 'mt-1 block w-full rounded-lg bg-gray-900 p-2 ring-1 ring-white/15';
const action = 'rounded-lg bg-brand-purple px-3 py-2 font-bold disabled:opacity-50';

export function PedagogicalRecordForm({initial, competencies, correction, busy, allowTechnology = false, historicalTechnology, onSave}: {
  initial?: PedagogicalRecord; competencies: string[]; correction: boolean; busy: boolean;
  allowTechnology?: boolean; historicalTechnology?: {id: string; name: string};
  onSave: (record: object) => Promise<void>;
}) {
  const [status, setStatus] = useState(initial?.status ?? '');
  const [recommendation, setRecommendation] = useState(initial?.recommendation ?? '');
  const [confirmed, setConfirmed] = useState(false);

  const [technologyId,setTechnologyId] = useState(initial?.technologyId ?? '');
  const [technologies,setTechnologies] = useState<{id:string;name:string}[]>([]);
  const [technologyError,setTechnologyError] = useState(false);
  useEffect(() => {
    if (!allowTechnology) return;
    let active = true;
    void supabase.from('technologies').select('id,name').order('name').then(({data,error}) => {
      if (!active) return;
      setTechnologyError(!!error);
      setTechnologies(data ?? []);
    });
    return () => { active = false; };
  }, [allowTechnology]);
  const catalog = historicalTechnology && !technologies.some(item => item.id === historicalTechnology.id)
    ? [...technologies,historicalTechnology] : technologies;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const intent = submitter?.value === 'confirm' ? 'confirm' : 'draft';
    if (intent === 'confirm' && !confirmed) return;
    const values = new FormData(event.currentTarget);
    const fields: Record<string, unknown> = {};
    for (const [key, value] of values) {
      if (typeof value === 'string' && !key.startsWith('competency-')) fields[key] = value.trim();
    }
    if (allowTechnology) fields.technologyId = technologyId;
    if (fields.minutes !== '') fields.minutes = Number(fields.minutes);
    if (fields.achieved === 'true' || fields.achieved === 'false') fields.achieved = fields.achieved === 'true';
    if (status === 'held') fields.competencies = Object.fromEntries(competencies.map((name, index) => [
      name, {level: values.get(`competency-level-${index}`), notes: String(values.get(`competency-notes-${index}`) ?? '').trim()},
    ]));
    void onSave({action: intent, confirmed: intent === 'confirm' && confirmed, fields});
  }

  const text = (name: string) => typeof initial?.[name] === 'string' ? String(initial[name]) : '';
  return <form className="space-y-4 py-3" onSubmit={save} onChange={() => setConfirmed(false)}>
    <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
      <label>Situação da realização<select className={field} name="status" required value={status} onChange={event => setStatus(event.target.value)}>
        <option value="">Selecione</option><option value="held">Realizada</option><option value="not_held">Não realizada / ausência</option>
      </select></label>
      <label>Presença efetiva<select className={field} name="attendance" required defaultValue={initial?.attendance ?? ''}>
        <option value="">Selecione</option><option value="present">Presente</option><option value="absent">Ausente</option>
        <option value="unverified">Não verificada</option>
      </select></label>
      <label>Minutos efetivamente realizados<input className={field} type="number" min={0} max={1440} required name="minutes"
        defaultValue={initial?.minutes ?? ''}/></label>
      {allowTechnology && <label>Tecnologia da mentoria<select className={field} name="technologyId" value={technologyId}
        onChange={event => setTechnologyId(event.target.value)}>
        <option value="">Sem tecnologia vinculada</option>
        {catalog.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select>{technologyError && <span className="text-red-200">Não foi possível carregar o catálogo.</span>}</label>}
      {status === 'not_held' && <label>Motivo do encerramento administrativo
        <textarea className={field} name="closureReason" required maxLength={10000} defaultValue={text('closureReason')}/>
      </label>}
      {status === 'held' && <>
        <p className="text-white/75 sm:col-span-2">Quando faltar informação, escreva “Não observado” ou “Não verificado” no campo correspondente.</p>
        <label>Rota inicial<select className={field} name="route" required defaultValue={initial?.route ?? ''}>
          <option value="">Selecione</option><option>A</option><option>B</option><option>C</option>
          <option value="unobserved">Não observada</option>
        </select></label>
        <label>Recomendação<select className={field} name="recommendation" required value={recommendation}
          onChange={event => setRecommendation(event.target.value)}>
          <option value="">Selecione</option><option value="progression">Progressão</option>
          <option value="consolidation">Consolidação</option><option value="expansion">Expansão</option>
        </select></label>
        <label>Conclusão pedagógica<select key={recommendation === 'consolidation' ? 'consolidation' : 'outcome'}
          className={field} name="achieved" required
          defaultValue={recommendation === 'consolidation' ? 'false' : initial?.achieved === undefined ? '' : String(initial.achieved)}>
          <option value="">Selecione</option><option value="false">Ainda não concluído pedagogicamente</option>
          {recommendation !== 'consolidation' && <option value="true">Conclusão pedagógica confirmada</option>}
        </select></label>
        {Object.entries(narrative).map(([key,label]) => <label key={key}>{label}
          <textarea className={field} name={key} required maxLength={10000} defaultValue={text(key)}/>
        </label>)}
        <section className="space-y-3 sm:col-span-2">
          <h3 className="font-semibold">Evidências por competência</h3>
          {competencies.length === 0 && <p>O roteiro vinculado não contém competências cadastradas.</p>}
          {competencies.map((name,index) => <fieldset key={name} className="space-y-2 rounded-xl border border-white/15 p-3">
            <legend>{name}</legend>
            <label>Nível<select className={field} name={`competency-level-${index}`} required defaultValue={initial?.competencies?.[name]?.level ?? ''}>
              <option value="">Selecione</option>
              {Object.entries(levels).map(([value,label]) => <option key={value} value={value}>{label}</option>)}
            </select></label>
            <label>Observações e evidências<textarea className={field} name={`competency-notes-${index}`} required maxLength={10000}
              defaultValue={initial?.competencies?.[name]?.notes ?? ''}/></label>
          </fieldset>)}
        </section>
      </>}
      <label>Feedback ao aluno<textarea className={field} name="feedback" maxLength={10000} defaultValue={text('feedback')}/></label>
      <label>Orientações ao aluno<textarea className={field} name="nextSteps" maxLength={10000} defaultValue={text('nextSteps')}/></label>
      {correction && <label>Justificativa da correção<textarea className={field} name="correctionReason" required maxLength={10000}
        defaultValue={text('correctionReason')}/></label>}
    </fieldset>
    <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} disabled={busy}
      onChange={event => { event.stopPropagation(); setConfirmed(event.target.checked); }}/>
      Revisei a ficha e confirmo o encerramento desta sessão.
    </label>
    <div className="flex flex-wrap gap-2">
      <button className={action} value="draft" formNoValidate disabled={busy}>Salvar rascunho</button>
      <button className={action} value="confirm" disabled={busy || !confirmed}>
        {status === 'not_held' ? 'Encerrar administrativamente' : correction ? 'Confirmar correção' : 'Concluir encontro'}
      </button>
    </div>
  </form>;
}

export function ConfirmedPedagogicalRecord({confirmation, previous}: {
  confirmation: Confirmation; previous?: boolean;
}) {
  const {fields, confirmedAt} = confirmation;
  const labels = {...narrative, closureReason:'Motivo do encerramento', correctionReason:'Justificativa da correção',
    feedback:'Feedback ao aluno', nextSteps:'Orientações ao aluno'};
  const attendance = {present:'Presente', absent:'Ausente', unverified:'Não verificada'};
  const recommendations = {progression:'Progressão', consolidation:'Consolidação', expansion:'Expansão'};
  return <details className="rounded-lg border border-white/15 p-3">
    <summary>{previous ? 'Versão anterior' : 'Última ficha confirmada'} · {new Date(confirmedAt).toLocaleString('pt-BR')}</summary>
    <dl className="mt-3 space-y-2 break-words">
      <div><dt>Situação</dt><dd>{fields.status === 'held' ? 'Realizada' : 'Encerramento administrativo'} · {fields.minutes ?? 0} min</dd></div>
      <div><dt>Presença</dt><dd>{attendance[fields.attendance as keyof typeof attendance] || 'Não verificada'}</dd></div>
      {confirmation.technology && <div><dt>Tecnologia</dt><dd>{confirmation.technology.name}</dd></div>}
      {fields.status === 'held' && <>
        <div><dt>Rota inicial</dt><dd>{fields.route === 'unobserved' ? 'Não observada' : fields.route}</dd></div>
        <div><dt>Recomendação</dt><dd>{recommendations[fields.recommendation as keyof typeof recommendations]}</dd></div>
        <div><dt>Conclusão pedagógica</dt><dd>{fields.achieved ? 'Confirmada' : 'Não confirmada'}</dd></div>
      </>}
      {Object.entries(labels).map(([key,label]) => typeof fields[key] === 'string' && fields[key]
        ? <div key={key}><dt>{label}</dt><dd className="whitespace-pre-wrap">{String(fields[key])}</dd></div> : null)}
      {Object.entries(fields.competencies ?? {}).map(([name, evidence]) =>
        <div key={name}><dt>{name}</dt><dd>{levels[evidence.level as keyof typeof levels]} · {evidence.notes}</dd></div>)}
    </dl>
  </details>;
}
