import { createClient } from "npm:@supabase/supabase-js@2";
const allowed=new Set(["https://texasranchmeat.com","https://www.texasranchmeat.com"]);
const cors=(origin:string|null)=>({"Access-Control-Allow-Origin":origin&&allowed.has(origin)?origin:"https://texasranchmeat.com","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"});
const reply=(body:unknown,status=200,origin:string|null=null)=>new Response(JSON.stringify(body),{status,headers:{...cors(origin),"Content-Type":"application/json"}});
const hex=(bytes:ArrayBuffer)=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
Deno.serve(async req=>{
 const origin=req.headers.get("origin");
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors(origin)});
 if(req.method!=="POST")return reply({message:"Method not allowed."},405,origin);
 if(origin&&!allowed.has(origin))return reply({message:"Origin not allowed."},403,origin);
 try{
  const {token}=await req.json();
  if(typeof token!=="string"||!/^[a-f0-9]{64}$/.test(token))return reply({verified:false,message:"This verification link is invalid. Request a new email link."},400,origin);
  const url=Deno.env.get("SUPABASE_URL")!, key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const admin=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const digest=hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token)));
  const {data:record,error:lookupError}=await admin.from("email_verification_tokens").select("id,user_id,expires_at,used_at").eq("token_hash",digest).maybeSingle();
  if(lookupError)throw lookupError;
  if(!record||record.used_at||new Date(record.expires_at).getTime()<=Date.now())return reply({verified:false,message:"This verification link has expired or was already used. Sign in and request a new link."},410,origin);
  const {data:profile,error:profileError}=await admin.from("profiles").select("email").eq("id",record.user_id).maybeSingle();
  if(profileError)throw profileError;
  if(!profile?.email)return reply({verified:false,message:"We could not find the customer profile for this link. Contact support."},404,origin);
  const {data:claimed,error:claimError}=await admin.from("email_verification_tokens").update({used_at:new Date().toISOString()}).eq("id",record.id).is("used_at",null).select("id").maybeSingle();
  if(claimError)throw claimError;
  if(!claimed)return reply({verified:false,message:"This verification link has already been used. Sign in to continue."},410,origin);
  const {data:completed,error:completeError}=await admin.rpc("complete_trm_email_verification",{p_user_id:record.user_id});
  if(completeError||completed!==true)throw completeError||new Error("Profile verification could not be completed");
  return reply({verified:true,message:"Your email is verified. Sign in using your phone number and PIN to place orders."},200,origin);
 }catch(error){console.error("verify-email failed",error);return reply({verified:false,message:"We could not complete email verification. Please try again or contact support."},500,origin);}
});
