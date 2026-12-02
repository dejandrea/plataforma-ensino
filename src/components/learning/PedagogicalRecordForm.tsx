import {useEffect, useState, type FormEvent} from 'react';
import {supabase} from '../../lib/supabaseClient';

export type Confirmation = {fields: PedagogicalRecord; confirmedAt?: string; technology?: {id: string; name: string}};

export type PedagogicalRecord = {
  status?: string;
  attendance?: string;
  minutes?: number;
  achieved?: boolean;
  route?: string;
  technologyId?: string;
  recommendation?: string;
  competencies?: Record<string, string | {level: string; notes: string}>;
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

const outcomes = {held:'Realizado', absent:'Aluno ausente', cancelled:'Cancelado'};
const knowledge = {not_demonstrated:'Não demonstrados', partial:'Parcialmente demonstrados',
  adequate:'Adequados', above_expected:'Acima do esperado', unverified:'Não verificados'};
const routes = {A:'A — Descoberta orientada', B:'B — Consolidação direcionada', C:'C — Aplicação e expansão',
  combined:'Combinação de rotas', not_applicable:'Não se aplica'};
const missions = {completed:'Concluída', partial:'Parcialmente concluída',
  not_completed:'Não concluída', not_applicable:'Não se aplica'};
const autonomy = {constant_support:'Necessitou de apoio constante', occasional_support:'Necessitou de apoio pontual',
  independent:'Realizou com autonomia', initiative:'Demonstrou iniciativa além do solicitado', unobserved:'Não observada'};
const difficulties = {concepts:'Compreensão dos conceitos', logic:'Raciocínio lógico', syntax:'Sintaxe e implementação',
  interpretation:'Interpretação do problema', debugging:'Identificação e correção de erros', tools:'Uso das ferramentas',
  none:'Nenhuma dificuldade relevante', unobserved:'Não observado'};
const interventions = {concept_review:'Revisão conceitual', demonstration:'Demonstração prática',
  guiding_questions:'Perguntas orientadoras', testing_debugging:'Teste e investigação de erros', practice:'Prática adicional',
  none:'Nenhuma intervenção necessária', unobserved:'Não observado'};
const recommendations = {progression:'Progressão', consolidation:'Consolidação', expansion:'Expansão'};
const durations = {'30':'30 min','45':'45 min','60':'60 min','90':'90 min',other:'Outra duração'};
const compactLevels = {not_met:'N',minimum:'M',expected:'E',extended:'A',unobserved:'Não observado'};
const chip = 'inline-flex cursor-pointer items-center gap-2 rounded-lg border border-white/15 px-2.5 py-1.5 has-[:checked]:border-brand-lavender has-[:checked]:bg-white/15 focus-within:ring-2 focus-within:ring-brand-lavender';

function Choices({name, label, options, value, onChange}: {
  name: string; label: string; options: Record<string,string>; value?: string;
  onChange?: (value:string) => void;
}) {
  return <fieldset className="min-w-0">
    <legend className="mb-1 font-semibold">{label}</legend>
    <div className="flex flex-wrap gap-1.5">{Object.entries(options).map(([key,text]) =>
      <label className={chip} key={key}>
        <input className="sr-only" type="radio" name={name} value={key} required
          checked={onChange ? value === key : undefined} defaultChecked={onChange ? undefined : value === key}
          onChange={onChange ? () => onChange(key) : undefined}/>
        {text}
      </label>)}</div>
  </fieldset>;
}

function MultipleChoices({name, label, options, initial}: {
  name: string; label: string; options: Record<string,string>; initial: unknown;
}) {
  const [selected,setSelected] = useState<string[]>(Array.isArray(initial) ? initial : []);
  function toggle(key: string, checked: boolean) {
    setSelected(current => {
      if (!checked) return current.filter(item => item !== key);
      return key === 'none' || key === 'unobserved'
        ? [key] : [...current.filter(item => item !== 'none' && item !== 'unobserved'),key];
    });
  }
  return <fieldset className="min-w-0">
    <legend className="mb-1 font-semibold">{label}</legend>
    <div className="flex flex-wrap gap-1.5">{Object.entries(options).map(([key,text]) =>
      <label className={chip} key={key}>
        <input type="checkbox" name={name} value={key} checked={selected.includes(key)}
          onChange={event => toggle(key,event.target.checked)}/>{text}
      </label>)}</div>
  </fieldset>;
}

export function PedagogicalRecordForm({initial, competencies, correction, busy, cancelled = false,
  allowTechnology = false, historicalTechnology, onSave}: {
  initial?: PedagogicalRecord; competencies: string[]; correction: boolean; busy: boolean; cancelled?: boolean;
  allowTechnology?: boolean; historicalTechnology?: {id: string; name: string};
  onSave: (record: object) => Promise<void>;
}) {
  const compact = initial?.format === 'compact_v1' ? initial : undefined;
  const [status,setStatus] = useState(cancelled ? (compact?.status === 'cancelled' ? 'cancelled' : '')
    : compact?.status ?? (initial?.status === 'held' ? 'held' : initial?.attendance === 'absent' ? 'absent' : ''));
  const [duration,setDuration] = useState(initial?.minutes && initial.minutes > 0
    ? String(initial.minutes) in durations ? String(initial.minutes) : 'other' : '');
  const [recommendation,setRecommendation] = useState(compact?.recommendation ?? '');
  const [confirmed,setConfirmed] = useState(false);
  const [technologyId,setTechnologyId] = useState(compact ? compact.technologyId ?? '' : initial?.technologyId ?? historicalTechnology?.id ?? '');
  const [technologies,setTechnologies] = useState<{id:string;name:string}[]>([]);
  const [technologyError,setTechnologyError] = useState(false);
  const [error,setError] = useState('');
  useEffect(() => {
    if (!allowTechnology || status !== 'held') return;
    let active = true;
    void supabase.from('technologies').select('id,name').order('name').then(({data,error}) => {
      if (!active) return;
      setTechnologyError(!!error);
      setTechnologies(data ?? []);
    });
    return () => { active = false; };
  }, [allowTechnology,status]);
  const catalog = historicalTechnology && !technologies.some(item => item.id === historicalTechnology.id)
    ? [...technologies,historicalTechnology] : technologies;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const intent = submitter?.value === 'confirm' ? 'confirm' : 'draft';
    if (intent === 'confirm' && !confirmed) return;
    setError('');
    const values = new FormData(event.currentTarget);
    const fields: Record<string,unknown> = {format:'compact_v1'};
    for (const key of ['status','priorKnowledge','route','missionStatus','autonomy','recommendation','privateNotes','correctionReason']) {
      const value = values.get(key);
      if (typeof value === 'string' && value.trim()) fields[key] = value.trim();
    }
    if (status === 'held') {
      const minutes = duration === 'other' ? values.get('customDuration') : duration;
      if (minutes) {
        const number = Number(minutes);
        if (!Number.isInteger(number) || number < 1 || number > 1440) {
          setError('Informe uma duração entre 1 e 1.440 minutos.');
          return;
        }
        fields.minutes = number;
      }
      const achieved = values.get('achieved');
      if (achieved !== null) fields.achieved = achieved === 'true';
      if (recommendation === 'consolidation') fields.achieved = false;
      fields.difficulties = values.getAll('difficulties');
      fields.interventions = values.getAll('interventions');
      if (intent === 'confirm' && (!values.has('difficulties') || !values.has('interventions'))) {
        setError('Selecione as dificuldades e intervenções ou marque “Não observado”.');
        return;
      }
      fields.competencies = Object.fromEntries(competencies.flatMap((name,index) => {
        const value = values.get(`competency-${index}`);
        return value ? [[name,value]] : [];
      }));
      if (allowTechnology && technologyId) fields.technologyId = technologyId;
    }
    void onSave({action:intent,confirmed:intent === 'confirm' && confirmed,fields});
  }

  const saved = (key:string) => typeof compact?.[key] === 'string' ? String(compact[key]) : undefined;
  return <form className="space-y-3 py-3" onSubmit={save} onChange={() => {setConfirmed(false);setError('');}}>
    <fieldset disabled={busy} className="grid gap-3 md:grid-cols-2">
      <Choices name="status" label="Realização do encontro" options={cancelled ? {cancelled:outcomes.cancelled} : outcomes}
        value={status} onChange={setStatus}/>
      <fieldset disabled={status !== 'held'} className={status === 'held' ? 'contents' : 'hidden'}>
        <div>
          <Choices name="duration" label="Duração efetiva" options={durations} value={duration} onChange={setDuration}/>
          {duration === 'other' && <label className="mt-2 block max-w-48">Minutos efetivamente realizados
            <input type="number" min={1} max={1440} required name="customDuration" className={field}
              defaultValue={initial?.minutes && !(String(initial.minutes) in durations) ? initial.minutes : undefined}/>
          </label>}
        </div>
        <Choices name="priorKnowledge" label="Conhecimentos prévios" options={knowledge} value={saved('priorKnowledge')}/>
        <Choices name="route" label="Rota utilizada" options={routes} value={saved('route')}/>
        <Choices name="missionStatus" label="Situação da missão" options={missions} value={saved('missionStatus')}/>
        <Choices name="autonomy" label="Autonomia demonstrada" options={autonomy} value={saved('autonomy')}/>
        <MultipleChoices name="difficulties" label="Dificuldades identificadas" options={difficulties} initial={compact?.difficulties}/>
        <MultipleChoices name="interventions" label="Intervenções realizadas" options={interventions} initial={compact?.interventions}/>
        {competencies.length > 0 && <section className="space-y-2 rounded-lg border border-white/15 p-3 md:col-span-2">
          <h3 className="font-semibold">Evidências por competência</h3>
          <p className="text-white/75">N — Não atingido · M — Mínimo · E — Esperado · A — Ampliado</p>
          {competencies.map((name,index) => {
            const level = compact?.competencies?.[name];
            return <Choices key={name} name={`competency-${index}`} label={name} options={compactLevels}
              value={typeof level === 'string' ? level : undefined}/>;
          })}
        </section>}
        <Choices name="recommendation" label="Continuidade pedagógica" options={recommendations}
          value={recommendation} onChange={setRecommendation}/>
        {recommendation === 'consolidation' && <p className="self-center text-white/75">A consolidação registra a carga horária e mantém o encontro em aberto pedagogicamente.</p>}
        {recommendation && recommendation !== 'consolidation' && <Choices key={recommendation} name="achieved" label="Conclusão pedagógica"
          options={{true:'Confirmar conclusão',false:'Ainda não concluir'}} value={compact?.recommendation === recommendation && typeof compact.achieved === 'boolean' ? String(compact.achieved) : undefined}/>}
        {allowTechnology && <label>Tecnologia da mentoria<select className={field} value={technologyId}
          onChange={event => setTechnologyId(event.target.value)}>
          <option value="">Sem tecnologia vinculada</option>
          {catalog.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>{technologyError && <span className="text-red-200">Não foi possível carregar o catálogo.</span>}</label>}
      </fieldset>
      {status && status !== 'held' && <p className="self-center text-white/75">0 minutos contabilizados.</p>}
      <label className="md:col-span-2">Observações pedagógicas privadas <span className="text-white/70">(opcional)</span>
        <textarea className={field} name="privateNotes" rows={2} maxLength={10000} defaultValue={saved('privateNotes')}/>
      </label>
      {correction && <label className="md:col-span-2">Justificativa da correção
        <input className={field} name="correctionReason" required maxLength={10000} defaultValue={saved('correctionReason')}/>
      </label>}
    </fieldset>
    {error && <p role="alert" className="text-red-200">{error}</p>}
    <label className="flex items-start gap-2"><input type="checkbox" checked={confirmed} disabled={busy}
      onChange={event => {event.stopPropagation();setConfirmed(event.target.checked);}}/>
      Revisei as informações e confirmo o encerramento desta sessão.
    </label>
    <div className="flex flex-wrap gap-2">
      <button className={action} value="draft" formNoValidate disabled={busy}>Salvar rascunho</button>
      <button className={action} value="confirm" disabled={busy || !confirmed}>
        {correction ? 'Confirmar correção' : status === 'held' ? 'Concluir encontro' : 'Confirmar registro'}
      </button>
    </div>
  </form>;
}

export function ConfirmedPedagogicalRecord({confirmation, previous, title}: {
  confirmation: Confirmation; previous?: boolean; title?: string;
}) {
  const {fields, confirmedAt} = confirmation;
  const compact = fields.format === 'compact_v1';
  const labels = {...narrative, closureReason:'Motivo do encerramento', correctionReason:'Justificativa da correção',
    feedback:'Feedback ao aluno', nextSteps:'Orientações ao aluno'};
  const attendance = {present:'Presente', absent:'Ausente', unverified:'Não verificada'};
  const recommendations = {progression:'Progressão', consolidation:'Consolidação', expansion:'Expansão'};
  return <details className="rounded-lg border border-white/15 p-3">
    <summary>{title ?? (previous ? 'Versão anterior' : 'Última ficha confirmada')}{confirmedAt && ` · ${new Date(confirmedAt).toLocaleString('pt-BR')}`}</summary>
    <dl className="mt-3 space-y-2 break-words">
      <div><dt>Situação</dt><dd>{compact ? outcomes[fields.status as keyof typeof outcomes] || 'Não preenchida' : fields.status === 'held' ? 'Realizada' : fields.status === 'not_held' ? 'Encerramento administrativo' : 'Não preenchida'}{typeof fields.minutes === 'number' ? ` · ${fields.minutes} min` : compact && fields.status !== 'held' && fields.status ? ' · 0 min' : ''}</dd></div>
      {!compact && <div><dt>Presença</dt><dd>{attendance[fields.attendance as keyof typeof attendance] || 'Não verificada'}</dd></div>}
      {confirmation.technology && <div><dt>Tecnologia</dt><dd>{confirmation.technology.name}</dd></div>}
      {fields.status === 'held' && <>
        <div><dt>Rota inicial</dt><dd>{compact ? routes[fields.route as keyof typeof routes] : fields.route === 'unobserved' ? 'Não observada' : fields.route}</dd></div>
        <div><dt>Recomendação</dt><dd>{recommendations[fields.recommendation as keyof typeof recommendations]}</dd></div>
        <div><dt>Conclusão pedagógica</dt><dd>{fields.achieved ? 'Confirmada' : 'Não confirmada'}</dd></div>
      </>}
      {Object.entries(labels).map(([key,label]) => typeof fields[key] === 'string' && fields[key] && (!compact || ['privateNotes','correctionReason'].includes(key))
        ? <div key={key}><dt>{label}</dt><dd className="whitespace-pre-wrap">{String(fields[key])}</dd></div> : null)}
      {compact && fields.status === 'held' && <>
        <div><dt>Conhecimentos prévios</dt><dd>{knowledge[fields.priorKnowledge as keyof typeof knowledge]}</dd></div>
        <div><dt>Situação da missão</dt><dd>{missions[fields.missionStatus as keyof typeof missions]}</dd></div>
        <div><dt>Autonomia</dt><dd>{autonomy[fields.autonomy as keyof typeof autonomy]}</dd></div>
        <div><dt>Dificuldades</dt><dd>{((fields.difficulties ?? []) as (keyof typeof difficulties)[]).map(key => difficulties[key]).join(' · ')}</dd></div>
        <div><dt>Intervenções</dt><dd>{((fields.interventions ?? []) as (keyof typeof interventions)[]).map(key => interventions[key]).join(' · ')}</dd></div>
      </>}
      {Object.entries(fields.competencies ?? {}).map(([name, evidence]) =>
        <div key={name}><dt>{name}</dt><dd>{typeof evidence === 'string' ? levels[evidence as keyof typeof levels] : <>{levels[evidence.level as keyof typeof levels]} · {evidence.notes}</>}</dd></div>)}
    </dl>
  </details>;
}
