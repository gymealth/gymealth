// Fonction Supabase « gymealth-ia » : reconnaît une machine de salle sur une photo avec Gemini.
// La clé Gemini reste secrète ici (secret GEMINI_API_KEY), jamais dans l'appli.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const rep = (corps: unknown, status = 200) => new Response(typeof corps === 'string' ? corps : JSON.stringify(corps), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const cle = Deno.env.get('GEMINI_API_KEY');
    if (!cle) return rep({ error: 'Clé GEMINI_API_KEY manquante' }, 500);
    const { prompt, images } = await req.json();
    if (typeof prompt !== 'string' || prompt.length > 30000) return rep({ error: 'Demande invalide' }, 400);
    const parts: unknown[] = [{ text: prompt }];
    for (const d of (Array.isArray(images) ? images : []).slice(0, 2)) {
      const m = typeof d === 'string' ? /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(d) : null;
      if (m && m[2].length < 4_000_000) parts.push({ inline_data: { mime_type: m[1], data: m[2] } });
    }
    for (const modele of ['gemini-flash-latest', 'gemini-3.8-flash', 'gemini-3.7-flash']) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${modele}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cle },
        body: JSON.stringify({ contents: [{ role: 'user', parts }], generationConfig: { responseMimeType: 'application/json' } }),
      });
      if (r.status === 404) continue;
      const j = await r.json();
      if (!r.ok) return rep({ error: j?.error?.message ?? 'Erreur Gemini' }, r.status === 429 ? 429 : 502);
      const texte = (j?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('').trim();
      const brut = texte.replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
      try { return rep(JSON.parse(brut)); } catch { return rep({ error: 'Réponse illisible' }, 502); }
    }
    return rep({ error: 'Aucun modèle Gemini disponible' }, 502);
  } catch (e) {
    return rep({ error: String((e as Error)?.message ?? e) }, 500);
  }
});
