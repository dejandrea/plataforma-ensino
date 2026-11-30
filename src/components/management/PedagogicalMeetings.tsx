import Ajv from 'ajv';
import {useEffect, useId, useState, type FormEvent} from 'react';
import schema from '../../contracts/pedagogical-meetings.v1.schema.json';
import example from '../../contracts/examples/pedagogical-meetings.v1.json';
import instructions from '../../contracts/pedagogical-meetings.v1.md?raw';
import {downloadMatrixFile} from '../../lib/curriculumMatrix';
import {supabase} from '../../lib/supabaseClient';

type Meeting = {id?: string; code: string; title?: string; durationMinutes?: number} & Record<string, unknown>;
type Document = {schemaVersion: 1; courseId: string; meetings: Meeting[]};
type Change = {
  code: string;
  action: 'create' | 'complement' | 'update' | 'unchanged' | 'conflict';
  issue?: string;
  before: Meeting | null;
  after: Meeting;
};
type Report = {rows: Change[]; token: string};

const check = new Ajv().compile(schema);
const actions = {create: 'Criação', complement: 'Complemento', update: 'Atualização', unchanged: 'Sem alteração', conflict: 'Conflito'};
const field = 'block w-full min-w-0 rounded-lg bg-gray-900 p-2 ring-1 ring-white/15';
const basicText = {code: 'Código pedagógico', title: 'Título', planVersion: 'Versão do plano'};
const detailsText = {
  moduleId: 'UUID do módulo', submoduleId: 'UUID do submódulo',
  raeUrl: 'Link do RAE', planUrl: 'Link do plano de aula',
};
const longText = {description: 'Descrição', mission: 'Missão principal', planSnapshot: 'Cópia do plano'};
const lists = {
  objectives: 'Objetivos', competencies: 'Competências', lessonIds: 'UUIDs das aulas relacionadas',
  prerequisites: 'Pré-requisitos', completionCriteria: 'Critérios de conclusão',
};
const button = 'rounded-xl bg-gray-900 px-3 py-2 ring-1 ring-white/20 disabled:opacity-50';

async function rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const {data, error} = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

const exportCourse = (courseId: string) =>
  rpc<Document>('export_pedagogical_meetings', {p_course: courseId});

type Material = {title: string; url: string; kind: string};
const materialKinds = {
  'starter-code': 'Código inicial', 'final-code': 'Código final', support: 'Apoio',
  exercise: 'Exercício', mission: 'Missão', presentation: 'Apresentação', other: 'Outro',
};

function MaterialEditor({title, materials, onChange}: {
  title: string;
  materials: Material[];
  onChange: (materials: Material[]) => void;
}) {
  function update(index: number, change: Partial<Material>) {
    onChange(materials.map((item, position) => position === index ? {...item, ...change} : item));
  }
  return <fieldset className="space-y-2">
    <legend className="font-semibold">{title}</legend>
    {materials.map((material, index) => <div key={index} className="grid min-w-0 gap-2 sm:grid-cols-2">
      <label>Título do material<input className={field} maxLength={300} required value={material.title}
        onChange={event => update(index, {title: event.target.value})}/></label>
      <label>Link HTTPS<input className={field} type="url" required value={material.url}
        onChange={event => update(index, {url: event.target.value})}/></label>
      <label>Categoria<select className={field} value={material.kind} onChange={event => update(index, {kind: event.target.value})}>
        {Object.entries(materialKinds).map(([key, value]) => <option key={key} value={key}>{value}</option>)}
      </select></label>
      <button type="button" className={button + ' self-end'} onClick={() => onChange(materials.filter((_, position) => position !== index))}>
        Remover material
      </button>
    </div>)}
    <button type="button" className={button} onClick={() => onChange([...materials, {title: '', url: '', kind: 'support'}])}>
      Adicionar material
    </button>
  </fieldset>;
}

function MeetingEditor({meeting, onStage, onClose}: {
  meeting: Meeting;
  onStage: (meeting: Meeting) => void;
  onClose: () => void;
}) {
  const [teacherMaterials, setTeacherMaterials] = useState<Material[]>((meeting.teacherMaterials as Material[] | undefined) ?? []);
  const [studentMaterials, setStudentMaterials] = useState<Material[]>((meeting.studentMaterials as Material[] | undefined) ?? []);
  const text = (key: string) => String(meeting[key] ?? '');
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const read = (key: string) => String(values.get(key) ?? '').trim();
    const next = {...meeting, code: read('code'), title: read('title'), planVersion: read('planVersion'),
      orderIndex: Number(read('orderIndex')), durationMinutes: Number(read('durationMinutes')),
      kind: read('kind'), available: values.has('available'), required: values.has('required')};
    const fields: Record<string, unknown> = {};
    for (const key of Object.keys({...detailsText, ...longText})) {
      const value = read(key);
      if (value || key in meeting) fields[key] = value || null;
    }
    for (const key of Object.keys(lists)) {
      const value = read(key);
      if (value || key in meeting) fields[key] = value ? value.split(/\r?\n/).map(item => item.trim()).filter(Boolean) : [];
    }
    onStage({...next, ...fields, teacherMaterials, studentMaterials});
  };
  return <form className="space-y-3 rounded-xl border border-white/15 p-3" onSubmit={submit}>
    <div className="grid gap-3 sm:grid-cols-2">
      {Object.entries(basicText).map(([key, label]) =>
        <label key={key}>{label}
          <input className={field} name={key} required defaultValue={text(key)} readOnly={key === 'code' && !!meeting.id}/>
        </label>)}
      <label>Ordem curricular<input className={field} name="orderIndex" type="number" min={1} max={1000000} required defaultValue={text('orderIndex')}/></label>
      <label>Duração prevista em minutos<input className={field} name="durationMinutes" type="number" min={1} max={1440} required defaultValue={text('durationMinutes')}/></label>
      <label>Tipo de encontro<select className={field} name="kind" defaultValue={text('kind')}>
        <option value="progression">Progressão curricular</option>
        <option value="consolidation">Consolidação</option>
        <option value="expansion">Expansão</option>
      </select></label>
      <label><input type="checkbox" name="required" defaultChecked={meeting.required === true}/> Obrigatório</label>
      <label><input type="checkbox" name="available" defaultChecked={meeting.available === true}/> Disponível na agenda</label>
    </div>
    <details>
      <summary>Currículo, objetivos e plano docente</summary>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {Object.entries(detailsText).map(([key, label]) =>
          <label key={key}>{label}<input name={key} className={field} defaultValue={text(key)}/></label>)}
        {Object.entries(longText).map(([key, label]) =>
          <label key={key}>{label}<textarea name={key} className={field} defaultValue={text(key)}/></label>)}
        {Object.entries(lists).map(([key, label]) =>
          <label key={key}>{label} · um por linha
            <textarea name={key} className={field} defaultValue={Array.isArray(meeting[key]) ? meeting[key].join('\n') : ''}/>
          </label>)}
      </div>
    </details>
    <details>
      <summary>Materiais</summary>
      <div className="mt-2 space-y-3">
        <MaterialEditor title="Materiais exclusivos da professora" materials={teacherMaterials} onChange={setTeacherMaterials}/>
        <MaterialEditor title="Materiais do aluno" materials={studentMaterials} onChange={setStudentMaterials}/>
      </div>
    </details>
    <div className="flex flex-wrap gap-2">
      <button className={button}>Preparar revisão</button>
      <button className={button} type="button" onClick={onClose}>Fechar formulário</button>
    </div>
  </form>;
}

export function PedagogicalMeetings({courseId}: {courseId: string}) {
  const inputId = useId();
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [draft, setDraft] = useState<Meeting>();
  const [content, setContent] = useState('');
  const [mode, setMode] = useState('update');
  const [preview, setPreview] = useState<{document: Document; report: Report}>();
  const [approved, setApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<Change[]>();

  useEffect(() => {
    let active = true;
    exportCourse(courseId).then(result => {
      if (active) setMeetings(result.meetings);
    }).catch((reason: Error) => {
      if (active) setError(reason.message);
    });
    return () => { active = false; };
  }, [courseId]);

  function invalidate() {
    setPreview(undefined);
    setApproved(false);
    setSaved(undefined);
  }

  async function run(action: () => Promise<void>) {
    setError('');
    setBusy(true);
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Falha ao processar os encontros.');
    } finally {
      setBusy(false);
    }
  }

  function stage(meeting: Meeting) {
    setDraft(undefined);
    invalidate();
    setMode('update');
    setContent(JSON.stringify({schemaVersion: 1, courseId, meetings: [meeting]}, null, 2));
  }

  return (
    <details className="space-y-4 rounded-3xl bg-surface p-5 text-sm ring-1 ring-white/10" onToggle={event => {
      if (event.currentTarget.open && !content) {
        setContent(JSON.stringify({schemaVersion: 1, courseId, meetings: []}, null, 2));
      }
    }}>
      <summary className="cursor-pointer font-bold text-brand-ice">Encontros Pedagógicos</summary>
      {error && <p role="alert" className="text-red-200">{error}</p>}
      <ul className="space-y-2">
        {meetings.map(meeting => (
          <li key={meeting.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>{meeting.title} · {meeting.durationMinutes} min</span>
            <button type="button" className={button} disabled={busy} onClick={() => setDraft(meeting)}>Editar</button>
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy} onClick={() => setDraft({
          ...example.meetings[0], code: '', title: '', orderIndex: meetings.length + 1,
          mission: '', objectives: [], planSnapshot: undefined, available: false,
        })}>Novo encontro</button>
        <button type="button" className={button} disabled={busy} onClick={() => void run(async () => {
          downloadMatrixFile(await exportCourse(courseId), 'encontros-pedagogicos.json');
        })}>Exportar JSON</button>
        <button type="button" className={button} onClick={() => downloadMatrixFile({...example, courseId}, 'modelo-encontros.json')}>Modelo JSON</button>
        <button type="button" className={button} onClick={() => downloadMatrixFile(schema, 'pedagogical-meetings.v1.schema.json')}>JSON Schema</button>
        <button type="button" className={button} onClick={() => downloadMatrixFile(instructions, 'pedagogical-meetings.v1.md')}>Instruções</button>
      </div>
      {draft && <MeetingEditor key={draft.id ?? 'new'} meeting={draft} onStage={stage} onClose={() => setDraft(undefined)}/>}
      <p>Configure no Google Drive as permissões de cada documento para o público correspondente.</p>
      <label className="block">Importar arquivo JSON
        <input type="file" accept=".json,application/json" disabled={busy} className="block max-w-full" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          invalidate();
          void run(async () => {
            if (file.size > 1_000_000) throw new Error('Selecione um arquivo de até 1 MB.');
            setContent((await file.text()).replace(/^\uFEFF/, ''));
          });
        }}/>
      </label>
      <label htmlFor={inputId}>Planejamento em JSON</label>
      <textarea id={inputId} className="block w-full rounded-xl bg-gray-900 p-3 font-mono" rows={10}
        spellCheck={false} value={content} disabled={busy} onChange={event => {
          invalidate();
          setContent(event.target.value);
        }}/>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Modo de importação" className={button} disabled={busy} value={mode} onChange={event => {
          invalidate();
          setMode(event.target.value);
        }}>
          <option value="update">Criar ou atualizar</option>
          <option value="complement">Criar ou complementar</option>
        </select>
        <button type="button" className={button} disabled={busy || !content} onClick={() => void run(async () => {
          invalidate();
          if (new TextEncoder().encode(content).length > 1_000_000) throw new Error('O JSON deve ter até 1 MB.');
          const raw: unknown = JSON.parse(content);
          if (!check(raw)) throw new Error('JSON incompatível com o schema. ' + new Ajv().errorsText(check.errors));
          const document = raw as Document;
          if (document.courseId !== courseId) throw new Error('O arquivo pertence a outro curso.');
          const report = await rpc<Report>('preview_pedagogical_meetings', {p_mode: mode, p_document: document});
          setPreview({document, report});
        })}>Validar e revisar</button>
      </div>
      {preview && <div className="space-y-2">
        {preview.report.rows.map((row, index) => <details key={index}>
          <summary>{row.code} · {actions[row.action]} {row.issue && '· ' + row.issue}</summary>
          {row.before && <pre className="overflow-auto">Antes {JSON.stringify(row.before, null, 2)}</pre>}
          <pre className="overflow-auto">Depois {JSON.stringify(row.after, null, 2)}</pre>
        </details>)}
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={approved} disabled={busy} onChange={event => setApproved(event.target.checked)}/>
          Revisei e autorizo as operações acima
        </label>
        <button type="button" className={button} disabled={busy || !approved || preview.report.rows.some(row => row.issue)}
          onClick={() => void run(async () => {
            const {document, report} = preview;
            setPreview(undefined);
            setApproved(false);
            const result = await rpc<Report>('confirm_pedagogical_meetings', {
              p_mode: mode, p_document: document, p_token: report.token, p_confirmed: true,
            });
            setSaved(result.rows);
            setMeetings((await exportCourse(courseId)).meetings);
          })}>Confirmar importação</button>
      </div>}
      {saved && <div role="status">
        <p>Importação concluída</p>
        <ul>{saved.map(row => <li key={row.code}>{row.code} · {actions[row.action]}</li>)}</ul>
      </div>}
    </details>
  );
}
