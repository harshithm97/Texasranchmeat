import { createClient } from "npm:@supabase/supabase-js@2";
const allowed=new Set(["https://texasranchmeat.com","https://www.texasranchmeat.com"]);
const cors=(origin:string|null)=>({"Access-Control-Allow-Origin":origin&&allowed.has(origin)?origin:"https://texasranchmeat.com","Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"});
const reply=(body:unknown,status=200,origin:string|null=null)=>new Response(JSON.stringify(body),{status,headers:{...cors(origin),"Content-Type":"application/json"}});
Deno.serve(async req=>{
 const origin=req.headers.get("origin");if(req.method==="OPTIONS")return new Response("ok",{headers:cors(origin)});
 if(req.method!=="POST")return reply({message:"Method not allowed."},405,origin);
 if(origin&&!allowed.has(origin))return reply({message:"Origin not allowed."},403,origin);
 try{
  const body=await req.json(),id=String(body.order_id||"");
  if(!/^[0-9a-f-]{36}$/i.test(id))return reply({message:"A valid order reference is required."},400,origin);
  const db=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,{auth:{persistSession:false}});
  const [{data:order,error:orderError},{data:settings,error:settingsError}]=await Promise.all([
   db.from("orders").select("id,total,payment_method,payment_status,status").eq("id",id).maybeSingle(),
   db.from("payment_settings").select("zelle_link,zelle_qr_path").eq("id","default").maybeSingle()
  ]);
  if(orderError)throw orderError;if(settingsError)throw settingsError;
  if(!order||order.status!=="Awaiting Payment"||order.payment_status!=="Pending")return reply({message:"This order is not awaiting payment. If you have already paid, contact orders@texasranchmeat.com."},404,origin);
  let qrUrl=null;
  if(settings?.zelle_qr_path){const {data}=db.storage.from("payment-assets").getPublicUrl(settings.zelle_qr_path);qrUrl=data.publicUrl;}
  return reply({order:{total:order.total,payment_method:order.payment_method},settings:{zelle_link:settings?.zelle_link||null,zelle_qr_url:qrUrl}},200,origin);
 }catch(e){console.error("Payment details lookup failed",e);return reply({message:"Payment details are temporarily unavailable."},500,origin);}
});
