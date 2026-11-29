const SUPABASE_URL = "https://faocnqcqfwlsvieybwgo.supabase.co";
const SUPABASE_KEY = "sb_publishable_tQVgH4aunfpuLahKwfPHVA_qQ2CYjtL";

window.sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

window.hashPassword = async function (str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, "0")).join("");
};