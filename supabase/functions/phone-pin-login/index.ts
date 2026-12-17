import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
const cors={"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS"};
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{...cors,"Content-Type":"application/json"}});
const normalize=(value:unknown)=>{const d=String(value??"").replace(/\\D/g,"");if(d.length===10)return "+1"+d;if(d.length===11&&d.startsWith("1"))return "+"+d;return "";};
Deno.serve(async(req)=>{
 if(req.method==="OPTIONS")return new Response("ok",{headers:cors});
 if(req.method!=="POST")return json({error:"Method not allowed."},405);
 try{
  const body=await req.json();const phone=normalize(body.phone);const pin=String(body.pin??"");
  if(!phone||!/^[0-9]{6,12}$/.test(pin))return json({error:"Phone or PIN is incorrect, or the account is not verified."},401);
  const url=Deno.env.get("SUPABASE_URL")??"";const service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")??"";const anon=Deno.env.get("SUPABASE_ANON_KEY")??"";
  if(!url||!service||!anon)return json({error:"Authentication service is not configured."},503);
  const admin=createClient(url,service,{auth:{persistSession:false,autoRefreshToken:false}});
  const ip=(req.headers.get("x-forwarded-for")??req.headers.get("cf-connecting-ip")??"unknown").split(",")[0].trim();
  const {data:allowed,error:limitError}=await admin.rpc("consume_phone_pin_attempt",{p_phone:phone,p_ip:ip});
  if(limitError)throw limitError;if(allowed!==true)return json({error:"Too many sign-in attempts. Try again in 15 minutes."},429);
  const {data:profile,error:profileError}=await admin.from("profiles").select("email,email_verified_at").eq("phone",phone).maybeSingle();
  if(profileError)throw profileError;
  if(!profile?.email||!profile.email_verified_at)return json({error:"Phone or PIN is incorrect, or the account is not verified."},401);
  const auth=createClient(url,anon,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error}=await auth.auth.signInWithPassword({email:profile.email,password:pin});
  if(error||!data.session)return json({error:"Phone or PIN is incorrect, or the account is not verified."},401);
  return json({session:data.session,user:data.user});
 }catch(error){console.error("phone-pin-login failed:",error instanceof Error?error.message:"unknown");return json({error:"Sign-in is temporarily unavailable. Please try again."},500);}
});
