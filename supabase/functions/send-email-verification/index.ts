import { createClient } from "npm:@supabase/supabase-js@2";
const allowed = new Set(["https://texasranchmeat.com","https://www.texasranchmeat.com"]);
const headers = (origin:string|null) => ({
  "Access-Control-Allow-Origin": origin && allowed.has(origin) ? origin : "https://texasranchmeat.com",
  "Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"
});
const reply=(body:unknown,status=200,origin:string|null=null)=>new Response(JSON.stringify(body),{status,headers:{...headers(origin),"Content-Type":"application/json"}});
const hex=(bytes:ArrayBuffer)=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,"0")).join("");
const escapeHtml=(s:string)=>s.replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
Deno.serve(async req=>{
 const origin=req.headers.get("origin");
 if(req.method==="OPTIONS")return new Response("ok",{headers:headers(origin)});
 if(req.method!=="POST")return reply({message:"Method not allowed."},405,origin);
 if(origin&&!allowed.has(origin))return reply({message:"Origin not allowed."},403,origin);
 try{
  const url=Deno.env.get("SUPABASE_URL")!, anon=Deno.env.get("SUPABASE_ANON_KEY")!, serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const resendKey=Deno.env.get("RESEND_API_KEY"), from=Deno.env.get("RESEND_FROM_EMAIL")||"orders@texasranchmeat.com", base=(Deno.env.get("APP_BASE_URL")||"https://texasranchmeat.com").replace(/\/$/,"");
  if(!resendKey)return reply({message:"Email delivery is not configured yet. Please contact orders@texasranchmeat.com."},503,origin);
  const bearer=req.headers.get("Authorization")||"";
  if(!bearer.startsWith("Bearer "))return reply({message:"Please sign in before requesting an email verification link."},401,origin);
  const auth=createClient(url,anon,{global:{headers:{Authorization:bearer}},auth:{persistSession:false}});
  const {data:{user},error:authError}=await auth.auth.getUser();
  if(authError||!user)return reply({message:"Your session has expired. Please sign in again."},401,origin);
  const admin=createClient(url,serviceKey,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data:profile,error:profileError}=await admin.from("profiles").select("email,email_verified_at").eq("id",user.id).maybeSingle();
  if(profileError)throw profileError;
  if(!profile?.email)return reply({message:"Add a valid email address to your profile before requesting verification."},400,origin);
  if(profile.email_verified_at)return reply({message:"Your email address is already verified."},409,origin);
  const {count,error:rateError}=await admin.from("email_verification_tokens").select("id",{count:"exact",head:true}).eq("user_id",user.id).gte("created_at",new Date(Date.now()-60*60*1000).toISOString());
  if(rateError)throw rateError;
  if((count||0)>=5)return reply({message:"For your security, verification emails are limited to five per hour. Please try again later."},429,origin);
  const raw=new Uint8Array(32);crypto.getRandomValues(raw);
  const token=Array.from(raw,b=>b.toString(16).padStart(2,"0")).join("");
  const digest=hex(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(token)));
  const now=new Date(), expires=new Date(now.getTime()+24*60*60*1000);
  const {error:insertError}=await admin.from("email_verification_tokens").insert({user_id:user.id,token_hash:digest,expires_at:expires.toISOString()});
  if(insertError)throw insertError;
  const verifyUrl=base+"/?verify_email="+encodeURIComponent(token);
  const name=escapeHtml(String(user.user_metadata?.full_name||"there"));
  const response=await fetch("https://api.resend.com/emails",{method:"POST",headers:{"Authorization":"Bearer "+resendKey,"Content-Type":"application/json"},body:JSON.stringify({
   from:"Texas Ranch Meat <"+from+">",to:[profile.email],subject:"Verify your Texas Ranch Meat email address",
   html:'<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#20372b"><h1>Welcome to Texas Ranch Meat</h1><p>Hello '+name+',</p><p>Confirm your email address to enable order placement. You can already sign in using your phone number and PIN.</p><p><a href="'+verifyUrl+'" style="display:inline-block;padding:14px 22px;background:#244b38;color:#fff;text-decoration:none;border-radius:6px">Verify my email</a></p><p>This link expires in 24 hours and can be used once. If you did not create this account, you can ignore this email.</p><p>Texas Ranch Meat<br>orders@texasranchmeat.com</p></div>',
   text:"Hello "+String(user.user_metadata?.full_name||"there")+", verify your email to enable order placement: "+verifyUrl+" . This link expires in 24 hours and can be used once."
  })});
  if(!response.ok){const detail=await response.text();console.error("Resend API rejected verification email",response.status,detail.slice(0,500));await admin.from("email_verification_tokens").delete().eq("token_hash",digest);return reply({message:"We could not send the verification email right now. Please try again shortly or contact support."},502,origin);}
  return reply({sent:true,message:"Verification email sent. Check your inbox and spam folder."},200,origin);
 }catch(error){console.error("send-email-verification failed",error);return reply({message:"Email verification could not be started. Please try again later."},500,origin);}
});
