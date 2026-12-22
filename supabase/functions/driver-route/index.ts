import { createClient } from "npm:@supabase/supabase-js@2";
const HUB={latitude:32.917,longitude:-96.972};
const ORIGINS=new Set(["https://texasranchmeat.com","https://www.texasranchmeat.com"]);
const headers=(origin:string|null)=>({"Access-Control-Allow-Origin":origin&&ORIGINS.has(origin)?origin:"https://texasranchmeat.com","Access-Control-Allow-Headers":"authorization, x-client-info, apikey, content-type","Access-Control-Allow-Methods":"POST, OPTIONS","Vary":"Origin"});
const reply=(body:unknown,status=200,origin:string|null=null)=>new Response(JSON.stringify(body),{status,headers:{...headers(origin),"Content-Type":"application/json"}});
Deno.serve(async req=>{
 const origin=req.headers.get("origin");
 if(req.method==="OPTIONS")return new Response("ok",{headers:headers(origin)});
 if(req.method!=="POST")return reply({message:"Method not allowed."},405,origin);
 if(origin&&!ORIGINS.has(origin))return reply({message:"Origin not allowed."},403,origin);
 try{
  const token=(req.headers.get("Authorization")||"").replace(/^Bearer\s+/i,"");
  if(!token)return reply({message:"Sign in required."},401,origin);
  const url=Deno.env.get("SUPABASE_URL")!,anon=Deno.env.get("SUPABASE_ANON_KEY")!,serviceKey=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,googleKey=Deno.env.get("GOOGLE_MAPS_API_KEY");
  if(!googleKey)return reply({message:"Google Routes API key is not configured."},503,origin);
  const auth=createClient(url,anon,{global:{headers:{Authorization:"Bearer "+token}},auth:{persistSession:false}});
  const {data:authData,error:authError}=await auth.auth.getUser(token);
  if(authError||!authData.user)return reply({message:"Session expired. Sign in again."},401,origin);
  const service=createClient(url,serviceKey,{auth:{persistSession:false}});
  const {data:admin}=await service.from("admin_users").select("user_id").eq("user_id",authData.user.id).maybeSingle();
  if(!admin)return reply({message:"Administrator access required."},403,origin);
  const body=await req.json(),ids=Array.isArray(body?.orderIds)?[...new Set(body.orderIds.map((x:unknown)=>String(x)))]:[];
  if(!ids.length||ids.length>9||ids.some((x:string)=>!/^[0-9a-f-]{36}$/i.test(x)))return reply({message:"Select between 1 and 9 valid orders per driver route."},400,origin);
  const {data:orders,error}=await service.from("orders").select("id,status,payment_status,delivery_address,delivery_distance_miles,guest_name,guest_address_lat,guest_address_lon,profiles(full_name,address_lat,address_lon,address_verified_at)").in("id",ids);
  if(error)throw error;
  if(!orders||orders.length!==ids.length)return reply({message:"One or more selected orders could not be found."},404,origin);
  const stops=orders.map(o=>({id:o.id,name:o.profiles?.full_name||o.guest_name||"Customer",address:o.delivery_address,latitude:Number(o.profiles?.address_lat??o.guest_address_lat),longitude:Number(o.profiles?.address_lon??o.guest_address_lon),status:o.status,paymentStatus:o.payment_status,distanceMiles:Number(o.delivery_distance_miles),verified:!!(o.profiles?.address_verified_at||(Number.isFinite(Number(o.guest_address_lat))&&Number.isFinite(Number(o.guest_address_lon))))}));
  if(stops.some(s=>!["Received","Packaged"].includes(s.status)||s.paymentStatus!=="Paid"||!Number.isFinite(s.latitude)||!Number.isFinite(s.longitude)||!s.address||!Number.isFinite(s.distanceMiles)||s.distanceMiles>35||!s.verified))return reply({message:"Only open orders with verified addresses inside the 35-mile service radius can be routed."},400,origin);
  const waypoint=(latitude:number,longitude:number)=>({location:{latLng:{latitude,longitude}}});
  const request={origin:waypoint(HUB.latitude,HUB.longitude),destination:waypoint(HUB.latitude,HUB.longitude),intermediates:stops.map(s=>waypoint(s.latitude,s.longitude)),travelMode:"DRIVE",routingPreference:"TRAFFIC_AWARE_OPTIMAL",optimizeWaypointOrder:true,computeAlternativeRoutes:false};
  const response=await fetch("https://routes.googleapis.com/directions/v2:computeRoutes",{method:"POST",headers:{"Content-Type":"application/json","X-Goog-Api-Key":googleKey,"X-Goog-FieldMask":"routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline,routes.optimizedIntermediateWaypointIndex"},body:JSON.stringify(request)});
  const result=await response.json();
  if(!response.ok||!result?.routes?.[0]){console.error("Google Routes API error",response.status,result?.error?.status);return reply({message:"Google could not optimize this route. Check Routes API activation and billing."},502,origin);}
  const route=result.routes[0],order=route.optimizedIntermediateWaypointIndex||stops.map((_:unknown,i:number)=>i);
  const ordered=order.map((i:number)=>stops[i]);
  const meters=Number(route.distanceMeters||0),seconds=Number(String(route.duration||"0s").replace("s",""));
  return reply({stops:ordered,encodedPolyline:route.polyline?.encodedPolyline,distanceText:(meters/1609.344).toFixed(1)+" miles",durationText:Math.round(seconds/60)+" min"},200,origin);
 }catch(error){console.error("Driver route generation failed",error);return reply({message:"Unable to generate the driver route."},500,origin);}
});
