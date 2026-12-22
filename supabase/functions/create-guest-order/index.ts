import { createClient } from "npm:@supabase/supabase-js@2";

const allowed = new Set(["https://texasranchmeat.com","https://www.texasranchmeat.com"]);
const headers = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin && allowed.has(origin) ? origin : "https://texasranchmeat.com",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS", "Vary": "Origin"
});
const reply = (body: unknown, status=200, origin: string|null=null) =>
  new Response(JSON.stringify(body),{status,headers:{...headers(origin),"Content-Type":"application/json"}});
Deno.serve(async req => {
  const origin=req.headers.get("origin");
  if(req.method==="OPTIONS") return new Response("ok",{headers:headers(origin)});
  if(req.method!=="POST") return reply({message:"Method not allowed."},405,origin);
  if(origin && !allowed.has(origin)) return reply({message:"Origin not allowed."},403,origin);
  try {
    const body=await req.json();
    const required=["name","email","phone","address","city","state","zip"];
    for(const key of required) if(typeof body[key]!=="string" || !body[key].trim()) return reply({message:"Complete your contact and delivery details."},400,origin);
    if(!Array.isArray(body.items)||!body.items.length) return reply({message:"Your basket is empty."},400,origin);
    if(!["Zelle","Venmo","Stripe"].includes(body.payment_method)) return reply({message:"Choose a supported payment method."},400,origin);
    if(body.payment_method==="Stripe"&&!Deno.env.get("STRIPE_SECRET_KEY")) return reply({message:"Card checkout is not configured yet. Please choose Zelle or Venmo, or contact support."},503,origin);
    const googleKey=Deno.env.get("GOOGLE_MAPS_API_KEY");
    if(!googleKey) return reply({message:"Address verification is temporarily unavailable. Please try again later."},503,origin);
    const postal=String(body.zip).trim();
    if(!/^\d{5}(-\d{4})?$/.test(postal) || !/^[A-Z]{2}$/i.test(String(body.state).trim())) return reply({message:"Enter a valid state and ZIP code."},400,origin);
    const google=await fetch("https://addressvalidation.googleapis.com/v1:validateAddress?key="+encodeURIComponent(googleKey),{
      method:"POST",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({address:{regionCode:"US",addressLines:[String(body.address).trim()],locality:String(body.city).trim(),administrativeArea:String(body.state).trim().toUpperCase(),postalCode:postal},enableUspsCass:true})
    });
    const checked=await google.json();
    if(!google.ok) return reply({message:"Google could not validate this address. Please try again."},502,origin);
    const result=checked?.result||{},verdict=result.verdict||{},p=result.address?.postalAddress||{},loc=result.geocode?.location||{};
    const gran=verdict.validationGranularity;
    const premise=["PREMISE","SUB_PREMISE"].includes(gran)&&["PREMISE","SUB_PREMISE"].includes(verdict.geocodeGranularity);
    if(verdict.addressComplete!==true||!premise||!Number.isFinite(loc.latitude)||!Number.isFinite(loc.longitude))
      return reply({message:"We could not verify a specific street address. Check the street number, unit, city, state, and ZIP."},422,origin);
    const street=(p.addressLines||[]).join(", ");
    if(!street||!p.locality||!p.administrativeArea||!p.postalCode) return reply({message:"Google returned an incomplete address. Please correct it and try again."},422,origin);
    const supabase=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
    const {data:orderId,error}=await supabase.rpc("place_guest_order",{
      p_items:body.items,p_payment_method:body.payment_method,p_name:body.name,p_email:body.email,p_phone:body.phone,
      p_address:street,p_city:p.locality,p_state:p.administrativeArea,p_zip:p.postalCode,
      p_lat:loc.latitude,p_lon:loc.longitude
    });
    if(error) throw error;
    if(body.payment_method==="Stripe"){
      const {data:order,error:readError}=await supabase.from("orders").select("total").eq("id",orderId).single();
      if(readError||!order) throw new Error("Your order was reserved, but card checkout could not be prepared. Contact support with order "+String(orderId).slice(0,8)+".");
      const form=new URLSearchParams();
      form.set("mode","payment");form.set("success_url","https://texasranchmeat.com/?checkout=success&session_id={CHECKOUT_SESSION_ID}");
      form.set("cancel_url","https://texasranchmeat.com/?checkout=cancelled&order_id="+encodeURIComponent(orderId));
      form.set("client_reference_id",orderId);form.set("customer_email",String(body.email).trim());
      form.set("line_items[0][price_data][currency]","usd");
      form.set("line_items[0][price_data][product_data][name]","Texas Ranch Meat order "+String(orderId).slice(0,8).toUpperCase());
      form.set("line_items[0][price_data][unit_amount]",String(Math.round(Number(order.total)*100)));
      form.set("line_items[0][quantity]","1");
      form.set("metadata[order_id]",orderId);form.set("payment_intent_data[metadata][order_id]",orderId);
      const stripe=await fetch("https://api.stripe.com/v1/checkout/sessions",{method:"POST",headers:{"Authorization":"Bearer "+Deno.env.get("STRIPE_SECRET_KEY"),"Content-Type":"application/x-www-form-urlencoded"},body:form});
      const session=await stripe.json();
      if(!stripe.ok||!session.url){await supabase.from("orders").update({status:"Cancelled",updated_at:new Date().toISOString()}).eq("id",orderId).eq("payment_status","Pending");throw new Error("Card checkout could not be started. Please try Zelle or Venmo, or contact support.");}
      return reply({order_id:orderId,payment_status:"Pending",payment_method:"Stripe",checkout_url:session.url,
        message:"Continue to Stripe to complete payment."},200,origin);
    }
    return reply({order_id:orderId,payment_status:"Pending",payment_method:body.payment_method,
      message:"Your order is reserved and awaiting payment confirmation. It is not accepted for fulfillment until payment is confirmed."},200,origin);
  } catch(error) {
    console.error("Guest checkout failed",error);
    return reply({message:error instanceof Error?error.message:"We could not place your order. Please try again."},400,origin);
  }
});
