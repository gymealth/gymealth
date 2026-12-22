// Gymealth : les notifications de l'appli installée depuis le site.
// À créer dans Supabase > Edge Functions > « Deploy a new function » > « Via Editor », nom : gymealth-push,
// et décocher « Verify JWT » (« Enforce JWT verification ») : la fonction vérifie elle-même qui appelle.
// Elle crée ses clés (VAPID) toute seule au premier appel et les garde dans la table gym_push_cles (illisible depuis l'appli).
//
// Ce qu'elle fait :
//  - les rappels programmés par l'appli (séance, eau, flamme…), envoyés à l'heure par la tâche « envoyer » (toutes les 5 min) ;
//  - le bilan du dimanche, recalculé ici au moment de l'envoyer, avec les séances enregistrées sur le compte ;
//  - les notifications entre amis (bravo, réaction, petit mot, demande d'ami, record). Le texte est écrit ici, jamais par l'appli,
//    on vérifie que les deux personnes sont bien amies, et le nombre d'envois est limité.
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
// Les caractères de contrôle et invisibles sont retirés de tout ce qui vient d'un utilisateur.
const SALE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
const propre = (x: unknown, n: number) => (typeof x === 'string' ? x.replace(SALE, ' ').trim().slice(0, n) : '');
const s = (n: number) => (n > 1 ? 's' : '');

// Le même code d'ami que dans l'appli.
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function codeDe(uid: string): string { let h = 2166136261; for (const c of uid) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; } let r = ''; for (let k = 0; k < 6; k++) { r += ALPHA[h % 32]; h = Math.floor(h / 32) ^ (k * 2654435761 >>> 0); h >>>= 0; } return r; }

/** Envoie à un téléphone. Rend false si l'abonnement n'existe plus (il est alors effacé). */
async function pousser(owner: string, sub: unknown, m: { titre: string; texte: string; url?: string; tag?: string }): Promise<boolean> {
  try { await webpush.sendNotification(sub as any, JSON.stringify(m), { TTL: 3600 }); return true; }
  catch (e: any) { if (e?.statusCode === 404 || e?.statusCode === 410) { await sb.from('gym_push').delete().eq('owner', owner); return false; } return true; }
}

// ---------- le bilan du dimanche, refait au moment de l'envoi
async function bilan(owner: string, r: any): Promise<{ titre: string; texte: string }> {
  const b = r.b ?? {}, l = Number(b.l), vise = Math.max(1, Math.min(14, Number(b.vise) || 1)), nom = propre(b.nom, 30);
  if (!Number.isFinite(l) || typeof b.pre !== 'string' || !/^([a-z0-9]{1,12}-)?$/i.test(b.pre)) return { titre: r.titre, texte: r.texte };
  const depuis = new Date(l - 864e5).toISOString();
  const { data, error } = await sb.from('docs').select('data').eq('path', `data/users/${owner}/lists/${b.pre}seances`).gte('updated_at', depuis).limit(200);
  if (error) return { titre: r.titre, texte: r.texte };
  const sem = (data ?? []).map((x: any) => x.data).filter((x: any) => x && !x.exemple && typeof x.fin === 'number' && x.fin >= l && x.fin <= r.t + 60e3 && Array.isArray(x.exos));
  // Les mêmes séances que celles comptées par l'appli : son texte (records, flamme, tonnes) est exact, on le garde.
  if (sem.length === Number(b.n)) return { titre: r.titre, texte: r.texte };
  const series = sem.reduce((n: number, x: any) => n + x.exos.reduce((m: number, e: any) => m + (Array.isArray(e?.series) ? e.series.length : 0), 0), 0);
  const avec = (p: string) => (nom ? `${nom}, ${p.charAt(0).toLowerCase()}${p.slice(1)}` : p);
  if (!sem.length) return { titre: avec('Nouvelle semaine demain'), texte: `${vise} séance${s(vise)} au programme. On commence lundi ?` };
  const ok = sem.length >= vise;
  return {
    titre: avec(ok ? `Semaine réussie : ${sem.length}/${vise} séances 💪` : `Ta semaine : ${sem.length}/${vise} séance${s(vise)}`),
    texte: `${series} série${s(series)} au total. ` + (ok ? 'Repose-toi bien.' : `La semaine prochaine, on vise ${vise}.`),
  };
}

// ---------- entre amis
const REAC: Record<string, string> = { '🔥': 'Bravo', '💪': 'Costaud', '👏': 'Bien joué', '😮': 'Impressionnant' };
async function annuaire(champ: 'id' | 'code', v: string): Promise<{ uid: string; pseudo: string } | null> {
  const q = sb.from('docs').select('id,data').eq('path', 'annuaire'); const { data } = await (champ === 'id' ? q.eq('id', v) : q.eq('data->>code', v)).limit(1);
  const d = data?.[0]; return d ? { uid: d.id, pseudo: propre(d.data?.pseudo, 30) || 'Un ami' } : null;
}
/** a a ajouté b : la fiche de a peut être lue par b. */
async function aAjoute(a: string, b: string): Promise<boolean> {
  const { data } = await sb.from('docs').select('data').eq('path', 'classement').eq('id', a).maybeSingle();
  const L = data?.data?.lecteurs; return Array.isArray(L) && L.includes(b);
}
/** Combien de fois « de » a déjà envoyé ce genre de notification depuis « depuis ». */
async function deja(de: string, cle: string, depuis: number): Promise<number> {
  const { count } = await sb.from('gym_push_envois').select('de', { count: 'exact', head: true }).eq('de', de).like('cle', cle).gte('t', new Date(depuis).toISOString());
  return count ?? 0;
}
async function ami(de: string, b: any): Promise<Record<string, unknown>> {
  const type = String(b.type ?? ''), now = Date.now();
  if (!['bravo', 'reaction', 'mot', 'demande', 'accepte', 'record'].includes(type)) return { erreur: 'type' };
  if (await deja(de, '%', now - 864e5) >= 80) return { ok: false, raison: 'limite du jour' };
  const moi = await annuaire('id', de); if (!moi) return { ok: false, raison: 'partage désactivé' };
  const P = moi.pseudo;

  // Le record : à tous mes amis (ceux qui m'ont ajouté et que j'ai ajoutés), 3 fois par jour au plus.
  if (type === 'record') {
    if (await deja(de, 'record', now - 864e5) >= 3) return { ok: false, raison: 'limite' };
    const { data } = await sb.from('docs').select('data').eq('path', 'classement').eq('id', de).maybeSingle();
    const L: string[] = (Array.isArray(data?.data?.lecteurs) ? data!.data.lecteurs : []).filter((x: unknown) => typeof x === 'string').slice(0, 50);
    const ex = propre(b.ex, 40); let n = 0;
    for (const u of L) if (await aAjoute(u, de) && await envoyerA(u, { titre: `🏆 ${P} a battu un record`, texte: ex ? `Sur ${ex}. Envoie-lui un bravo !` : 'Envoie-lui un bravo !', url: '#amis', tag: 'record-' + de })) n++;
    await sb.from('gym_push_envois').insert({ de, pour: de, cle: 'record' }); return { ok: true, n };
  }

  const cible = await annuaire('code', propre(b.pour, 6).toUpperCase()); if (!cible || cible.uid === de) return { ok: false, raison: 'inconnu' };
  const pour = cible.uid, cle = `${type}:${pour}`;
  let m: { titre: string; texte: string; url: string; tag: string };
  if (type === 'demande') {
    if (await deja(de, cle, now - 7 * 864e5) >= 1) return { ok: false, raison: 'déjà demandé' };
    m = { titre: `${P} veut être ton ami`, texte: 'Ouvre l’onglet Amis pour accepter.', url: '#amis', tag: 'demande-' + de };
  } else if (type === 'accepte') {
    // On ne prévient que si l'autre avait vraiment envoyé une demande.
    const { data } = await sb.from('docs').select('id').eq('path', `foyer/ami-${codeDe(de)}/demandes`).eq('id', pour).maybeSingle();
    if (!data || await deja(de, cle, now - 7 * 864e5) >= 1) return { ok: false, raison: 'pas de demande' };
    m = { titre: `${P} a accepté ta demande`, texte: 'Vous voyez maintenant vos séances. Envoie-lui un premier bravo !', url: '#amis', tag: 'accepte-' + de };
  } else {
    // Bravo, réaction, mot : seulement si l'autre m'a ajouté (sinon je ne vois pas ses séances).
    if (!await aAjoute(pour, de)) return { ok: false, raison: 'pas amis' };
    if (await deja(de, `%:${pour}`, now - 10 * 60e3) >= (type === 'mot' ? 3 : 2)) return { ok: false, raison: 'limite' };
    if (type === 'mot') { const mot = propre(b.mot, 120); if (!mot) return { erreur: 'mot' }; m = { titre: `💬 ${P} a écrit sur ta séance`, texte: mot, url: '#amis', tag: 'mot-' + de }; }
    else { const r = type === 'bravo' ? '🔥' : (REAC[b.r] ? b.r : '🔥');
      m = type === 'bravo' ? { titre: `🔥 ${P} t’envoie un bravo`, texte: 'Pour ta séance. Continue comme ça !', url: '#amis', tag: 'reac-' + de } : { titre: `${r} ${P} a réagi à ta séance`, texte: `« ${REAC[r]} »`, url: '#amis', tag: 'reac-' + de }; }
  }
  await sb.from('gym_push_envois').insert({ de, pour, cle });
  return { ok: true, n: (await envoyerA(pour, m)) ? 1 : 0 };
}
async function envoyerA(owner: string, m: { titre: string; texte: string; url: string; tag: string }): Promise<boolean> {
  const { data } = await sb.from('gym_push').select('sub,amis').eq('owner', owner).maybeSingle();
  if (!data?.sub || data.amis === false) return false;
  await cles(); return pousser(owner, data.sub, m);
}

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
          const m = r.k === 'bilan' ? await bilan(x.owner, r) : { titre: r.titre, texte: r.texte };
          if (await pousser(x.owner, x.sub, m)) n++; else break;
        }
        if (reste.length !== R.length) await sb.from('gym_push').update({ rappels: reste }).eq('owner', x.owner);
      }
      // Le journal des envois entre amis ne sert qu'à limiter : on oublie après 8 jours.
      await sb.from('gym_push_envois').delete().lt('t', new Date(now - 8 * 864e5).toISOString());
      return json({ envoyees: n });
    }
    const uid = await qui(req); if (!uid) return json({ erreur: 'connexion' }, 401);
    if (b.action === 'abonner') { if (!b.sub?.endpoint) return json({ erreur: 'abonnement' }, 400); await sb.from('gym_push').upsert({ owner: uid, sub: b.sub, maj: new Date().toISOString() }); return json({ ok: true }); }
    if (b.action === 'rappels') {
      const R = (Array.isArray(b.rappels) ? b.rappels : []).slice(0, 120).filter((r: any) => typeof r?.t === 'number').map((r: any) => ({ t: r.t, titre: propre(r.titre, 80), texte: propre(r.texte, 200),
        ...(r.k === 'bilan' && r.b && typeof r.b === 'object' ? { k: 'bilan', b: { l: Number(r.b.l), n: Number(r.b.n), vise: Number(r.b.vise), nom: propre(r.b.nom, 30), pre: propre(r.b.pre, 13) } } : {}) }));
      await sb.from('gym_push').update({ rappels: R, amis: b.amis !== false, maj: new Date().toISOString() }).eq('owner', uid); return json({ ok: true, n: R.length });
    }
    if (b.action === 'ami') return json(await ami(uid, b));
    if (b.action === 'desabonner') { await sb.from('gym_push').delete().eq('owner', uid); return json({ ok: true }); }
    return json({ erreur: 'action' }, 400);
  } catch (e) { return json({ erreur: String((e as any)?.message ?? e) }, 500); }
});
