import { createClient } from "npm:@supabase/supabase-js@2";

const headers = { "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin" };
function reply(body: unknown, status: number, origin: string) {
  return new Response(JSON.stringify(body), { status, headers: { ...headers, "Access-Control-Allow-Origin": origin, "Content-Type": "application/json" } });
}
Deno.serve(async (req) => {
  const siteUrl = Deno.env.get("SITE_URL") || "";
  const allowed = siteUrl ? new URL(siteUrl).origin : "";
  const origin = req.headers.get("origin") || "";
  if (req.method === "OPTIONS") return new Response("ok", { headers: { ...headers, "Access-Control-Allow-Origin": origin === allowed ? origin : allowed } });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405, allowed);
  if (!allowed || (origin && origin !== allowed)) return reply({ error: "Origin not allowed" }, 403, allowed);
  try {
    const body = await req.json();
    const email = String(body?.email || "").trim().toLowerCase();
    const locale = ["fr", "es", "en"].includes(body?.locale) ? body.locale : "fr";
    if (body?.consent !== true) return reply({ error: "Consent is required." }, 400, allowed);
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply({ error: "Enter a valid email address." }, 400, allowed);
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const { error } = await db.from("newsletter_subscribers").upsert({ email, locale, consented_at: new Date().toISOString() }, { onConflict: "email" });
    if (error) throw error;
    return reply({ subscribed: true }, 200, allowed);
  } catch (error) {
    console.error("newsletter:", error);
    return reply({ error: "Subscription could not be saved." }, 500, allowed);
  }
});