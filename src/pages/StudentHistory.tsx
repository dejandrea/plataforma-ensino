import {PrintEvaluationButton} from '../components/PrintEvaluationButton';
import {StudentMeetDefaults} from '../components/MeetSchedulingFields';
import { useEffect, useMemo, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { supabase } from "../lib/supabaseClient";
import { evaluationTitle } from "../lib/evaluationPeriods";
import { StudentDiscountPanel } from "../components/StudentDiscountPanel";
import { StudentBillingPanel } from "../components/StudentBillingPanel";
import ProjectReviewPanel from '../components/learning/ProjectReviewPanel';
import { calculateStudentTotal, lessonMonth, normalizeHourlyRate, type StudentDiscount } from "../lib/discounts";

const formatDateTime = (value?: string | null) =>
  value
    ? new Date(value).toLocaleString("pt-BR", {
        dateStyle: "short",
        timeStyle: "short",
      })
    : "Nao registrado";

const formatMonthLabel = (value: string) =>
  new Date(`${value}-01T12:00:00`).toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
  });

const formatCurrency = (value: number) =>
  value.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
  });



export const StudentHistory = () => {
  const { studentId } = useParams();
  const [student, setStudent] = useState<any>(null);
  const [evaluations, setEvaluations] = useState<any[]>([]);
  const [mentoringHours, setMentoringHours] = useState<{id: string; name: string; minutes: number}[]>([]);
  const [mentoringHoursError, setMentoringHoursError] = useState(false);
  const [completedLessons, setCompletedLessons] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [pdfError, setPdfError] = useState('');
  const [canManageDiscounts, setCanManageDiscounts] = useState(false);
  const [discounts, setDiscounts] = useState<StudentDiscount[]>([]);
  const [discountError, setDiscountError] = useState("Carregando descontos...");

  const fetchDiscounts = async () => {
    setDiscountError("Atualizando descontos...");
    const { data, error } = await supabase.from("student_discounts").select("*").eq("student_id", studentId!);
    setDiscounts(data || []);
    setDiscountError(error ? "Não foi possível carregar os descontos. Totais e exportações indisponíveis." : "");
  };

  useEffect(() => {
    void fetchData();
    void fetchDiscounts();
    void supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) return;
      const { data: viewer } = await supabase.from("profiles").select("role").eq("id", user.id).single();
      setCanManageDiscounts(viewer?.role === "admin");
    });
  }, [studentId]);

  async function fetchData() {
    setLoading(true);

    const [
      { data: profile },
      { data: evaluationData, error },
      { data: completedLessonData, error: completedLessonsError },
    ] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", studentId).single(),
      supabase
        .from("module_evaluations")
        .select(
          `
            *,
            modules ( title )
          `,
        )
        .eq("student_id", studentId)
        .order("created_at", { ascending: false }),
      supabase
        .from("scheduled_lessons")
        .select(
          "id, title, session_track, starts_at, ends_at, started_at, student_joined_at, teacher_joined_at, completed_at, completed_by, status",
        )
        .eq("student_id", studentId)
        .eq("status", "completed")
        .order("completed_at", { ascending: false }),
    ]);

    if (error) {
      console.error("Erro ao buscar historico:", error);
    }
    if (completedLessonsError) {
      console.error("Erro ao buscar aulas concluidas:", completedLessonsError);
    }

    setStudent(profile);
    setEvaluations(evaluationData || []);
    const rows = completedLessonData || [];
    const [{data: minutes,error: minutesError},{data: technologyHours,error: technologyError}] = await Promise.all([
      rows.length ? supabase.rpc('recognized_synchronous_minutes', {p_sessions: rows.map(lesson => lesson.id)})
        : Promise.resolve({data:{},error:null}),
      supabase.rpc('mentoring_technology_hours', {p_student:studentId}),
    ]);
    if (minutesError) console.error('Erro ao consultar duração pedagógica:', minutesError.message);
    setMentoringHours(technologyHours ?? []);
    setMentoringHoursError(!!technologyError);
    setCompletedLessons(rows.map(lesson => ({...lesson, recognizedMinutes: minutes?.[lesson.id] ?? 0})));
    setLoading(false);
  }

  const monthlyCompletedReports = useMemo(() => {
    const grouped = new Map<
      string,
      {
        key: string;
        label: string;
        lessons: any[];
        totalHours: number;
      }
    >();

    for (const lesson of completedLessons) {
      const monthKey = lessonMonth(lesson.starts_at);

      if (!grouped.has(monthKey)) {
        grouped.set(monthKey, {
          key: monthKey,
          label: formatMonthLabel(monthKey),
          lessons: [],
          totalHours: 0,
        });
      }

      const group = grouped.get(monthKey);
      group?.lessons.push(lesson);
      if (group) {
        group.totalHours += lesson.recognizedMinutes / 60;
      }
    }

    return Array.from(grouped.values()).sort((a, b) => b.key.localeCompare(a.key)).map((report) => ({
      ...report,
      financial: calculateStudentTotal(studentId!, report.lessons, normalizeHourlyRate(student?.hourly_rate) || 0, discounts),
    }));
  }, [completedLessons, discounts, studentId, student?.hourly_rate]);

  const buildMonthlySummaryText = (report: {
    label: string;
    lessons: any[];
    totalHours: number;
  }) => {
    const hourlyRate = normalizeHourlyRate(student?.hourly_rate);
    const financial = calculateStudentTotal(studentId!, report.lessons, hourlyRate || 0, discounts);
    const header = [
      `Relatorio de aulas realizadas - ${student?.full_name || "Aluno"}`,
      `Periodo: ${report.label}`,
      `Total de aulas concluidas: ${report.lessons.length}`,
      `Carga horaria pedagogica confirmada: ${report.totalHours.toFixed(1)}h`,
      `Valor hora/aula: ${
        hourlyRate != null ? formatCurrency(hourlyRate) : "Nao definido"
      }`,
      `Valor bruto: ${formatCurrency(financial.gross)}`,
      `Descontos: ${formatCurrency(financial.discount)}`,
      `Total: ${hourlyRate != null ? formatCurrency(financial.net) : "A definir"}`,
      "",
    ];

    const lessonLines = report.lessons.flatMap((lesson, index) => [
      `${index + 1}. ${formatDateTime(lesson.starts_at)} - ${lesson.title}`,
      "",
    ]);

    return [...header, ...lessonLines].join("\n").trim();
  };

  const copyMonthlySummary = async (report: {
    label: string;
    lessons: any[];
    totalHours: number;
  }) => {
    try {
      await navigator.clipboard.writeText(buildMonthlySummaryText(report));
      alert("Resumo mensal copiado para envio aos responsaveis.");
    } catch (error) {
      console.error("Falha ao copiar resumo mensal:", error);
      alert("Nao foi possivel copiar o resumo mensal.");
    }
  };

  if (loading) {
    return (
      <div className="app-bg min-h-screen">
        <div className="mx-auto max-w-4xl p-6">
          <div className="rounded-3xl bg-surface p-10 text-center text-white/70 ring-1 ring-white/10">
            Carregando jornada do aluno...
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-bg min-h-screen">
      <div className="mx-auto max-w-4xl p-6">
        <header className="mb-8 flex items-center gap-6 rounded-3xl bg-surface p-8 shadow-soft ring-1 ring-white/10">
          <div className="grid h-24 w-24 place-items-center rounded-2xl bg-gradient-to-br from-brand-purple to-brand-pink text-4xl font-bold text-white shadow-soft ring-1 ring-white/10">
            {student?.full_name?.charAt(0) || "A"}
          </div>
          <div className="flex flex-1 flex-col gap-4 md:flex-row md:items-start md:justify-between">
            <div>
              <h1 className="text-3xl font-bold text-white">{student?.full_name}</h1>
              <p className="font-medium text-white/55">Historico de aprendizagem</p>
              <div className="mt-2 inline-block rounded-full bg-surface px-3 py-1 text-xs font-bold uppercase tracking-wider text-brand-lavender ring-1 ring-white/10">
                {evaluations.length} modulos concluidos
              </div>
            </div>

            <Link
              to="/relatorios?tab=student_lessons"
              className="inline-flex items-center justify-center rounded-2xl bg-surface px-4 py-3 text-sm font-bold text-white ring-1 ring-white/15 transition hover:bg-surface-elevated"
            >
              Voltar para relatorios &gt; aulas
            </Link>
          </div>
        </header>

        {canManageDiscounts && studentId && (
          <div className="mb-8 space-y-5"><StudentDiscountPanel key={studentId} studentId={studentId} scope="recurring" onChanged={() => void fetchDiscounts()} /><StudentBillingPanel key={`billing-${studentId}`} studentId={studentId} /></div>
        )}
        {discountError && <p role="alert" className="mb-6 text-sm text-rose-300">{discountError} <button type="button" className="underline" onClick={() => void fetchDiscounts()}>Tentar novamente</button></p>}
        {studentId&&<div className="mb-8"><ProjectReviewPanel key={`projects-${studentId}`} studentId={studentId}/></div>}

        <div className="space-y-6">
          <section className="rounded-3xl bg-surface p-6 ring-1 ring-white/10">
            <p className="text-xs font-black uppercase tracking-[0.2em] text-white/35">
              Aulas realizadas
            </p>
            <h2 className="mt-2 text-2xl font-bold text-white">
              Resumo mensal para os responsaveis
            </h2>
            <p className="mt-3 max-w-3xl text-sm leading-6 text-white/60">
              Cada aula concluida pela professora entra aqui com o horario previsto,
              inicio registrado na sala interna e o fechamento oficial da sessao.
            </p>

            <div className="mt-6 space-y-4">
              {(mentoringHours.length > 0 || mentoringHoursError) && <section className="mb-5 rounded-2xl bg-surface p-4 ring-1 ring-white/10">
                <h3 className="font-bold text-white">Carga horária de mentoria por tecnologia</h3>
                {mentoringHoursError && <p role="alert" className="text-red-200">Não foi possível consultar a carga horária das mentorias.</p>}
                <ul className="mt-3 space-y-2">{mentoringHours.map(item => <li key={item.id} className="flex justify-between gap-3 text-white/85">
                  <span>{item.name}</span><span>{Math.floor(item.minutes / 60)} h {item.minutes % 60} min</span>
                </li>)}</ul>
              </section>}
              {monthlyCompletedReports.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/15 p-5 text-sm text-white/45">
                  Ainda nao ha aulas concluidas registradas para este aluno.
                </div>
              ) : (
                monthlyCompletedReports.map((report) => (
                  <div
                    key={report.key}
                    className="rounded-[2rem] bg-surface p-5 ring-1 ring-white/10"
                  >
                    <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                      <div>
                        <p className="text-xs font-black uppercase tracking-[0.2em] text-brand-lavender">
                          {report.label}
                        </p>
                        <h3 className="mt-2 text-xl font-bold text-white">
                          {report.lessons.length} aula(s) concluidas
                        </h3>
                        <p className="mt-2 text-sm text-white/55">
                          Use o botao ao lado para copiar um resumo pronto e enviar aos
                          responsaveis no fechamento do mes.
                        </p>
                      </div>

                      <div className="flex flex-col gap-3">
                        {pdfError && <p role="alert" className="text-sm text-red-200">{pdfError}</p>}
                        <button
                          type="button"
                          disabled={Boolean(discountError)}
                          onClick={() => void copyMonthlySummary(report)}
                          className="inline-flex items-center justify-center rounded-2xl bg-surface px-4 py-3 text-sm font-bold text-white ring-1 ring-white/15 transition hover:bg-surface-elevated"
                        >
                          Copiar resumo do mes
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(discountError) || exportingPdf}
                          onClick={async () => {
                            if (exportingPdf) return;
                            setExportingPdf(true); setPdfError('');
                            try {
                              const { downloadLessonReportPdf } = await import('../lib/lessonReportPdf');
                              await downloadLessonReportPdf({
                                studentName: student?.full_name || "aluno",
                                periodLabel: report.label,
                                hourlyRate: normalizeHourlyRate(student?.hourly_rate),
                                totalLessons: report.lessons.length,
                                totalHours: report.totalHours,
                                totalAmount: report.financial.net,
                                grossAmount: report.financial.gross,
                                discountAmount: report.financial.discount,
                                lessons: report.lessons,
                              });
                            } catch {
                              setPdfError('N\u00e3o foi poss\u00edvel gerar o PDF. Tente novamente.');
                            } finally { setExportingPdf(false); }
                          }}
                          className="inline-flex items-center justify-center rounded-2xl bg-gradient-to-r from-brand-magenta to-brand-pink px-4 py-3 text-sm font-bold text-white shadow-soft transition hover:brightness-110"
                        >
                          {exportingPdf ? 'Gerando PDF...' : 'Baixar PDF'}
                        </button>
                      </div>
                    </div>

                    <div className="mt-5 grid gap-3 md:grid-cols-4">
                      <ReportStat
                        label="Aulas no periodo"
                        value={String(report.lessons.length)}
                      />
                      <ReportStat
                        label="Carga horaria pedagogica"
                        value={`${report.totalHours.toFixed(1)}h`}
                      />
                      <ReportStat
                        label="Hora/aula"
                        value={
                          normalizeHourlyRate(student?.hourly_rate) != null
                            ? formatCurrency(normalizeHourlyRate(student?.hourly_rate)!)
                            : "Nao definido"
                        }
                      />
                      <ReportStat
                        label="Total"
                        value={
                          discountError ? "Indisponível" : normalizeHourlyRate(student?.hourly_rate) != null
                            ? formatCurrency(report.financial.net)
                            : "A definir"
                        }
                      />
                    </div>

                    {!discountError && report.financial.discount > 0 && <p className="mt-3 text-sm text-brand-ice">Bruto: {formatCurrency(report.financial.gross)} · Descontos: {formatCurrency(report.financial.discount)}</p>}

                    <div className="mt-5 space-y-3">
                      {report.lessons.map((lesson) => (
                        <div
                          key={lesson.id}
                          className="rounded-2xl bg-brand-900/35 p-4 ring-1 ring-white/10"
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-full bg-surface px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-brand-lavender ring-1 ring-white/10">
                              {lesson.session_track === "course"
                                ? "Curso completo"
                                : "Mentoria"}
                            </span>
                            <span className="rounded-full bg-surface px-2.5 py-1 text-[10px] font-black uppercase tracking-[0.18em] text-white/50 ring-1 ring-white/10">
                              Concluida
                            </span>
                          </div>

                          <h4 className="mt-3 text-lg font-bold text-white">
                            {formatDateTime(lesson.starts_at)}
                          </h4>
                          <p className="mt-2 text-sm text-white/65">{lesson.title}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>

          {canManageDiscounts && studentId && <StudentMeetDefaults studentId={studentId} />}
          {evaluations.length === 0 ? (
            <div className="rounded-3xl border border-dashed border-white/15 bg-surface p-12 text-center">
              <p className="text-white/45">
                Nenhuma avaliacao encontrada para este aluno.
              </p>
              <Link
                to="/admin/avaliar"
                state={{ from: `/historico/${studentId}` }}
                className="mt-4 inline-block font-bold text-brand-lavender"
              >
                Avaliar agora &gt;
              </Link>
            </div>
          ) : (
            evaluations.map((item) => (
              <div
                key={item.id}
                className="relative overflow-hidden rounded-2xl bg-surface p-6 ring-1 ring-white/10"
              >
                <div className="absolute bottom-0 left-0 top-0 w-2 bg-gradient-to-b from-brand-purple to-brand-pink" />

                <div className="mb-4 flex justify-between items-start">
                  <div>
                    <h3 className="text-xl font-bold text-white">
                      {evaluationTitle(item)}
                    </h3>
                    <p className="text-sm text-white/40">
                      Realizado em{" "}
                      {new Date(item.created_at).toLocaleDateString("pt-BR")}
                    </p>
                  </div>
                </div>

                <PrintEvaluationButton evaluation={item} studentName={student?.full_name || 'Nome não informado'} />
                <div className="mb-6 grid grid-cols-2 gap-4 md:grid-cols-4">
                  {[
                    { label: "Logica", val: item.score_logic },
                    { label: "Criatividade", val: item.score_creativity },
                    { label: "Autonomia", val: item.score_autonomy },
                    { label: "Comunicacao", val: item.score_communication },
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      className="rounded-xl bg-surface p-3 text-center ring-1 ring-white/10"
                    >
                      <p className="mb-1 text-[10px] font-bold uppercase text-white/35">
                        {stat.label}
                      </p>
                      <p className="text-sm text-brand-ice">
                        {"*".repeat(Number(stat.val || 0))}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="rounded-xl bg-brand-lavender/10 p-4 ring-1 ring-brand-lavender/20">
                  <p className="text-sm leading-relaxed text-brand-ice">
                    <span className="font-bold">Comentario da professora:</span>
                    <br />
                    "{item.teacher_comment}"
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

const ReportStat = ({
  label,
  value,
}: {
  label: string;
  value: string;
}) => (
  <div className="rounded-2xl bg-brand-900/35 p-4 text-center ring-1 ring-white/10">
    <p className="text-[10px] font-black uppercase tracking-[0.18em] text-white/35">
      {label}
    </p>
    <p className="mt-2 text-sm font-bold text-white">{value}</p>
  </div>
);
