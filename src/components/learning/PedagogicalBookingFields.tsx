import {useEffect, useState} from 'react';
import {supabase} from '../../lib/supabaseClient';

type Meeting = {id: string; title: string; displayTitle?: string; durationMinutes: number; objectives?: string[]};
type Enrollment = {courseId: string; title: string; meetings: Meeting[]};

export function PedagogicalBookingFields({studentId, meetingId, onChange, recurring}: {
  studentId: string;
  meetingId: string;
  onChange: (id: string) => void;
  recurring: boolean;
}) {
  const [options, setOptions] = useState<Enrollment[]>([]);
  const [course, setCourse] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let active = true;
    void supabase.rpc('get_pedagogical_booking_options', {p_student: studentId}).then(({data, error: failure}) => {
      if (!active) return;
      setLoading(false);
      if (failure) setError('Não foi possível carregar as matrículas.');
      else setOptions(data ?? []);
    });
    return () => { active = false; };
  }, [studentId]);
  const meetings = options.find(item => item.courseId === course)?.meetings ?? [];
  const selected = meetings.find(item => item.id === meetingId);
  const field = 'block w-full rounded-xl bg-gray-900 p-2 text-white ring-1 ring-white/15';

  return <fieldset className="space-y-3 rounded-2xl bg-surface p-4 text-sm ring-1 ring-white/10">
    <legend className="font-semibold">Vínculo Pedagógico</legend>
    {loading && <p role="status">Buscando matrículas…</p>}
    {error && <p role="alert">{error}</p>}
    {!loading && !error && <div className="grid gap-3 sm:grid-cols-2">
      <label>Matrícula
        <select className={field} value={course} onChange={event => {
          setCourse(event.target.value);
          onChange('');
        }}>
          <option value="">Sessão avulsa</option>
          {options.map(item => <option key={item.courseId} value={item.courseId}>{item.title}</option>)}
        </select>
      </label>
      <label>Encontro
        <select className={field} value={meetingId} disabled={!course} onChange={event => onChange(event.target.value)}>
          <option value="">Selecione um encontro</option>
          {meetings.map(item => <option key={item.id} value={item.id}>{item.displayTitle ?? item.title}</option>)}
        </select>
      </label>
    </div>}
    {selected && <p>{selected.displayTitle ?? selected.title} · {selected.durationMinutes} min · {selected.objectives?.join(' · ')}</p>}
    {recurring && selected && <p>Este vínculo será aplicado à primeira sessão da série.</p>}
  </fieldset>;
}
