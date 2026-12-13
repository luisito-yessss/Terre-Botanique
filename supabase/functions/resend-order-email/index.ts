import { createClient } from "npm:@supabase/supabase-js@2";

const headers = {
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

const escapeHtml = (value: unknown) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]!));

const euros = (cents: number) =>
  new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR" }).format(Number(cents || 0) / 100);

function response(body: unknown, status: number, origin: string) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "Access-Control-Allow-Origin": origin, "Content-Type": "application/json" },
  });
}

async function sendEmail(key: string, from: string, to: string, subject: string, html: string) {
  const result = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to: [to], subject, html }),
  });
  if (!result.ok) throw new Error("Resend rejected an email with status " + result.status);
}

Deno.serve(async (req) => {
  const siteUrl = Deno.env.get("SITE_URL") || "";
  const allowedOrigin = siteUrl ? new URL(siteUrl).origin : "";
  const requestOrigin = req.headers.get("origin") || "";

  if (req.method === "OPTIONS") {
    return new Response("ok", {
      headers: { ...headers, "Access-Control-Allow-Origin": requestOrigin === allowedOrigin ? requestOrigin : allowedOrigin },
    });
  }
  if (req.method !== "POST") return response({ error: "Method not allowed" }, 405, allowedOrigin);
  if (!allowedOrigin || (requestOrigin && requestOrigin !== allowedOrigin)) {
    return response({ error: "Origin not allowed" }, 403, allowedOrigin);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const resendKey = Deno.env.get("RESEND_API_KEY") || "";
  const ownerEmail = Deno.env.get("OWNER_EMAIL") || "";
  const emailFrom = Deno.env.get("EMAIL_FROM") || "";

  if (!supabaseUrl || !anonKey || !serviceKey) return response({ error: "Authentication is not configured." }, 503, allowedOrigin);
  if (!resendKey || !ownerEmail || !emailFrom) return response({ error: "Order email delivery is not configured." }, 503, allowedOrigin);

  const authorization = req.headers.get("authorization") || "";
  if (!authorization.startsWith("Bearer ")) return response({ error: "Sign in as the owner first." }, 401, allowedOrigin);

  try {
    const userDb = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: userData, error: userError } = await userDb.auth.getUser();
    if (userError || !userData.user) return response({ error: "Session expired. Sign in again." }, 401, allowedOrigin);

    const { data: isAdmin, error: roleError } = await userDb.rpc("is_admin");
    if (roleError || isAdmin !== true) return response({ error: "Administrator permission required." }, 403, allowedOrigin);

    const body = await req.json();
    const orderId = String(body?.order_id || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) {
      return response({ error: "Invalid order ID." }, 400, allowedOrigin);
    }

    const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
    const { data: order, error: orderError } = await db
      .from("orders").select("*, order_items(*)").eq("id", orderId).single();

    if (orderError || !order) return response({ error: "Order not found." }, 404, allowedOrigin);
    if (order.payment_status !== "paid") return response({ error: "Only paid orders can receive confirmation emails." }, 409, allowedOrigin);

    const locale = ["fr", "es", "en"].includes(order.locale) ? order.locale : "fr";
    const labels = {
      fr: {
        thanks: "Votre paiement a été confirmé. Merci pour votre commande.",
        total: "Total payé", delivery: "Adresse de livraison", contact: "Contact",
        customerSubject: "Votre commande Terre Botanique — ",
        ownerSubject: "Nouvelle commande payée Terre Botanique — ",
      },
      es: {
        thanks: "Tu pago ha sido confirmado. Gracias por tu pedido.",
        total: "Total pagado", delivery: "Dirección de entrega", contact: "Contacto",
        customerSubject: "Tu pedido Terre Botanique — ",
        ownerSubject: "Nuevo pedido pagado Terre Botanique — ",
      },
      en: {
        thanks: "Your payment has been confirmed. Thank you for your order.",
        total: "Total paid", delivery: "Shipping address", contact: "Contact",
        customerSubject: "Your Terre Botanique order — ",
        ownerSubject: "New paid Terre Botanique order — ",
      },
    }[locale as "fr" | "es" | "en"];

    const rows = (order.order_items || []).map((item: any) =>
      "<tr><td style='padding:10px 8px;border-bottom:1px solid #e8e0d7'>" +
      escapeHtml(item.product_name) + " × " + item.quantity +
      "</td><td style='padding:10px 8px;text-align:right;border-bottom:1px solid #e8e0d7'>" +
      euros(item.line_total) + "</td></tr>"
    ).join("");

    const rawAddress = order.shipping_address?.address || order.shipping_address || {};
    const shippingAddress = [
      order.shipping_address?.name || order.customer_name,
      rawAddress.line1, rawAddress.line2, rawAddress.postal_code,
      rawAddress.city, rawAddress.state, rawAddress.country,
    ].filter(Boolean).join(", ");

    const html = "<main style='font:14px/1.6 Arial,sans-serif;max-width:640px;margin:auto;padding:28px;color:#39251f'>" +
      "<p style='letter-spacing:.25em;font-size:10px'>TERRE BOTANIQUE · MAISON DE PARFUMERIE</p>" +
      "<h1 style='font:40px Georgia,serif'>Terre Botanique</h1>" +
      "<h2 style='font:26px Georgia,serif'>Commande " + escapeHtml(order.order_number) + "</h2>" +
      "<p>" + labels.thanks + "</p><table style='width:100%;border-collapse:collapse'>" + rows + "</table>" +
      "<p><strong>" + labels.total + ": " + euros(order.amount_total) + "</strong></p>" +
      "<h3>" + labels.delivery + "</h3><p>" + escapeHtml(shippingAddress || "—") + "</p>" +
      "<h3>" + labels.contact + "</h3><p>" + escapeHtml(order.customer_email || "—") +
      " · " + escapeHtml(order.customer_phone || "—") + "</p></main>";

    const deliveries: Promise<void>[] = [];
    if (order.customer_email) {
      deliveries.push(sendEmail(resendKey, emailFrom, order.customer_email, labels.customerSubject + order.order_number, html));
    }
    deliveries.push(sendEmail(resendKey, emailFrom, ownerEmail, labels.ownerSubject + order.order_number, html));

    const results = await Promise.allSettled(deliveries);
    const failed = results.some((result) => result.status === "rejected");
    const { error: updateError } = await db.from("orders")
      .update({ email_status: failed ? "failed" : "sent" }).eq("id", orderId);
    if (updateError) throw updateError;

    if (failed) return response({ error: "One or more emails failed. Try again." }, 502, allowedOrigin);
    return response({ sent: true, order_number: order.order_number }, 200, allowedOrigin);
  } catch (error) {
    console.error("resend-order-email:", error);
    return response({ error: error instanceof Error ? error.message : "Email could not be sent." }, 500, allowedOrigin);
  }
});
