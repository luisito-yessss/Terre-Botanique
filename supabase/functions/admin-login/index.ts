import { createClient } from "npm:@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function respond(body: unknown, status: number, origin: string) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "Access-Control-Allow-Origin": origin, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req) => {
  const siteUrl = Deno.env.get("SITE_URL") || "";
  const allowedOrigin = siteUrl ? new URL(siteUrl).origin : "";
  const requestOrigin = req.headers.get("origin") || "";

  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: {
        ...headers,
        "Access-Control-Allow-Origin": requestOrigin === allowedOrigin ? requestOrigin : allowedOrigin,
      },
    });
  }

  if (req.method !== "POST") return respond({ error: "Method not allowed" }, 405, allowedOrigin);
  if (!allowedOrigin || (requestOrigin && requestOrigin !== allowedOrigin)) {
    return respond({ error: "Origin not allowed" }, 403, allowedOrigin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const ownerUsername = (Deno.env.get("OWNER_LOGIN_USERNAME") || "").trim().toLowerCase();
  const ownerEmail = (Deno.env.get("OWNER_LOGIN_EMAIL") || "").trim().toLowerCase();

  if (!supabaseUrl || !anonKey || !ownerUsername || !ownerEmail) {
    return respond({ error: "Owner sign-in has not been configured." }, 503, allowedOrigin);
  }

  try {
    const body = await req.json();
    const username = String(body?.username || "").trim().toLowerCase();
    const password = String(body?.password || "");

    if (!username || !password || username.length > 80 || password.length > 256) {
      return respond({ error: "Enter your Atelier username and password." }, 400, allowedOrigin);
    }

    // The public-facing username maps to the private Supabase Auth email.
    // Password verification and Auth rate limits remain handled by Supabase Auth.
    if (username !== ownerUsername) {
      return respond({ error: "Incorrect username or password." }, 401, allowedOrigin);
    }

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await authClient.auth.signInWithPassword({
      email: ownerEmail,
      password,
    });

    if (error || !data.session || !data.user) {
      return respond({ error: "Incorrect username or password." }, 401, allowedOrigin);
    }

    // Verify the admin role with the freshly issued user JWT explicitly.
    // The short-lived sign-in client does not persist a browser session.
    const roleClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: "Bearer " + data.session.access_token } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: isAdmin, error: roleError } = await roleClient.rpc("is_admin");
    if (roleError || isAdmin !== true) {
      return respond({ error: "This account is not authorised for the Atelier." }, 403, allowedOrigin);
    }

    return respond({
      session: {
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
        expires_at: data.session.expires_at,
        token_type: data.session.token_type,
      },
      user: { id: data.user.id, email: data.user.email },
    }, 200, allowedOrigin);
  } catch (error) {
    console.error("admin-login:", error);
    return respond({ error: "Unable to sign in. Please try again." }, 500, allowedOrigin);
  }
});
