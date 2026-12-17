import { createClient } from "npm:@supabase/supabase-js@2";

const allowedOrigins = new Set(["https://texasranchmeat.com", "https://www.texasranchmeat.com"]);
const corsHeaders = (origin: string | null) => ({
  "Access-Control-Allow-Origin": origin && allowedOrigins.has(origin) ? origin : "https://texasranchmeat.com",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
});
const json = (body: unknown, status = 200, origin: string | null = null) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders(origin), "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders(req.headers.get("origin")) });
  if (req.method !== "POST") return json({ message: "Method not allowed." }, 405, req.headers.get("origin"));
  const origin = req.headers.get("origin");
  if (origin && !["https://texasranchmeat.com", "https://www.texasranchmeat.com"].includes(origin)) {
    return json({ message: "Origin not allowed." }, 403, origin);
  }
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const googleKey = Deno.env.get("GOOGLE_MAPS_API_KEY");
    if (!googleKey) return json({ message: "Address verification is not configured yet. Please contact support." }, 503, origin);
    const authHeader = req.headers.get("Authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) return json({ message: "Please sign in to verify your address." }, 401, origin);
    const authClient = createClient(url, anon, { global: { headers: { Authorization: `Bearer ${token}` } }, auth: { persistSession: false } });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) return json({ message: "Your session has expired. Please sign in again." }, 401, origin);
    const body = await req.json();
    const action = body?.action;
    let address: Record<string, unknown>;
    if (action === "validate") {
      const line = String(body.address || "").trim();
      const city = String(body.city || "").trim();
      const state = String(body.state || "").trim().toUpperCase();
      const zip = String(body.zip || "").trim();
      if (!line || !city || !/^[A-Z]{2}$/.test(state) || !/^\d{5}(-\d{4})?$/.test(zip)) {
        return json({ message: "Enter a street address, city, 2-letter state, and valid ZIP code." }, 400, origin);
      }
      address = { regionCode: "US", addressLines: [line], locality: city, administrativeArea: state, postalCode: zip };
    } else if (action === "confirm") {
      const candidate = body?.candidate;
      if (!candidate || !Array.isArray(candidate.addressLines) || !candidate.addressLines.length) {
        return json({ message: "The address suggestion is missing. Validate the address again." }, 400, origin);
      }
      address = {
        regionCode: "US",
        addressLines: candidate.addressLines.map((v: unknown) => String(v).trim()).filter(Boolean),
        locality: String(candidate.city || "").trim(),
        administrativeArea: String(candidate.state || "").trim().toUpperCase(),
        postalCode: String(candidate.zip || "").trim(),
      };
    } else {
      return json({ message: "Unsupported address verification action." }, 400, origin);
    }

    const googleResponse = await fetch("https://addressvalidation.googleapis.com/v1:validateAddress?key=" + encodeURIComponent(googleKey), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ address, enableUspsCass: true }),
    });
    const result = await googleResponse.json();
    if (!googleResponse.ok) {
      console.error("Google Address Validation API error", googleResponse.status, result?.error?.status);
      return json({ message: "Google could not validate this address right now. Please try again later." }, 502, origin);
    }
    const validation = result?.result;
    const verdict = validation?.verdict || {};
    const postal = validation?.address?.postalAddress || {};
    const lines = Array.isArray(postal.addressLines) ? postal.addressLines.map((v: unknown) => String(v)) : [];
    const location = validation?.geocode?.location;
    const granularity = verdict.validationGranularity;
    const complete = verdict.addressComplete === true;
    const premise = ["PREMISE", "SUB_PREMISE"].includes(granularity) &&
      ["PREMISE", "SUB_PREMISE"].includes(verdict.geocodeGranularity);
    const hasCoords = Number.isFinite(location?.latitude) && Number.isFinite(location?.longitude);
    const candidate = {
      addressLines: lines,
      city: String(postal.locality || ""),
      state: String(postal.administrativeArea || ""),
      zip: String(postal.postalCode || ""),
      formattedAddress: String(validation?.address?.formattedAddress || ""),
      latitude: location?.latitude,
      longitude: location?.longitude,
      validationGranularity: granularity || "OTHER",
      addressComplete: complete,
      premise,
      hasCoords,
    };
    if (!complete || !premise || !hasCoords || !candidate.addressLines.length ||
        !candidate.city || !/^[A-Z]{2}$/.test(candidate.state) || !/^\d{5}(-\d{4})?$/.test(candidate.zip)) {
      return json({
        verified: false,
        message: "We could not confirm a specific delivery address. Check the street number, unit, city, state, and ZIP code. If this is a new or rural property, contact support for a manual review.",
        candidate,
      }, 200, origin);
    }
    if (action === "validate") {
      return json({ verified: false, requiresConfirmation: true, candidate }, 200, origin);
    }

    const service = createClient(url, serviceKey, { auth: { persistSession: false } });
    const street = candidate.addressLines.join(", ");
    const { data: savedProfile, error: updateError } = await service.from("profiles").update({
      address: street,
      city: candidate.city,
      state: candidate.state,
      zip: candidate.zip,
      address_lat: candidate.latitude,
      address_lon: candidate.longitude,
      address_match: candidate.formattedAddress,
      address_verified_at: new Date().toISOString(),
    }).eq("id", authData.user.id).select("id").maybeSingle();
    if (updateError || !savedProfile) {
      console.error("Unable to save verified customer address", updateError.message);
      return json({ message: "The address was validated, but we could not save it. Please try again." }, 500, origin);
    }
    return json({ verified: true, address: candidate }, 200, origin);
  } catch (error) {
    console.error("Address verification request failed", error);
    return json({ message: "Address verification failed unexpectedly. Please try again." }, 500, req.headers.get("origin"));
  }
});
