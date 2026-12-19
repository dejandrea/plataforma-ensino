import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createAdminClient, createUserClient } from "../_shared/supabase.ts";
import { corsHeaders } from "../_shared/cors.ts";

import { areas, boundedJson, generateTexts, personal } from "./texts.ts";

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  const fail = (status: number, error: string) => Response.json({ error }, { status, headers: corsHeaders });
  if (req.method !== "POST") return fail(405, "Método indisponível.");
  if (Deno.env.get("FEEDBACK_ENABLED") !== "true") return fail(503, "Geração temporariamente suspensa.");
  const token = req.headers.get("Authorization")?.match(/^Bearer ([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/i)?.[1];
  if (!token) return fail(401, "Faça login.");
  try {
    const db = createUserClient(req);
    const { data: { user }, error: authError } = await db.auth.getUser(token);
    if (authError || !user) return fail(401, "Sessão inválida.");
    // Read only the session identifier of the exact JWT just verified by Auth.
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const sessionId = JSON.parse(atob(payload)).session_id;
    if (typeof sessionId !== "string" || !uuid.test(sessionId)) return fail(401, "Sessão inválida.");
    const denied = () => fail(403, "Sem permissão para esta avaliação.");
    const { data: actor, error: actorError } = await db.from("profiles")
      .select("role,is_active").eq("id", user.id).maybeSingle();
    if (actorError || !actor?.is_active || !["admin", "professor"].includes(actor.role)) return denied();

    if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
      return fail(415, "Envie JSON.");
    let body;
    try {
      body = await boundedJson(req, 8192);
    } catch (e) {
      return fail(e instanceof RangeError ? 413 : 400, "Requisição inválida.");
    }
    const { studentId, teacherComment = "" } = body ?? {};
    if (typeof studentId !== "string" || !uuid.test(studentId))
      return fail(400, "Informe o aluno.");
    if (actor.role === "professor") {
      const { data: relation, error } = await db.from("teacher_student_relations")
        .select("student_id").eq("teacher_id", user.id).eq("student_id", studentId).maybeSingle();
      if (error || !relation) return denied();
    }
    const { data: student, error: studentError } = await db.from("profiles")
      .select("id").eq("id", studentId).eq("role", "student").eq("is_active", true).maybeSingle();
    if (studentError || !student) return denied();
    if (!body.scores || areas.some(key => !Number.isInteger(body.scores[key]) || body.scores[key] < 1 || body.scores[key] > 5))
      return fail(400, "Informe notas de 1 a 5 para todas as oito áreas.");
    if (typeof teacherComment !== "string" || teacherComment.length > 1500 || personal.test(teacherComment.normalize("NFKC")))
      return fail(400, "Use até 1500 caracteres e remova contatos e documentos.");
    // Only the rubric and pedagogical comment may leave this service.
    const scores = Object.fromEntries(areas.map(key => [key, body.scores[key]]));
    const billing = createAdminClient();
    return await generateTexts(scores, teacherComment, () =>
      billing.rpc("reserve_feedback_attempt", {
        p_actor: user.id, p_session: sessionId, p_student: studentId,
      }), corsHeaders);
  } catch {
    return fail(502, "Não foi possível gerar o feedback. Tente novamente.");
  }
});
