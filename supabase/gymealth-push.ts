// Gymealth : les notifications de l'appli installée depuis le site.
// À créer dans Supabase > Edge Functions > « Deploy a new function » > « Via Editor », nom : gymealth-push,
// et décocher « Verify JWT » (« Enforce JWT verification ») : la fonction vérifie elle-même qui appelle.
// Elle crée ses clés (VAPID) toute seule au premier appel et les garde dans la table gym_push_cles (illisible depuis l'appli).
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } });
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const json = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

let pret: string | null = null;
async function cles(): Promise<string> {
  if (pret) return pret;
  const lu = await sb.from('gym_push_cles').select('pub,priv').eq('id', 1).maybeSingle(); if (lu.error) throw new Error('lecture des clés : ' + lu.error.message);
  let data = lu.data;
  if (!data) {
    const k = webpush.generateVAPIDKeys();
    const ec = await sb.from('gym_push_cles').upsert({ id: 1, pub: k.publicKey, priv: k.privateKey }, { onConflict: 'id', ignoreDuplicates: true }); if (ec.error) throw new Error('écriture des clés : ' + ec.error.message);
    const re = await sb.from('gym_push_cles').select('pub,priv').eq('id', 1).single(); if (re.error) throw new Error('relecture des clés : ' + re.error.message); data = re.data;
  }
  webpush.setVapidDetails('mailto:gymealth@users.noreply.github.com', data!.pub, data!.priv);
  return (pret = data!.pub);
}
async function qui(req: Request): Promise<string | null> {
  const t = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, ''); if (!t) return null;
  const { data } = await sb.auth.getUser(t); return data?.user?.id ?? null;
}
const propre = (x: unknown, n: number) => (typeof x === 'string' ? x.slice(0, n) : '');

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  let b: any = {}; try { b = await req.json(); } catch { /* vide */ }
  try {
    if (b.action === 'cle') return json({ cle: await cles() });
    if (b.action === 'envoyer') {
      await cles(); const now = Date.now(); let n = 0;
      const { data: L } = await sb.from('gym_push').select('owner,sub,rappels');
      for (const x of L ?? []) {
        const R: any[] = Array.isArray(x.rappels) ? x.rappels : [], dus = R.filter((r) => r.t <= now && r.t > now - 30 * 60e3), reste = R.filter((r) => r.t > now);
        for (const r of dus) {
          try { await webpush.sendNotification(x.sub, JSON.stringify({ titre: r.titre, texte: r.texte }), { TTL: 3600 }); n++; }
          catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) { await sb.from('gym_push').delete().eq('owner', x.owner); break; } }
        }
        if (reste.length !== R.length) await sb.from('gym_push').update({ rappels: reste }).eq('owner', x.owner);
      }
      return json({ envoyees: n });
    }
    const uid = await qui(req); if (!uid) return json({ erreur: 'connexion' }, 401);
    if (b.action === 'abonner') { if (!b.sub?.endpoint) return json({ erreur: 'abonnement' }, 400); await sb.from('gym_push').upsert({ owner: uid, sub: b.sub, maj: new Date().toISOString() }); return json({ ok: true }); }
    if (b.action === 'rappels') {
      const R = (Array.isArray(b.rappels) ? b.rappels : []).slice(0, 120).filter((r: any) => typeof r?.t === 'number').map((r: any) => ({ t: r.t, titre: propre(r.titre, 80), texte: propre(r.texte, 200) }));
      await sb.from('gym_push').update({ rappels: R, maj: new Date().toISOString() }).eq('owner', uid); return json({ ok: true, n: R.length });
    }
    if (b.action === 'desabonner') { await sb.from('gym_push').delete().eq('owner', uid); return json({ ok: true }); }
    return json({ erreur: 'action' }, 400);
  } catch (e) { return json({ erreur: String((e as any)?.message ?? e) }, 500); }
});
