import {createClient} from "npm:@supabase/supabase-js@2";
const H={"Access-Control-Allow-Headers":"authorization,apikey,content-type,x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"};
const esc=(x:unknown)=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
const eur=(n:number)=>(Number(n||0)/100).toFixed(2)+" €";
const out=(v:unknown,s:number,o:string)=>new Response(JSON.stringify(v),{status:s,headers:{...H,"Access-Control-Allow-Origin":o,"Content-Type":"application/json"}});
async function send(key:string,from:string,to:string,subject:string,html:string){const r=await fetch("https://api.resend.com/emails",{method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json"},body:JSON.stringify({from,to:[to],subject,html})});if(!r.ok)throw new Error("Email provider error "+r.status);}
Deno.serve(async req=>{
 const site=Deno.env.get("SITE_URL")||"",origin=req.headers.get("origin")||"",allowed=site?new URL(site).origin:"";
 if(req.method==="OPTIONS")return new Response("ok",{headers:{...H,"Access-Control-Allow-Origin":origin===allowed?origin:allowed}});
 if(req.method!=="POST")return out({error:"Method not allowed"},405,allowed);
 if(!allowed||origin!==allowed)return out({error:"Origin not allowed"},403,allowed);
 const url=Deno.env.get("SUPABASE_URL")||"",anon=Deno.env.get("SUPABASE_ANON_KEY")||"",service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")||"",key=Deno.env.get("RESEND_API_KEY")||"",owner=Deno.env.get("OWNER_EMAIL")||"",from=Deno.env.get("EMAIL_FROM")||"";
 if(!url||!anon||!service)return out({error:"Authentication is not configured"},503,allowed);
 if(!key||!owner||!from)return out({error:"Email service is not configured"},503,allowed);
 const auth=req.headers.get("authorization")||"";
 if(!auth.startsWith("Bearer "))return out({error:"Sign in as the owner first"},401,allowed);
 try{
  const userDb=createClient(url,anon,{global:{headers:{Authorization:auth}},auth:{persistSession:false,autoRefreshToken:false}});
  const {data:userData,error:userError}=await userDb.auth.getUser();
  if(userError||!userData.user)return out({error:"Session expired. Sign in again."},401,allowed);
  const {data:isAdmin,error:roleError}=await userDb.rpc("is_admin");
  if(roleError||isAdmin!==true)return out({error:"Administrator permission required"},403,allowed);
  const body=await req.json(),id=String(body?.order_id||"");
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))return out({error:"Invalid order ID"},400,allowed);
  const db=createClient(url,service,{auth:{persistSession:false}});
  const {data:order,error}=await db.from("orders").select("*,order_items(*)").eq("id",id).single();
  if(error||!order)return out({error:"Order not found"},404,allowed);
  if(order.payment_status!=="paid")return out({error:"Only paid orders can receive confirmation emails"},409,allowed);
  const items=(order.order_items||[]).map((x:any)=>"<tr><td>"+esc(x.product_name)+" × "+x.quantity+"</td><td>"+eur(x.line_total)+"</td></tr>").join("");
  const a=order.shipping_address?.address||order.shipping_address||{};
  const address=[order.shipping_address?.name||order.customer_name,a.line1,a.line2,a.postal_code,a.city,a.country].filter(Boolean).join(", ");
  const html="<main style='font:14px Arial;max-width:620px;margin:auto;color:#39251f'><h1>Terre Botanique</h1><h2>Commande "+esc(order.order_number)+"</h2><p>Votre paiement a été confirmé. Merci pour votre commande.</p><table style='width:100%'>"+items+"</table><h3>Total payé : "+eur(order.amount_total)+"</h3><h3>Livraison</h3><p>"+esc(address)+"</p><p>"+esc(order.customer_email)+" · "+esc(order.customer_phone)+"</p></main>";
  const to=[owner,order.customer_email].filter((v,i,a)=>v&&a.indexOf(v)===i),subject="Votre commande Terre Botanique — "+order.order_number;
  const results=await Promise.allSettled(to.map(email=>send(key,from,email,subject,html)));
  const failed=results.some(r=>r.status==="rejected");
  const {error:updateError}=await db.from("orders").update({email_status:failed?"failed":"sent"}).eq("id",id);
  if(updateError)throw updateError;
  if(failed)return out({error:"One or more emails failed. Try again."},502,allowed);
  return out({sent:true,order_number:order.order_number},200,allowed);
 }catch(e){console.error("resend-order-email",e);return out({error:e instanceof Error?e.message:"Email could not be sent"},500,allowed);}
});