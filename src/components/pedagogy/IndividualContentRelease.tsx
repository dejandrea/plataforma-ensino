import {useEffect, useId, useState} from 'react';
import {supabase} from '../../lib/supabaseClient';
import {pedagogyField} from './PedagogyShared';

type Mode = 'free' | 'controlled';
type Unit = {id: string; title: string; published: number; planned: number; completed: number;
  accessible: boolean};
type Config = {
  mode: Mode; legacy: boolean; submodules: string[]; blockedModules: string[]; token: string;
  modules: {id: string; title: string; children: Unit[]}[];
};

async function rpc(name: string, args: Record<string, unknown>) {
  const {data, error} = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as Config;
}

export function IndividualContentRelease({studentId, courseId}: {studentId: string; courseId: string}) {
  const heading = useId();
  const [original, setOriginal] = useState<Config>();
  const [mode, setMode] = useState<Mode>('free');
  const [selected, setSelected] = useState<string[]>([]);
  const [blocked, setBlocked] = useState<string[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [retry, setRetry] = useState(0);
  const [opened, setOpened] = useState(false);

  useEffect(() => {
    if (!opened) return;
    let active = true;
    rpc('individual_release_state', {p_student: studentId, p_course: courseId}).then(result => {
      if (!active) return;
      setOriginal(result);
      setMode(result.mode);
      setSelected(result.submodules);
      setBlocked(result.blockedModules);
    }).catch(reason => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [studentId, courseId, retry, opened]);

  const change = (callback: () => void) => {
    callback();
    setSaved(false);
    setConfirmed(false);
  };

  const include = (ids: string[]) => {
    setSelected(current => [...new Set([...current, ...ids])]);
  };

  const allowed = (moduleId: string, unit: Unit) => {
    if (mode === 'free') return unit.published;
    if (blocked.includes(moduleId) || !selected.includes(unit.id)) return 0;
    return unit.published;
  };
  const preview = original?.modules.flatMap(module =>
    module.children.map(unit => ({...unit, next: allowed(module.id, unit)}))) ?? [];
  const reduction = mode === 'controlled' && (original?.mode !== 'controlled' || preview.some(unit =>
    unit.accessible && unit.next < unit.published));
  const total = preview.reduce((sum, unit) => sum + unit.next, 0);

  async function save() {
    if (!original) return;
    setPending(true);
    setError('');
    setSaved(false);
    try {
      const result = await rpc('save_individual_release', {
        p_student: studentId, p_course: courseId, p_mode: mode, p_submodules: selected,
        p_blocked_modules: blocked,
        p_token: original.token, p_confirm_reduction: confirmed,
      });
      setOriginal(result);
      setConfirmed(false);
      setSaved(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Não foi possível salvar a liberação.');
    } finally {
      setPending(false);
    }
  }

  return <details className="space-y-4 rounded-3xl bg-surface p-5 text-white ring-1 ring-white/10" onToggle={event => {
    if (event.currentTarget.open) setOpened(true);
  }}>
    <summary id={heading} className="cursor-pointer text-lg font-bold">Liberação de Conteúdo</summary>
    {error && <div role="alert">{error} <button type="button" className="underline" onClick={() => {
      setOriginal(undefined); setError(''); setConfirmed(false); setRetry(value => value + 1);
    }}>Recarregar</button></div>}
    {!original && !error && <p role="status">Carregando matrícula…</p>}
    {saved && <p role="status" className="text-emerald-200">Liberação salva para esta matrícula.</p>}
    {original && <fieldset aria-labelledby={heading} className="space-y-4" disabled={pending}>
      <label className="grid max-w-sm gap-2">Modo de acesso
        <select className={pedagogyField} aria-label="Modo de acesso" value={mode}
          onChange={event => change(() => {
            const next = event.target.value as Mode;
            if (next === 'controlled' && original.legacy && selected.length === 0) {
              include(original.modules.flatMap(module => module.children.filter(unit => unit.accessible).map(unit => unit.id)));
            }
            setMode(next);
          })}>
          <option value="free">Livre</option>
          <option value="controlled">Controlado</option>
        </select>
      </label>
      {original.legacy && mode === 'free' && <p className="text-sm text-white/65">Esta matrícula segue a liberação sequencial atual. Salvar em modo livre libera as aulas publicadas do curso.</p>}
      <p className="text-sm font-semibold">Prévia após salvar · {total} aulas publicadas acessíveis</p>
      {mode === 'controlled' && <p className="text-sm text-white/85">Novas aulas publicadas em submódulos liberados ficam disponíveis automaticamente. Novos submódulos precisam de liberação.</p>}
      {mode === 'controlled' && <div className="flex flex-wrap gap-2">
        <button className="btn-secondary" type="button" onClick={() => change(() => {
          include(preview.map(unit => unit.id));
          setBlocked([]);
        })}>Liberar todos os conteúdos disponíveis</button>
        <button className="btn-secondary" type="button" onClick={() => change(() =>
          setBlocked(original.modules.map(module => module.id)))}>Bloquear todos os conteúdos</button>
      </div>}
      {original.modules.map(module => {
        const isBlocked = blocked.includes(module.id);
        return <details key={module.id} className="space-y-2 rounded-xl border border-white/15 p-3" open>
          <summary className="cursor-pointer font-bold">{module.title} · {module.children.reduce((sum, unit) => sum + allowed(module.id, unit), 0)} liberadas</summary>
          {mode === 'controlled' && <div className="flex flex-wrap gap-3 text-sm">
            <label><input type="checkbox" checked={!isBlocked} onChange={event => change(() =>
              setBlocked(current => event.target.checked ? current.filter(id => id !== module.id) : [...current, module.id]))}/> Módulo habilitado</label>
            <button type="button" className="underline" onClick={() => change(() => {
              include(module.children.map(unit => unit.id));
              setBlocked(current => current.filter(id => id !== module.id));
            })}>Liberar módulo completo</button>
          </div>}
          <ul className="divide-y divide-white/10">
            {module.children.map(unit => <li key={unit.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <div className="min-w-0">
                {mode === 'controlled' ? <label><input type="checkbox" checked={selected.includes(unit.id)}
                  onChange={event => change(() => {
                    if (event.target.checked) include([unit.id]);
                    else setSelected(current => current.filter(id => id !== unit.id));
                  })}/> {unit.title}</label> : <span>{unit.title}</span>}
                <p className="text-xs text-white/65">{allowed(module.id, unit)}/{unit.published} publicadas acessíveis · {unit.completed} concluídas · {unit.planned} em preparação</p>
              </div>
            </li>)}
          </ul>
        </details>;
      })}
      {reduction && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmed}
        onChange={event => setConfirmed(event.target.checked)}/> Revisei a prévia e confirmo a restrição de acesso para esta matrícula.</label>}
      <button type="button" className="btn-primary" disabled={pending || (reduction && !confirmed)}
        onClick={() => void save()}>{pending ? 'Salvando…' : 'Salvar liberação'}</button>
    </fieldset>}
  </details>;
}

export function StudentEnrollmentRelease({studentId, preferredCourse}: {studentId: string; preferredCourse: string}) {
  const [enrollments, setEnrollments] = useState<{id: string; title: string}[]>();
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const [enrollmentRevision, setEnrollmentRevision] = useState(0);
  useEffect(() => {
    let active = true;
    void supabase.from('student_courses').select('course_id,courses(title)').eq('student_id', studentId).then(result => {
      if (!active) return;
      if (result.error) {
        setError('Não foi possível carregar as matrículas.');
        return;
      }
      const rows = result.data as unknown as {course_id: string; courses: {title: string} | null}[];
      setEnrollments(rows.flatMap(row => row.courses ? [{id: row.course_id, title: row.courses.title}] : []));
    });
    return () => { active = false; };
  }, [studentId, enrollmentRevision]);
  const courseId = enrollments?.find(item => item.id === selected)?.id ||
    enrollments?.find(item => item.id === preferredCourse)?.id || enrollments?.[0]?.id;
  return <section className="space-y-3">
    {error && <p role="alert">{error}</p>}
    {enrollments && <CreateEnrollment studentId={studentId} enrolledCourses={enrollments.map(item => item.id)}
      onCreated={id => { setSelected(id); setEnrollmentRevision(revision => revision + 1); }}/>}
    {enrollments?.length === 0 && <p className="text-sm text-white/65">Este aluno ainda não tem matrícula para liberação de conteúdo.</p>}
    {enrollments && enrollments.length > 1 && <label className="grid max-w-xl gap-2 text-sm text-white/70">
      Matrícula para liberação
      <select className={pedagogyField} value={courseId} onChange={event => setSelected(event.target.value)}>
        {enrollments.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
      </select>
    </label>}
    {courseId && <IndividualContentRelease key={courseId} studentId={studentId} courseId={courseId}/>}
  </section>;
}

function CreateEnrollment({studentId, enrolledCourses, onCreated}: {
  studentId: string; enrolledCourses: string[]; onCreated: (courseId: string) => void;
}) {
  const [courses, setCourses] = useState<{id: string; title: string}[]>();
  const [course, setCourse] = useState('');
  const [mode, setMode] = useState<Mode>('controlled');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    let active = true;
    async function loadCourses() {
      const {data: {user}} = await supabase.auth.getUser();
      if (!user || !active) return;
      const {data: profile} = await supabase.from('profiles').select('role,is_active').eq('id', user.id).maybeSingle();
      if (!active || !profile?.is_active || profile.role !== 'admin') return;
      const result = await supabase.from('courses').select('id,title').eq('is_active', true).order('title');
      if (!active) return;
      if (result.error) setError('Não foi possível carregar os cursos disponíveis para matrícula.');
      else setCourses(result.data);
    }
    void loadCourses();
    return () => { active = false; };
  }, []);
  const availableCourses = courses?.filter(item => !enrolledCourses.includes(item.id)) ?? [];

  async function createEnrollment() {
    if (pending || !availableCourses.some(item => item.id === course)) return;
    setPending(true);
    setError('');
    setSaved(false);
    try {
      const {error: enrollmentError} = await supabase.rpc('create_student_course_enrollment', {
        p_student: studentId, p_course: course, p_mode: mode,
      });
      if (enrollmentError) throw enrollmentError;
      onCreated(course);
      setCourse('');
      setMode('controlled');
      setSaved(true);
    } catch (failure) {
      setError(failure && typeof failure === 'object' && 'message' in failure
        ? String(failure.message) : 'Não foi possível criar a matrícula.');
    } finally {
      setPending(false);
    }
  }

  return <>
    {availableCourses.length > 0 && <details className="rounded-3xl bg-surface p-5 text-white ring-1 ring-white/10">
      <summary className="cursor-pointer text-lg font-bold">Nova matrícula</summary>
      <form className="mt-4 space-y-4" onSubmit={event => { event.preventDefault(); void createEnrollment(); }}>
        <fieldset disabled={pending} className="space-y-4">
          <label className="grid max-w-sm gap-2">Curso para matricular
            <select required className={pedagogyField} value={course} onChange={event => setCourse(event.target.value)}>
              <option value="">Selecione um curso</option>
              {availableCourses.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
            </select>
          </label>
          <label className="grid max-w-sm gap-2">Acesso inicial
            <select className={pedagogyField} value={mode} onChange={event => setMode(event.target.value as Mode)}>
              <option value="controlled">Controlado — começar bloqueado</option>
              <option value="free">Livre — liberar aulas publicadas</option>
            </select>
          </label>
          <p className="text-sm text-white/75">{mode === 'controlled'
            ? 'O curso aparece na jornada do aluno quando uma aula publicada for liberada.'
            : 'O aluno terá acesso imediato às aulas publicadas disponíveis para a matrícula.'}</p>
          <button className="btn-primary" type="submit" disabled={!course || pending}>
            {pending ? 'Matriculando…' : 'Confirmar matrícula'}
          </button>
        </fieldset>
      </form>
    </details>}
    {saved && <p role="status" className="text-emerald-200">Matrícula criada.</p>}
    {error && <p role="alert">{error}</p>}
  </>;
}
