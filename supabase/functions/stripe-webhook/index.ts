import { createClient } from "npm:@supabase/supabase-js@2";
import Stripe from "npm:stripe@17.7.0";

const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const stripeSecret = Deno.env.get("STRIPE_SECRET_KEY")!;
const webhookSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET")!;
const resendKey = Deno.env.get("RESEND_API_KEY") || "";
const ownerEmail = Deno.env.get("OWNER_EMAIL") || "";
const emailFrom = Deno.env.get("EMAIL_FROM") || "";
const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
const stripe = new Stripe(stripeSecret, { httpClient: Stripe.createFetchHttpClient() });

const escapeHtml = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const money = (cents: number) => (cents / 100).toFixed(2) + " €";

async function sendEmail(to: string, subject: string, html: string) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": "Bearer " + resendKey, "Content-Type": "application/json" },
    body: JSON.stringify({ from: emailFrom, to: [to], subject, html })
  });
  if (!response.ok) throw new Error("Email delivery failed: " + await response.text());
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const signature = req.headers.get("stripe-signature");
  if (!signature) return new Response("Missing Stripe signature", { status: 400 });
  try {
    const raw = await req.text();
    const event = await stripe.webhooks.constructEventAsync(raw, signature, webhookSecret, undefined, Stripe.createSubtleCryptoProvider());
    const { data: claimed, error: claimError } = await supabase.from("stripe_events").insert({ event_id: event.id, event_type: event.type }).select("event_id").maybeSingle();
    if (claimError?.code === "23505") return new Response(JSON.stringify({ received: true, duplicate: true }), { status: 200 });
    if (claimError) throw claimError;

    try {
      if (event.type === "checkout.session.completed") {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.payment_status === "paid") {
          const orderId = session.metadata?.order_id || session.client_reference_id;
          if (!orderId) throw new Error("Checkout session has no order identifier.");
          const details = session.customer_details;
          const shipping = session.shipping_details;
          const address = shipping?.address ? { name: shipping.name, phone: details?.phone, address: shipping.address } : null;
          const { error: finalizeError } = await supabase.rpc("finalize_paid_order", {
            p_order_id: orderId,
            p_amount_total: session.amount_total ?? session.amount_subtotal ?? 0,
            p_stripe_session_id: session.id,
            p_customer_email: details?.email || session.customer_email,
            p_customer_name: details?.name || shipping?.name,
            p_customer_phone: details?.phone,
            p_shipping_address: address
          });
          if (finalizeError) throw finalizeError;

          const { data: order, error: orderError } = await supabase.from("orders").select("*,order_items(*)").eq("id", orderId).single();
          if (orderError) throw orderError;
          let emailStatus = "not_configured";
          if (resendKey && emailFrom && (ownerEmail || order.customer_email)) {
            const rows = (order.order_items || []).map((item: any) => "<tr><td style='padding:8px;border-bottom:1px solid #ddd'>" + escapeHtml(item.product_name) + " × " + item.quantity + "</td><td style='padding:8px;text-align:right;border-bottom:1px solid #ddd'>" + money(item.line_total) + "</td></tr>").join("");
            const shippingText = address ? [address.name, address.address.line1, address.address.line2, address.address.postal_code, address.address.city, address.address.country].filter(Boolean).join(", ") : "No shipping address";
            const locale = ["fr","es","en"].includes(order.locale || session.metadata?.locale || "")
              ? (order.locale || session.metadata!.locale!)
              : "fr";
            const labels = {
              fr: { thanks: "Merci pour votre commande.", total: "Total", delivery: "Adresse de livraison", contact: "Contact", customerSubject: "Votre commande Terre Botanique — ", ownerSubject: "Nouvelle commande payée — " },
              es: { thanks: "Gracias por tu pedido.", total: "Total", delivery: "Dirección de entrega", contact: "Contacto", customerSubject: "Tu pedido Terre Botanique — ", ownerSubject: "Nuevo pedido pagado — " },
              en: { thanks: "Thank you for your order.", total: "Total", delivery: "Delivery address", contact: "Contact", customerSubject: "Your Terre Botanique order — ", ownerSubject: "New paid order — " }
            }[locale as "fr" | "es" | "en"]!;
            const html = "<div style='font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#39251f'><h1 style='font-family:Georgia,serif'>Terre Botanique</h1><h2>Order " + escapeHtml(order.order_number) + "</h2><p>" + labels.thanks + "</p><table style='width:100%;border-collapse:collapse'>" + rows + "</table><p><strong>" + labels.total + ": " + money(order.amount_total) + "</strong></p><h3>" + labels.delivery + "</h3><p>" + escapeHtml(shippingText) + "</p><p>" + labels.contact + ": " + escapeHtml(order.customer_email || "") + " · " + escapeHtml(order.customer_phone || "") + "</p></div>";
            const attempts = [];
            if (order.customer_email) attempts.push(sendEmail(order.customer_email, labels.customerSubject + order.order_number, html));
            if (ownerEmail) attempts.push(sendEmail(ownerEmail, labels.ownerSubject + order.order_number, html));
            const results = await Promise.allSettled(attempts);
            emailStatus = results.every(r => r.status === "fulfilled") ? "sent" : "failed";
            if (results.some(r => r.status === "rejected")) throw new Error("One or more order emails failed; retrying the signed Stripe webhook.");
          }
          await supabase.from("orders").update({ email_status: emailStatus }).eq("id", orderId);
        }
      } else if (event.type === "checkout.session.expired") {
        const session = event.data.object as Stripe.Checkout.Session;
        const orderId = session.metadata?.order_id || session.client_reference_id;
        if (orderId) {
          const { error: releaseError } = await supabase.rpc("release_order_stock", {
            p_order_id: orderId,
            p_terminal_status: "expired"
          });
          if (releaseError) throw releaseError;
        }
      }
      await supabase.from("stripe_events").update({ processed_at: new Date().toISOString() }).eq("event_id", event.id);
      return new Response(JSON.stringify({ received: true, claimed: !!claimed }), { status: 200, headers: { "Content-Type": "application/json" } });
    } catch (processingError) {
      await supabase.from("stripe_events").delete().eq("event_id", event.id);
      throw processingError;
    }
  } catch (error) {
    console.error("stripe-webhook:", error);
    return new Response("Webhook processing failed", { status: 500 });
  }
});