import {CatalogIcon} from './CatalogIcon';
import { useEffect, useState, type FormEvent } from "react";
import { supabase } from "../lib/supabaseClient";

import {IconPicker} from "./IconPicker";

type Technology = { id: string; slug: string; name: string; bronze_title: string; silver_title: string; gold_title: string; icon:string; mastery_enabled?: boolean };
const emptyTechnology = { name: "", bronze_title: "", silver_title: "", gold_title: "",icon:"💻" };
const fields = [
  { id: "name", label: "Nome da tecnologia", placeholder: "Ex.: TypeScript" },
  { id: "bronze_title", label: "Medalha Bronze", placeholder: "Ex.: Explorador de Tipos" },
  { id: "silver_title", label: "Medalha Prata", placeholder: "Ex.: Guardião das Interfaces" },
  { id: "gold_title", label: "Medalha Ouro", placeholder: "Ex.: Mestre do TypeScript" },
] as const;

export const TechnologyCatalog = ({ onSaved }: { onSaved?: () => void }) => {
  const [technologies, setTechnologies] = useState<Technology[]>([]);
  const [draft, setDraft] = useState(emptyTechnology);
  const [enabled, setEnabled] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [uploading,setUploading]=useState(false);
  const [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let cancelled = false;
    void supabase.from("technologies").select("*").order("name").then(({ data, error }) => {
      if (cancelled) return;
      if (error) setMessage("Não foi possível carregar as tecnologias.");
      else setTechnologies(data || []);
      setLoading(false);
    });
    return () => { cancelled = true; };
  }, [refresh]);
  const supportsMastery = technologies.some(t => typeof t.mastery_enabled === "boolean");
  const showTitles = !supportsMastery || enabled;
  const original = technologies.find(t => t.id === editingId);
  function clearForm() {
    setDraft(emptyTechnology);
    setEditingId(null);
    setEnabled(false);
  }
  const save = async (event: FormEvent) => {
    event.preventDefault(); if (busy||uploading) return;
    const payload = Object.fromEntries(Object.entries(draft).map(([key,value]) => [key, value.trim()])) as typeof emptyTechnology;
    if (!showTitles) {
      payload.bronze_title ||= "Bronze";
      payload.silver_title ||= "Prata";
      payload.gold_title ||= "Ouro";
    }
    if (Object.entries(payload).some(([key,value]) => !value || value.length > (key === 'icon' ? 2048 : 100))) {
      setMessage("Preencha todos os nomes, com até 100 caracteres cada."); return;
    }
    if (original && supportsMastery && enabled !== original.mastery_enabled) {
      const action = enabled
        ? "Habilitar maestria e disponibilizar as três medalhas? Nenhum XP será concedido."
        : "Desabilitar maestria? A classificação, o XP e as conquistas anteriores serão mantidos. Missões ativas precisam ser revistas antes.";
      if (!window.confirm(original.name + " · " + action)) return;
    }
    const values = supportsMastery ? {...payload, mastery_enabled: enabled} : payload;
    setBusy(true); setMessage("");
    const table = supabase.from("technologies");
    const result = editingId
      ? await (supportsMastery
          ? table.update(values).eq("id", editingId).eq("mastery_enabled", original?.mastery_enabled)
          : table.update(values).eq("id", editingId)).select("id").single()
      : await table.insert({...values, slug: `tech-${crypto.randomUUID()}`}).select("id").single();
    setBusy(false);
    if (result.error) { setMessage(result.error.code === "23514" ? result.error.message :
      result.error.code === "PGRST116" ? "A tecnologia mudou. Recarregue a página e revise a edição." :
      result.error.code === "23505"  ? "Já existe uma tecnologia com esse nome." : "Não foi possível salvar a tecnologia."); return; }
    clearForm();
    setMessage(showTitles ? "Tecnologia salva com maestria habilitada." : "Tecnologia salva apenas para classificação curricular.");
    window.dispatchEvent(new Event("gamification-updated"));
    setRefresh(value => value + 1); onSaved?.();
  };
  return <section className="mt-8 rounded-3xl bg-surface p-6 ring-1 ring-white/10">
    <h2 className="text-2xl font-bold text-white">Cadastro de tecnologias</h2>
    <p className="mt-2 text-sm leading-6 text-white/60">Todas as tecnologias podem classificar conteúdos. Apenas as que têm maestria habilitada recebem XP de missões.</p>
    {message && <p className="mt-4 text-sm text-brand-ice" role="status">{message}</p>}
    <form onSubmit={save} className="mt-5 space-y-4">
      <h3 className="font-semibold text-white">{editingId ? "Editar tecnologia" : "Nova tecnologia"}</h3>
      {supportsMastery && <div className="space-y-2 rounded-xl bg-background p-4">
        <label className="flex items-center gap-2 font-semibold">
          <input type="checkbox" checked={enabled} disabled={busy||uploading} onChange={e=>setEnabled(e.target.checked)}/>
          Maestria própria
        </label>
        <p className="text-sm text-white/70">{enabled ? "Disponível para XP de missões e medalhas de bronze, prata e ouro." :
          "Somente classificação curricular. O histórico anterior fica preservado."}</p>
      </div>}
      <IconPicker disabled={busy||uploading} onBusyChange={setUploading} value={draft.icon} onChange={icon=>setDraft(current=>({...current,icon}))}/><div className="grid gap-4 sm:grid-cols-2">{fields.filter(field => showTitles || field.id === "name").map(field => <label key={field.id} className="text-sm text-white/75">{field.label}<input required maxLength={100} disabled={busy||uploading} value={draft[field.id]} onChange={e => setDraft(current => ({ ...current, [field.id]: e.target.value }))} placeholder={field.placeholder} className="mt-2 w-full rounded-xl bg-background px-3 py-2 text-white ring-1 ring-white/20" /></label>)}</div>
      <div className="flex flex-wrap gap-3"><button type="submit" disabled={busy||uploading||loading} className="btn-primary">{busy ? "Salvando..." : editingId ? "Salvar alterações" : "Cadastrar tecnologia"}</button>{editingId && <button type="button" disabled={busy||uploading} className="btn-secondary" onClick={clearForm}>Cancelar edição</button>}</div>
    </form>
    {loading ? <p className="mt-5 text-white/60">Carregando tecnologias...</p> : <div className="mt-6 overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Tecnologias e nomes das medalhas</caption><thead className="text-white/50"><tr><th scope="col" className="p-3">Tecnologia</th><th scope="col" className="p-3">Uso</th><th scope="col" className="p-3">Bronze</th><th scope="col" className="p-3">Prata</th><th scope="col" className="p-3">Ouro</th><th scope="col" className="p-3">Ação</th></tr></thead><tbody>{technologies.map(technology => <tr key={technology.id} className="border-t border-white/10 text-white/75"><th scope="row" className="p-3 font-semibold text-white"><span className="inline-flex items-center gap-2"><CatalogIcon value={technology.icon || emptyTechnology.icon}/><span>{technology.name}</span></span></th><td className="p-3">{technology.mastery_enabled === false ? "Só currículo" : "Currículo e maestria"}</td>
      <td className="p-3">{technology.mastery_enabled === false ? "—" : technology.bronze_title}</td><td className="p-3">{technology.mastery_enabled === false ? "—" : technology.silver_title}</td><td className="p-3">{technology.mastery_enabled === false ? "—" : technology.gold_title}</td><td className="p-3"><button disabled={busy||uploading} type="button" aria-label={`Editar ${technology.name}`} className="btn-secondary" onClick={() => { setEditingId(technology.id); setEnabled(technology.mastery_enabled !== false); setDraft({ name: technology.name, bronze_title: technology.bronze_title, silver_title: technology.silver_title, gold_title: technology.gold_title,icon:technology.icon }); setMessage(""); }}>Editar</button></td></tr>)}</tbody></table></div>}
  </section>;
};
