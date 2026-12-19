// Temporary replacement entrypoint. Never imported by the general endpoint.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createAdminClient, createUserClient } from "../_shared/supabase.ts";
import { corsHeaders } from "../_shared/cors.ts";
import { areas, boundedJson, generateTexts } from "./texts.ts";

const cases = [
  { stars: [5,5,5,5,5,5,5,5], comment: "Criou um jogo, testou caminhos diferentes e explicou a solução." },
  { stars: [1,2,2,1,2,1,2,1], comment: "Precisou de apoio para ordenar comandos e testar uma sequência curta." },
  { stars: [3,4,5,2,3,2,4,3], comment: "Criou personagens e resolveu um desafio de lógica. Precisou de ajuda para planejar as etapas." },
  { stars: [5,5,4,2,4,1,4,4], comment: "Programou as regras do jogo. Precisou de lembretes para iniciar as tarefas e organizar os arquivos." },
];
const headers = { ...corsHeaders, "Cache-Control": "no-store" };
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  const deny = (status: number) => Response.json({ error: "Prévia indisponível." }, { status, headers });
  if (req.method !== "POST") return deny(405);
  const allowed = Deno.env.get("FEEDBACK_PILOT_ADMIN_ID");
  if (Deno.env.get("FEEDBACK_ENABLED") !== "false" || !allowed || !uuid.test(allowed)) return deny(503);
  const token = req.headers.get("Authorization")?.match(/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i)?.[1];
  if (!token) return deny(401);
  try {
    const db = createUserClient(req);
    const { data: { user }, error } = await db.auth.getUser(token);
    if (error || !user) return deny(401);
    if (user.id !== allowed) return deny(403);
    const session = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).session_id;
    if (typeof session !== "string" || !uuid.test(session)) return deny(401);
    const profile = await db.from("profiles").select("role,is_active").eq("id", user.id).maybeSingle();
    if (profile.error || profile.data?.role !== "admin" || profile.data.is_active !== true) return deny(403);
    if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return deny(415);
    let body;
    try { body = await boundedJson(req, 8192); }
    catch (e) { return deny(e instanceof RangeError ? 413 : 400); }
    const scenario = body?.scenario;
    if (!Number.isInteger(scenario) || scenario < 1 || scenario > cases.length || Object.keys(body).length !== 1)
      return deny(400);
    const { stars, comment } = cases[scenario - 1];
    const scores = Object.fromEntries(areas.map((key, i) => [key, stars[i]]));
    const server = createAdminClient();
    const check = (reserve: boolean) => server.rpc("feedback_pilot_check", {
      p_actor: user.id, p_session: session, p_reserve: reserve,
    });
    const response = await generateTexts(scores, comment, () => check(true), headers);
    if (!response.ok) return response;
    // The window or session can close while the provider is answering.
    const final = await check(false);
    if (final.error || final.data !== "authorized") return deny(403);
    return Response.json({ preview: true, scenario, scores, comment, texts: await response.json() }, { headers });
  } catch {
    return deny(503);
  }
});
