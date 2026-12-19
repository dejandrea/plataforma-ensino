import { useEffect, useState } from "react";
import { supabase } from "./lib/supabaseClient";
import { evaluationCriteria, isValidFeedback } from "./lib/evaluationDraft";

const scenarios = ["Desempenho excelente", "Dificuldades significativas", "Competências variadas", "Técnica forte, autonomia e organização em desenvolvimento"];
type Preview = { scenario: number; scores: Record<string, number>; comment: string; texts: Record<string, string> };

export default function FeedbackPilot() {
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange(event => {
      if (event === "SIGNED_OUT") window.location.replace("/");
    });
    return () => data.subscription.unsubscribe();
  }, []);

  async function run(scenario: number) {
    if (busy) return;
    setBusy(true);
    setNotice("");
    setPreview(null);
    try {
      const { data, error } = await supabase.functions.invoke("generate-feedback", { body: { scenario } });
      if (error?.context?.status === 429) {
        setNotice("Limite atingido. Aguarde um minuto antes de tentar novamente.");
        return;
      }
      if (error || data?.preview !== true || data.scenario !== scenario || !isValidFeedback(data.texts, true))
        throw new Error();
      setPreview(data);
    } catch {
      setNotice("Prévia indisponível. Confira sua sessão e a janela de homologação.");
    } finally {
      setBusy(false);
    }
  }

  return <main className="min-h-screen bg-slate-950 text-slate-100 p-6">
    <div className="mx-auto max-w-3xl space-y-5">
      <a href="/" className="underline text-cyan-300">Voltar à plataforma</a>
      <h1 className="text-2xl font-semibold">Prévia de feedback por IA</h1>
      <p>Homologação com dados fictícios. Nenhuma avaliação será salva ou enviada. Cada tentativa usa a cota de IA.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {scenarios.map((label, index) => <button key={label} type="button" disabled={busy}
          onClick={() => run(index + 1)} className="rounded-xl border border-slate-600 p-4 text-left hover:bg-slate-800 disabled:opacity-50">
          {index + 1}. {label}
        </button>)}
      </div>
      <p role="status">{busy ? "Gerando prévia…" : notice}</p>
      {preview && <section className="space-y-4">
        <h2 className="text-xl font-semibold">{scenarios[preview.scenario - 1]}</h2>
        <p>Observação fictícia — {preview.comment}</p>
        {evaluationCriteria.map(({ id, label }) => <article className="rounded-xl bg-slate-900 p-4" key={id}>
          <h3 className="font-semibold text-cyan-300">{label} · {preview.scores[id]}/5</h3>
          <p>{preview.texts[id]}</p>
        </article>)}
        <h3 className="font-semibold">Síntese geral</h3>
        <p>{preview.texts.general}</p>
        <button type="button" className="underline" onClick={() => setPreview(null)}>Descartar prévia</button>
      </section>}
    </div>
  </main>;
}
