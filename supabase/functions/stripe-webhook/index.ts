import { createClient } from "npm:@supabase/supabase-js@2";
const hex=(bytes:Uint8Array)=>Array.from(bytes).map(b=>b.toString(16).padStart(2,"0")).join("");
const safeEqual=(a:string,b:string)=>{if(a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;};
async function sign(secret:string,payload:string){const key=await crypto.subtle.importKey("raw",new TextEncoder().encode(secret),{name:"HMAC",hash:"SHA-256"},false,["sign"]);return hex(new Uint8Array(await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(payload))));}
Deno.serve(async req=>{
 if(req.method!=="POST")return new Response("Method not allowed",{status:405});
 try{
  const secret=Deno.env.get("STRIPE_WEBHOOK_SECRET");if(!secret)return new Response("Webhook is not configured",{status:503});
  const signature=req.headers.get("Stripe-Signature")||"",parts=signature.split(",").map(x=>x.split("="));
  const timestamp=parts.find(x=>x[0]==="t")?.[1],signatures=parts.filter(x=>x[0]==="v1").map(x=>x[1]);
  if(!timestamp||Math.abs(Date.now()/1000-Number(timestamp))>300)return new Response("Invalid signature timestamp",{status:400});
  const raw=await req.text(),expected=await sign(secret,timestamp+"."+raw);
  if(!signatures.some(s=>safeEqual(s,expected)))return new Response("Invalid signature",{status:400});
  const event=JSON.parse(raw);
  if(event.type==="checkout.session.expired"){
    const session=event.data.object,orderId=session.metadata?.order_id||session.client_reference_id;
    if(orderId){const service=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});const {error}=await service.from("orders").update({status:"Cancelled",updated_at:new Date().toISOString()}).eq("id",orderId).eq("payment_method","Stripe").eq("payment_status","Pending");if(error)throw error;}
  }
  if(event.type==="checkout.session.completed"&&event.data?.object?.payment_status==="paid"){
    const session=event.data.object,orderId=session.metadata?.order_id||session.client_reference_id;
    if(!orderId)return new Response("Missing order reference",{status:400});
    const service=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
    const {error}=await service.from("orders").update({payment_status:"Paid",status:"Received",updated_at:new Date().toISOString()})
      .eq("id",orderId).eq("payment_method","Stripe").eq("payment_status","Pending");
    if(error)throw error;
  }
  return new Response(JSON.stringify({received:true}),{headers:{"Content-Type":"application/json"}});
 }catch(error){console.error("Stripe webhook failed",error);return new Response("Webhook processing failed",{status:500});}
});
