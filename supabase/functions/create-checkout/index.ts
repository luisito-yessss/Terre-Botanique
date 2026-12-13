import { createClient } from "npm:@supabase/supabase-js@2";
import Stripe from "npm:stripe@17.7.0";

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin"
};

function json(body: unknown, status = 200, origin = "") {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Access-Control-Allow-Origin": origin, "Content-Type": "application/json" } });
}
function localName(value: unknown, locale: string): string {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const v = value as Record<string, unknown>;
    return String(v[locale] || v.fr || v.es || v.en || "Terre Botanique");
  }
  return "Terre Botanique";
}

Deno.serve(async (req) => {
  const siteUrl = Deno.env.get("SITE_URL") || "";
  const allowedOrigin = siteUrl ? new URL(siteUrl).origin : "";
  const origin = req.headers.get("origin") || "";
  if (req.method === "OPTIONS") return new Response("ok", { headers: { ...corsHeaders, "Access-Control-Allow-Origin": origin === allowedOrigin ? origin : allowedOrigin } });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405, allowedOrigin);
  if (!siteUrl || !allowedOrigin) return json({ error: "The store URL is not configured." }, 503, allowedOrigin);
  if (origin && origin !== allowedOrigin) return json({ error: "Origin not allowed." }, 403, allowedOrigin);

  const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const stripeKey = Deno.env.get("STRIPE_SECRET_KEY")!;
  const shippingRate = Deno.env.get("STRIPE_SHIPPING_RATE_ID")!;
  const shippingCountries = (Deno.env.get("SHIPPING_COUNTRIES") || "ES").split(",").map(x => x.trim().toUpperCase()).filter(x => /^[A-Z]{2}$/.test(x)) as Stripe.Checkout.SessionCreateParams.ShippingAddressCollection["allowed_countries"];
  if (!supabaseUrl || !serviceKey || !stripeKey) return json({ error: "Payment backend is not configured." }, 503, allowedOrigin);
  if (!shippingRate) return json({ error: "Shipping has not been configured by the store owner yet." }, 503, allowedOrigin);

  try {
    const body = await req.json();
    const items = body?.items;
    const locale = ["fr", "es", "en"].includes(body?.locale) ? body.locale : "fr";
    if (!Array.isArray(items) || items.length < 1 || items.length > 20) return json({ error: "Your basket is empty or too large." }, 400, allowedOrigin);
    const normalized = new Map<string, number>();
    for (const item of items) {
      if (!item || typeof item.product_id !== "string" || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10) {
        return json({ error: "One of the basket items is invalid." }, 400, allowedOrigin);
      }
      normalized.set(item.product_id, (normalized.get(item.product_id) || 0) + item.quantity);
    }
    for (const quantity of normalized.values()) { if (quantity > 10) return json({ error: "Each product is limited to 10 units per order." }, 400, allowedOrigin); }
    const ids = Array.from(normalized.keys());
    const supabase = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
    const { data: products, error: productError } = await supabase.from("products").select("id,name,description,image_url,price,available,stock").in("id", ids);
    if (productError) throw productError;
    if (!products || products.length !== ids.length) return json({ error: "A product in your basket is no longer available." }, 409, allowedOrigin);

    let subtotal = 0;
    const lineItems = [];
    const snapshots = [];
    for (const p of products) {
      const quantity = normalized.get(p.id)!;
      if (!p.available || p.price === null || Number(p.price) <= 0) return json({ error: localName(p.name, locale) + " is not currently available for purchase." }, 409, allowedOrigin);
      if (p.stock !== null && p.stock < quantity) return json({ error: "There is not enough stock for " + localName(p.name, locale) + "." }, 409, allowedOrigin);
      const unitAmount = Math.round(Number(p.price) * 100);
      if (!Number.isSafeInteger(unitAmount) || unitAmount < 50) return json({ error: "The price for " + localName(p.name, locale) + " is invalid." }, 400, allowedOrigin);
      subtotal += unitAmount * quantity;
      const productName = localName(p.name, locale);
      lineItems.push({
        quantity,
        price_data: {
          currency: "eur",
          unit_amount: unitAmount,
          product_data: { name: productName, description: localName(p.description, locale).slice(0, 4000) || "Terre Botanique — Maison de parfumerie" }
        }
      });
      snapshots.push({
        product_id: p.id,
        product_name: productName,
        image_url: p.image_url,
        quantity,
        unit_amount: unitAmount,
        line_total: unitAmount * quantity
      });
    }
    if (subtotal > 100000000) return json({ error: "The order amount is too large." }, 400, allowedOrigin);

    const { data: order, error: orderError } = await supabase.from("orders").insert({
      amount_subtotal: subtotal,
      amount_total: subtotal,
      currency: "eur",
      payment_status: "pending",
      fulfillment_status: "unfulfilled",
      locale
    }).select("id,order_number").single();
    if (orderError) throw orderError;
    const { error: itemsError } = await supabase.from("order_items").insert(snapshots.map(s => ({ ...s, order_id: order.id })));
    if (itemsError) {
      await supabase.from("orders").update({ payment_status: "failed" }).eq("id", order.id);
      throw itemsError;
    }

    const reservationItems = Array.from(normalized.entries()).map(([product_id, quantity]) => ({ product_id, quantity }));
    const { error: reservationError } = await supabase.rpc("reserve_order_stock", {
      p_order_id: order.id,
      p_items: reservationItems
    });
    if (reservationError) {
      await supabase.from("orders").update({ payment_status: "failed" }).eq("id", order.id);
      return json({ error: reservationError.message || "Inventory could not be reserved. Please refresh your basket." }, 409, allowedOrigin);
    }

    const stripe = new Stripe(stripeKey, { httpClient: Stripe.createFetchHttpClient() });
    const base = siteUrl.endsWith("/") ? siteUrl : siteUrl + "/";
    let session: Stripe.Checkout.Session;
    try {
      session = await stripe.checkout.sessions.create({
        mode: "payment",
        payment_method_types: ["card"],
        line_items: lineItems,
        billing_address_collection: "required",
        shipping_address_collection: { allowed_countries: shippingCountries },
        shipping_options: [{ shipping_rate: shippingRate }],
      automatic_tax: { enabled: Deno.env.get("STRIPE_AUTOMATIC_TAX") === "true" },
        phone_number_collection: { enabled: true },
        customer_creation: "always",
        expires_at: Math.floor(Date.now() / 1000) + 35 * 60,
        client_reference_id: order.id,
        metadata: { order_id: order.id, order_number: order.order_number, locale },
        success_url: base + "?checkout=success&order=" + encodeURIComponent(order.order_number),
        cancel_url: base + "?checkout=cancel&order_id=" + encodeURIComponent(order.id)
      });
    } catch (stripeError) {
      await supabase.rpc("release_order_stock", { p_order_id: order.id, p_terminal_status: "failed" });
      throw stripeError;
    }

    const { error: sessionError } = await supabase.from("orders").update({ checkout_session_id: session.id }).eq("id", order.id);
    if (sessionError) {
      try { await stripe.checkout.sessions.expire(session.id); } catch (expireError) { console.error("Could not expire orphaned Checkout session:", expireError); }
      await supabase.rpc("release_order_stock", { p_order_id: order.id, p_terminal_status: "failed" });
      throw sessionError;
    }
    return json({ url: session.url, orderNumber: order.order_number }, 200, allowedOrigin);
  } catch (error) {
    console.error("create-checkout:", error);
    return json({ error: error instanceof Error ? error.message : "Unable to start checkout." }, 500, allowedOrigin);
  }
});