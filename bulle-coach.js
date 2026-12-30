/* Bulle Money Coach pour Mes heures (décisions de Willy du 30/12/2026).
   Visible dès le lancement de Mes heures. Tant que l'utilisateur n'a ni essai actif, ni licence
   définitive activée, ni abonnement réel actif, la bulle montre l'activation par numéro de licence.
   Sinon, elle ouvre une conversation rapide avec le coach (même fonction serveur que l'application
   Money Coach, mêmes règles : consentement IA, quotas, plafond d'essai de 10 questions).
   Fichier autonome : il ne modifie rien au reste de Mes heures et se retire en supprimant sa balise. */
(function () {
  'use strict';
  var SB_URL = 'https://mrkplkaornwpowbfyhhy.supabase.co';
  var SB_KEY = 'sb_publishable_puRUUzZDzQfINhntLzO5yg_eDUlKa5P';
  var client = null, session = null, ouvert = false, etat = null, envoi = false;
  var messages = [];

  var CSS = '\
#mc-bulle-btn{position:fixed;right:14px;bottom:calc(158px + env(safe-area-inset-bottom));z-index:60;width:58px;height:58px;border-radius:50%;border:1px solid #2a3550;background:#4a9eea;color:#fff;cursor:grab;box-shadow:0 6px 20px rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;padding:0;touch-action:none;-webkit-user-select:none;user-select:none}\
#mc-bulle-btn.mc-glisse{cursor:grabbing;opacity:.92}\
#mc-bulle-btn svg{width:28px;height:28px;fill:none;stroke:#fff;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}\
#mc-bulle-btn .mc-point{position:absolute;top:2px;right:2px;width:12px;height:12px;border-radius:50%;background:#e6b43c;border:2px solid #0d1320}\
#mc-bulle-panel{position:fixed;z-index:61;left:0;right:0;bottom:0;max-height:76vh;background:#0d1320;color:#e8eef8;border-top:1px solid #2a3550;border-radius:16px 16px 0 0;display:none;flex-direction:column;font:15px/1.45 Manrope,system-ui,sans-serif;box-shadow:0 -8px 30px rgba(0,0,0,.5)}\
@media(min-width:640px){#mc-bulle-panel{left:auto;right:14px;bottom:calc(96px + env(safe-area-inset-bottom));width:390px;max-height:70vh;border:1px solid #2a3550;border-radius:16px}}\
#mc-bulle-panel.mc-ouvert{display:flex}\
.mc-bulle-tete{display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border-bottom:1px solid #2a3550}\
.mc-bulle-tete b{font-size:16px;letter-spacing:.4px}\
.mc-bulle-tete button{background:#1b2539;color:#e8eef8;border:1px solid #2a3550;border-radius:10px;width:36px;height:36px;font-size:17px;cursor:pointer}\
.mc-bulle-corps{padding:14px;overflow-y:auto}\
.mc-bulle-corps p{margin:6px 0;color:#9fb0cc}.mc-bulle-corps p b{color:#e8eef8}\
.mc-bulle-numero{font-size:19px;font-weight:800;letter-spacing:1px;color:#e8eef8;text-align:center;background:#151d2e;border:1px solid #2a3550;border-radius:12px;padding:10px;margin:10px 0}\
.mc-bulle-champ{width:100%;box-sizing:border-box;background:#151d2e;border:1px solid #2a3550;border-radius:10px;color:#e8eef8;padding:11px;font-size:15px;margin:6px 0 10px}\
.mc-bulle-btn{display:block;width:100%;background:#4a9eea;color:#fff;border:0;border-radius:11px;padding:12px;font-weight:700;font-size:15px;cursor:pointer;margin:6px 0;text-align:center;text-decoration:none;box-sizing:border-box}\
.mc-bulle-btn.doux{background:#1b2539;color:#e8eef8;border:1px solid #2a3550}\
.mc-bulle-msgs{display:flex;flex-direction:column;gap:8px;min-height:120px}\
.mc-msg{max-width:88%;padding:9px 12px;border-radius:13px;white-space:pre-wrap;word-break:break-word}\
.mc-msg.coach{background:#151d2e;border:1px solid #2a3550;align-self:flex-start}\
.mc-msg.moi{background:#4a9eea;color:#fff;align-self:flex-end}\
.mc-bulle-envoi{display:flex;gap:8px;padding:10px 14px;border-top:1px solid #2a3550}\
.mc-bulle-envoi input{flex:1;background:#151d2e;border:1px solid #2a3550;border-radius:10px;color:#e8eef8;padding:11px;font-size:15px;min-width:0}\
.mc-bulle-envoi button{background:#4a9eea;color:#fff;border:0;border-radius:10px;padding:0 16px;font-weight:700;cursor:pointer}\
.mc-bulle-petit{font-size:13px}';

  function el(html) { var d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild; }
  function esc(t) { return String(t == null ? '' : t).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function jour(x) { return new Date(x).toLocaleDateString('fr-FR'); }

  // Bulle déplaçable comme Messenger : on la fait glisser du doigt, elle se colle au bord
  // gauche ou droit le plus proche, et elle garde sa place d'une visite à l'autre.
  function placer(btn, x, y) {
    var maxX = window.innerWidth - 68, maxY = window.innerHeight - 58 - 76;
    x = Math.max(6, Math.min(x, maxX)); y = Math.max(64, Math.min(y, maxY));
    btn.style.left = x + 'px'; btn.style.top = y + 'px'; btn.style.right = 'auto'; btn.style.bottom = 'auto';
    return { x: x, y: y };
  }
  function positionLue() { try { return JSON.parse(localStorage.getItem('mc-bulle-pos') || 'null'); } catch (e) { return null; } }
  function positionSauvee(x, y) { try { localStorage.setItem('mc-bulle-pos', JSON.stringify({ x: x, y: y })); } catch (e) {} }

  function construire() {
    var style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
    var btn = el('<button id="mc-bulle-btn" aria-label="Ouvrir Money Coach (déplaçable)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 11.5a8.38 8.38 0 0 1-8.5 8.5 8.5 8.5 0 0 1-3.8-.9L3 21l1.9-5.7a8.5 8.5 0 1 1 16.1-3.8z"/></svg><span class="mc-point" title="Nouveau"></span></button>');
    document.body.appendChild(btn);
    var sauvegardee = positionLue();
    if (sauvegardee) placer(btn, sauvegardee.x, sauvegardee.y);
    var depart = null, glisse = false;
    btn.addEventListener('pointerdown', function (ev) {
      var r = btn.getBoundingClientRect();
      depart = { px: ev.clientX, py: ev.clientY, bx: r.left, by: r.top };
      glisse = false;
      try { btn.setPointerCapture(ev.pointerId); } catch (e) {}
    });
    btn.addEventListener('pointermove', function (ev) {
      if (!depart) return;
      var dx = ev.clientX - depart.px, dy = ev.clientY - depart.py;
      if (!glisse && Math.abs(dx) + Math.abs(dy) < 8) return;
      glisse = true; btn.classList.add('mc-glisse');
      placer(btn, depart.bx + dx, depart.by + dy);
    });
    function finir(ev) {
      if (!depart) return;
      var etaitGlisse = glisse; depart = null; glisse = false; btn.classList.remove('mc-glisse');
      if (etaitGlisse) {
        var r = btn.getBoundingClientRect();
        var x = (r.left + 29 < window.innerWidth / 2) ? 10 : window.innerWidth - 68;
        var p = placer(btn, x, r.top);
        positionSauvee(p.x, p.y);
      } else basculer();
    }
    btn.addEventListener('pointerup', finir);
    btn.addEventListener('pointercancel', function () { depart = null; glisse = false; btn.classList.remove('mc-glisse'); });
    window.addEventListener('resize', function () { var s = positionLue(); if (s) placer(btn, s.x, s.y); });
    var panel = el('<section id="mc-bulle-panel" aria-label="Money Coach"><div class="mc-bulle-tete"><b>MONEY COACH</b><button type="button" aria-label="Fermer">✕</button></div><div class="mc-bulle-corps" id="mc-bulle-corps"><p>Chargement…</p></div><div class="mc-bulle-envoi" id="mc-bulle-envoi" hidden><input id="mc-bulle-saisie" type="text" placeholder="Votre question au coach…" autocomplete="off"><button type="button" id="mc-bulle-go">Envoyer</button></div></section>');
    panel.querySelector('.mc-bulle-tete button').addEventListener('click', basculer);
    document.body.appendChild(panel);
    document.getElementById('mc-bulle-go').addEventListener('click', envoyer);
    document.getElementById('mc-bulle-saisie').addEventListener('keydown', function (ev) { if (ev.key === 'Enter') envoyer(); });
  }

  function basculer() {
    ouvert = !ouvert;
    document.getElementById('mc-bulle-panel').classList.toggle('mc-ouvert', ouvert);
    if (ouvert) charger();
  }

  function corps(html) { document.getElementById('mc-bulle-corps').innerHTML = html; }
  function pied(visible) { document.getElementById('mc-bulle-envoi').hidden = !visible; }

  async function charger() {
    pied(false); corps('<p>Chargement…</p>');
    try {
      if (!client) client = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true } });
      var s = await client.auth.getSession(); session = s.data && s.data.session;
      if (!session) {
        corps('<p><b>Connectez-vous à votre compte Mes heures</b> (onglet Profil), puis touchez à nouveau la bulle : Money Coach utilise le même compte, sans rien ressaisir.</p><a class="mc-bulle-btn doux" href="coach/accueil.html">Découvrir Money Coach et ses tarifs</a>');
        return;
      }
      var r = await Promise.all([client.rpc('mc_licence_etat'), client.rpc('mc_mon_abonnement')]);
      etat = { licences: r[0].error ? null : r[0].data, abo: r[1].error ? null : r[1].data };
      var L = etat.licences || {}, abo = etat.abo || {};
      var acces = L.essai_en_cours || (L.definitive && L.definitive.activee_le) || (abo.reel && abo.statut === 'actif');
      if (acces) vueChat(); else vueActivation();
    } catch (e) {
      corps('<p>Money Coach ne répond pas pour le moment. Vérifiez votre connexion, puis réessayez.</p>');
    }
  }

  function vueActivation() {
    pied(false);
    var L = (etat && etat.licences) || {}, p = L.provisoire, d = L.definitive;
    var h = '';
    if (d && !d.activee_le) {
      h += '<p>Votre paiement est confirmé. <b>Collez votre numéro de licence définitive</b> pour activer Money Coach — il figure dans l’e-mail de confirmation de votre licence.</p>';
    } else if (p && !p.activee_le) {
      h += '<p>Voici votre <b>licence provisoire gratuite</b> : collez son numéro ci-dessous pour démarrer votre essai de 7 jours.</p><div class="mc-bulle-numero">' + esc(p.numero) + '</div>';
    } else if (p && p.activee_le) {
      h += '<p>Votre essai gratuit est terminé. Pour continuer, souscrivez à Money Coach : votre licence définitive vous sera envoyée par e-mail.</p>';
    } else {
      h += '<p>Money Coach vous aide à garder le contrôle de votre argent jusqu’à la paie. <b>Essayez-le gratuitement 7 jours</b> : recevez votre licence provisoire, collez-la ici, et l’essai démarre. Aucune carte demandée.</p><button class="mc-bulle-btn" id="mc-recevoir" type="button">Recevoir ma licence d’essai</button>';
    }
    h += '<input class="mc-bulle-champ" id="mc-numero" autocomplete="off" autocapitalize="characters" placeholder="Votre numéro de licence (MC-…)">'
      + '<button class="mc-bulle-btn" id="mc-activer" type="button">Activer</button>'
      + '<a class="mc-bulle-btn doux" href="coach/accueil.html">Tarifs et présentation</a>'
      + '<a class="mc-bulle-btn doux" href="coach/">Ouvrir Money Coach</a>';
    corps(h);
    var rec = document.getElementById('mc-recevoir');
    if (rec) rec.addEventListener('click', async function () {
      rec.disabled = true; rec.textContent = 'Un instant…';
      var r = await client.rpc('mc_licence_provisoire');
      if (r.error) { rec.disabled = false; rec.textContent = 'Recevoir ma licence d’essai'; return; }
      charger();
    });
    document.getElementById('mc-activer').addEventListener('click', async function () {
      var numero = document.getElementById('mc-numero').value.trim();
      if (!numero) return;
      var r = await client.rpc('mc_licence_activer', { p_numero: numero });
      var res = r.error ? { ok: false } : r.data;
      if (res && res.ok) { charger(); }
      else corps('<p><b>Ce numéro ne correspond à aucune de vos licences.</b> Vérifiez-le et réessayez — ou recevez votre licence d’essai gratuite.</p>' + h);
    });
  }

  function vueChat() {
    var L = (etat && etat.licences) || {};
    if (!messages.length) {
      var intro = 'Bonjour, je suis votre Money Coach. Posez-moi une question sur votre budget, vos charges ou votre paie.';
      if (L.essai_en_cours && L.provisoire) intro += '\n\nVotre essai gratuit court jusqu’au ' + jour(L.provisoire.expire_le) + ' (10 questions incluses).';
      messages.push({ qui: 'coach', texte: intro });
    }
    pied(true); dessinerMessages();
  }

  function dessinerMessages() {
    corps('<div class="mc-bulle-msgs">' + messages.map(function (m) { return '<div class="mc-msg ' + m.qui + '">' + esc(m.texte) + '</div>'; }).join('') + '</div><p class="mc-bulle-petit">Conversation rapide : pour vos chiffres complets et vos relevés, <a href="coach/">ouvrez Money Coach</a>.</p>');
    var c = document.getElementById('mc-bulle-corps'); c.scrollTop = c.scrollHeight;
  }

  var REFUS = {
    acces: 'Votre accès à Money Coach n’est pas actif. Vérifiez votre licence ou votre abonnement.',
    essai_ia: 'Vos 10 questions d’essai sont terminées. Activez votre abonnement pour continuer la conversation.',
    quota_jour: 'Vous avez atteint le nombre de réponses pour aujourd’hui.',
    quota_mois: 'Vous avez atteint le nombre de réponses pour ce mois-ci.',
    plafond: 'Le coach IA est en pause pour le moment. Réessayez plus tard.',
    eteinte: 'Le coach IA est en pause pour le moment. Réessayez plus tard.',
    connexion: 'Votre session a expiré. Reconnectez-vous à Mes heures, puis réessayez.',
    demande: 'Je n’ai pas compris la demande. Reformulez en une phrase simple.',
    indisponible: 'Le coach ne répond pas pour le moment. Réessayez dans un instant.'
  };

  async function consentir() {
    var v = { oui: true, date: new Date().toISOString().slice(0, 10) };
    var ex = await client.from('mc_memoire').select('id').eq('cle', 'ia.consentement').maybeSingle();
    if (ex.data && ex.data.id) await client.from('mc_memoire').update({ valeur: v, source: 'bulle' }).eq('id', ex.data.id);
    else await client.from('mc_memoire').insert({ cle: 'ia.consentement', valeur: v, source: 'bulle' });
  }

  function vueConsentement() {
    pied(false);
    corps('<div class="mc-bulle-msgs">' + messages.map(function (m) { return '<div class="mc-msg ' + m.qui + '">' + esc(m.texte) + '</div>'; }).join('') + '</div>'
      + '<p>Pour répondre, le coach envoie votre question et vos totaux à son intelligence artificielle. <b>Vos relevés bancaires ne sont jamais envoyés.</b> Vous pouvez retirer cet accord à tout moment dans Money Coach.</p>'
      + '<button class="mc-bulle-btn" id="mc-consent" type="button">J’accepte, continuer</button>'
      + '<a class="mc-bulle-btn doux" href="coach/confidentialite.html">Lire la page confidentialité</a>');
    document.getElementById('mc-consent').addEventListener('click', async function () {
      try { await consentir(); vueChat(); } catch (e) { /* l’accès serveur tranchera à la prochaine question */ vueChat(); }
    });
  }

  async function envoyer() {
    if (envoi) return;
    var saisie = document.getElementById('mc-bulle-saisie'), q = saisie.value.trim();
    if (!q) return;
    envoi = true; saisie.value = '';
    messages.push({ qui: 'moi', texte: q });
    messages.push({ qui: 'coach', texte: '…' });
    dessinerMessages();
    try {
      var s = await client.auth.getSession(); session = s.data && s.data.session;
      var rep = await fetch(SB_URL + '/functions/v1/coach-ia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + (session ? session.access_token : ''), 'apikey': SB_KEY },
        body: JSON.stringify({ question: q })
      });
      var data = await rep.json().catch(function () { return {}; });
      messages.pop();
      if (data.reponse) messages.push({ qui: 'coach', texte: data.reponse });
      else if (data.refus === 'consentement') { messages.push({ qui: 'coach', texte: 'Avant de répondre, j’ai besoin de votre accord pour utiliser l’intelligence artificielle.' }); dessinerMessages(); vueConsentement(); }
      else messages.push({ qui: 'coach', texte: REFUS[data.refus] || REFUS.indisponible });
    } catch (e) {
      messages.pop();
      messages.push({ qui: 'coach', texte: REFUS.indisponible });
    }
    envoi = false;
    if (document.getElementById('mc-bulle-envoi').hidden === false) dessinerMessages();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', construire);
  else construire();
})();
