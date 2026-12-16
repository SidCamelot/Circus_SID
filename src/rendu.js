// Affichage et boucle de tour de Circus Imperium
import * as M from './moteur.js';
import * as IA from './ia.js';

const $ = s => document.querySelector(s);
const COULEURS = ['#b3261e', '#1f5fa8', '#2e7d32', '#e0a100', '#6b1f4a', '#111111', '#e4651f', '#00838f'];
const DIRS = { A: 'Avant', AVG: 'Avant gauche', AVD: 'Avant droit', AG: 'Arrière gauche', AD: 'Arrière droit', AR: 'Arrière' };
const des = M.creerDes();
const pause = (ms = 250) => new Promise(r => setTimeout(r, ms));
let piste, tables, partie, tour = 0;

const humain = p => p.controleur === 'Humain';
const nom = i => partie.chars[i]?.nom ?? '';
const couleur = v => COULEURS[(v.attelage ? v.couleur ?? 0 : v.id) % 8];

// ---------- Dessin ----------
function dessiner(cliquables = {}) {
  let s = `<rect width="2308" height="1124" rx="540" fill="#d9bf8a" stroke="#2b2430" stroke-width="24"/>
    <rect x="430" y="435" width="1448" height="254" rx="120" fill="#6b1f4a"/>
    <line x1="1159" x2="1159" y1="714" y2="1088" stroke="#fff" stroke-width="12"/>`;
  for (const [id, c] of Object.entries(piste.cases)) {
    s += `<rect x="${c.x - 58}" y="${c.y - 40}" width="116" height="80" rx="14" fill="${c.vmax ? '#c99b63' : '#e6d3a8'}" stroke="#9a6a24" stroke-width="3"/>`;
    if (c.vmax) s += `<text x="${c.x + 40}" y="${c.y - 14}" font-size="28" text-anchor="middle">${c.vmax}</text>`;
  }
  for (const v of partie?.chars ?? []) {
    if (!v.case) continue;
    const { x, y } = piste.cases[v.case];
    s += `<circle cx="${x}" cy="${y}" r="36" fill="${v.epave ? '#777' : couleur(v)}" stroke="${v.frenesie ? '#ff2d00' : '#fff'}" stroke-width="${v.frenesie ? 12 : 4}"/>
      <text x="${x}" y="${y + 13}" font-size="38" fill="#fff" text-anchor="middle">${v.epave ? '✕' : (v.attelage ? 'B' : v.id + 1)}</text>`;
  }
  for (const p of partie?.chars ?? []) {
    const c = p.conducteur;
    if (!c?.case || c.mort) continue;
    const { x, y } = piste.cases[c.case];
    s += `<circle cx="${x - 40 + p.id * 11}" cy="${y + 34}" r="17" fill="${COULEURS[p.id]}" stroke="#fff" stroke-width="5"/>`;
  }
  for (const id of Object.keys(cliquables)) {
    const { x, y } = piste.cases[id];
    s += `<rect class="choix" data-case="${id}" x="${x - 58}" y="${y - 40}" width="116" height="80" rx="14"/>`;
  }
  $('#piste').innerHTML = s;
  if (!partie) return;
  $('#chars').innerHTML = '<tr><th>Char</th><th>Tour</th><th>PM</th><th>Bêtes</th><th>Av/Ar/G/D</th><th>Armure/Bless.</th><th>Comp.</th></tr>'
    + M.ordreDeCourse(piste, partie).map(i => {
      const v = partie.chars[i], c = v.conducteur, d = v.degats;
      return `<tr><td style="color:${couleur(v)}"><b>${v.nom}</b>${v.epave ? ' (épave)' : ''}${v.frenesie ? ' (frénésie)' : ''}</td>
        <td>${Math.max(0, c ? c.tours : v.tours)}</td><td>${v.pmMax}</td><td>${60 - d.betes}</td>
        <td>${d.avant}/${d.arriere}/${d.gauche}/${d.droit}</td>
        <td>${c ? (c.mort ? 'mort' : `${c.resteArmure}/${c.blessures}`) : ''}</td><td>${c ? v.competence : ''}</td></tr>`;
    }).join('');
}

// ---------- Questions au joueur ----------
// boutons : [libellé, valeur] ; cases : { idCase: valeur }
function demander(titre, boutons, cases = {}) {
  return new Promise(resolve => {
    dessiner(cases);
    $('#titre').textContent = titre;
    const zone = $('#commandes');
    zone.replaceChildren();
    const fin = v => { zone.replaceChildren(); $('#piste').onclick = null; resolve(v); };
    for (const [libelle, valeur] of boutons) {
      const b = document.createElement('button');
      b.textContent = libelle;
      b.onclick = () => fin(valeur);
      zone.append(b);
    }
    $('#piste').onclick = e => {
      const id = e.target.dataset.case;
      if (id in cases) fin(cases[id]);
    };
  });
}

// ---------- Chronique ----------
function phrase(e) {
  const q = nom(e.idChar), de = e.de !== undefined ? ` (dé ${e.de}${e.seuil != null ? ` / ${e.seuil}` : ''})` : '';
  const textes = {
    virage: `Virage : ${e.tirages} tirage(s)`, ligne: 'La ligne est franchie', ligneArriere: 'Repoussé derrière la ligne',
    victoire: `${q} remporte la course !`, blessure: `${q} : ${e.points} point(s) de dommages, ${e.absorbes} absorbé(s)`,
    mort: `${q} : le Conducteur est mort`, largage: `${q} est largué`, pietinement: `${nom(e.idVictime)} est piétiné${de}`,
    jetPietinement: `Jet de Piétinement${de} : ${e.reussi ? 'touché' : 'évité'}`, pieton: `${q} se déplace à pied`,
    speciale: `${q} : ${e.action}${de}, ${e.reussi ? 'réussi' : 'raté'}`, echec: `${q} : Table d'Échec${de}`,
    degats: `${q} : ${e.points} dégât(s) (${e.cible})`, epave: `${q} : épave`, chute: `${q} : ${e.tombe ? 'tombe' : 'tient bon'}${de}`,
    detelage: `Bêtes dételées (${nom(e.origine)})`, tamponnement: `${q} tamponne ${nom(e.idCible)}`,
    mur: `${q} percute le mur${de}`, crash: `${q} : crash !`, ejection: `${q} : ${e.ejecte ? 'éjecté' : 'reste à bord'}${de}`,
    fouet: `Coup de fouet${de} : ${tables.fouet[e.ligne]?.avance ?? 0} case(s)`, frenesie: 'Terrifiante Frénésie !',
    tog: `Le laser TOG frappe ${q}`, reprise: `${q} : reprise de contrôle`, fouetSubi: `${q} subit un coup de fouet${de}`,
    derapage: 'Dérapage', deporter: 'Déport vers la corde',
    attaque: `${q} attaque ${nom(e.idCible)} (${e.attaque})${de} : ${e.reussi ? 'réussi' : 'raté'}`,
  };
  return textes[e.type];
}

function noter(evenements) {
  IA.resoudreTests(tables, partie, des, evenements);
  for (const e of evenements) {
    // Les Bêtes Dételées gardent la couleur de leur Char
    if (e.type === 'detelage') partie.chars[e.idChar].couleur = e.origine;
    const t = phrase(e);
    if (t) ecrire(t);
  }
  dessiner();
}

function ecrire(t) {
  const li = document.createElement('li');
  li.textContent = t;
  $('#journal').prepend(li);
}

// Essaie une action sur une copie : autorisée ou non
function permise(essai) {
  try { essai(structuredClone(partie), { d10: () => 1, d100: () => 50 }); return true; }
  catch (e) { if (e.message.startsWith('Action interdite')) return false; throw e; }
}

// ---------- Phase de Mouvement ----------
async function pieton(i) {
  const p = partie.chars[i], c = p.conducteur;
  if (!humain(p)) { noter(IA.jouerPieton(piste, tables, partie, des, i)); return pause(); }
  if (c.sonne) return;
  if (!c.aBouge) {
    const cases = {};
    for (const [d, id] of Object.entries(piste.cases[c.case].voisines)) if (id) cases[id] = d;
    const ar = Object.keys(piste.cases).find(id => piste.cases[id].voisines.A === c.case);
    if (ar) cases[ar] = 'AR';
    const d = await demander(`${p.nom}, à pied : choisissez une case`, [['Rester sur place', null]], cases);
    noter(M.deplacerPieton(piste, partie, des, i, d));
  }
  const choix = partie.chars.map(v => ({ type: 'monter', idChar: i, idCible: v.id }))
    .filter(a => permise((s, d) => M.actionSpeciale(piste, tables, s, d, a)));
  if (!choix.length || c.case === null) return;
  const a = await demander(`${p.nom} : sauter dans un Char ?`,
    [...choix.map(a => [`Monter dans ${nom(a.idCible)}`, a]), ['Non', null]]);
  if (a) noter(M.actionSpeciale(piste, tables, partie, des, a));
}

async function mouvement(v) {
  const p = M.pilote(partie, v);
  if (!p || v.frenesie) {
    noter(IA.jouerMouvement(piste, tables, partie, des, v.id));
    return pause(400);
  }
  if (!humain(p)) {
    M.annoncer(partie, v.id, IA.choisirPM(piste, partie, v.id));
    ecrire(`${v.nom} annonce ${v.pmTour} PM`);
    while (partie.mouvement) { noter(IA.pasIA(piste, tables, partie, des)); await pause(); }
    return;
  }
  const pm = await demander(`${p.nom} : combien de PM sur ${v.nom} ?`,
    Array.from({ length: v.pmMax + 1 }, (_, n) => [String(n), n]));
  M.annoncer(partie, v.id, pm);
  while (partie.mouvement) {
    const m = partie.mouvement;
    if (m.tirages > 0) {
      if (m.resultat === null) {
        await demander(`Virage : ${m.tirages} tirage(s) à faire`, [['Tirer', true]]);
        M.tirerVirage(tables, partie, des);
        continue;
      }
      const r = tables.virages[m.resultat], qui = M.pilote(partie, v);
      const b = [['Appliquer', 'oui']];
      if (r.effet === 'deporter') b.push(['Se déporter vers la corde', 'deporter']);
      if (qui.competence > 0) b.push([`Retirer (compétence : ${qui.competence})`, 'relance']);
      const c = await demander(r.texte, b);
      if (c === 'relance') M.relancerVirage(tables, partie, des);
      else noter(M.appliquerVirage(piste, tables, partie, des, { deporter: c === 'deporter' }));
    } else {
      const cases = {}, b = [];
      for (const c of M.coupsPossibles(piste, partie)) cases[c.vers] = c.dir;
      if (M.peutFouetter(partie)) b.push([`Fouetter (${m.coups}/${M.COUPS_FOUET_MAX})`, 'fouet']);
      if (m.coups > 0 || m.restants === 0) b.push(['Terminer le mouvement', 'fin']);
      const c = await demander(m.restants ? `${v.nom} : ${m.restants} case(s), touchez la piste` : `${v.nom} : PM dépensés`, b, cases);
      if (c === 'fouet') noter(M.fouetter(tables, partie, des));
      else if (c === 'fin') M.finirMouvement(partie);
      else noter(M.deplacer(piste, tables, partie, des, c));
    }
  }
}

// ---------- Phase de Combat ----------
const LIBELLES = { contact: 'Combat au contact avec', trident: 'Coup de trident sur', lancer: 'Lancer le trident sur',
  fouetConducteur: 'Fouetter', fouetBetes: 'Fouetter les Bêtes de', betes: 'Attaque des Bêtes sur',
  monter: 'Monter dans', changer: 'Sauter sur', sauter: 'Sauter à terre', dételer: 'Dételer les Bêtes',
  chevaucher: 'Chevaucher les Bêtes', reprise: 'Reprendre le contrôle' };

function actionsPermises(i) {
  const liste = ['reprise', 'sauter', 'dételer', 'chevaucher'].map(type => ({ type, idChar: i }));
  for (const t of partie.chars) {
    const x = (type, cible) => liste.push({ type, idChar: i, idCible: t.id, ...(cible && { cible }) });
    x('monter'); x('changer'); x('fouetBetes', 'betes'); x('betes', 'char');
    if (t.id !== i && t.conducteur)
      for (const type of ['contact', 'trident', 'lancer', 'fouetConducteur', 'betes']) x(type, 'conducteur');
  }
  return liste.filter(a => permise((s, d) => M.resoudreCombat(piste, tables, s, d, [a])));
}

async function combat() {
  const actions = [];
  for (const p of partie.chars.filter(p => p.conducteur && !p.conducteur.mort)) {
    let a = null;
    if (!humain(p)) a = IA.choisirAction(piste, tables, partie, p.id);
    else {
      const liste = actionsPermises(p.id);
      if (liste.length) a = await demander(`Combat : ${p.nom}`, [['Ne rien faire', null],
        ...liste.map(a => [`${LIBELLES[a.type]} ${a.idCible === undefined ? '' : nom(a.idCible)}`, a])]);
    }
    if (a) actions.push(a);
  }
  noter(M.resoudreCombat(piste, tables, partie, des, actions));
  noter(M.finTour(partie));
  for (const p of partie.chars) {
    const c = p.conducteur;
    if (!c?.traine?.liberable || c.mort) continue;
    if (!humain(p) || await demander(`${p.nom} est traîné : lâcher prise ?`, [['Se libérer', true], ['Rester accroché', false]]))
      noter(M.liberer(partie, p.id));
  }
}

// ---------- Boucle de tour ----------
const fini = () => partie.vainqueur !== null || !partie.chars.some(p => p.conducteur && !p.conducteur.mort);

async function course() {
  while (!fini()) {
    ecrire(`— Tour de jeu ${++tour} —`);
    const ordre = () => M.ordreDeCourse(piste, partie).map(i => partie.chars[i]);
    for (const p of ordre()) if (!fini() && p.conducteur?.case && !p.conducteur.mort) await pieton(p.id);
    const bouges = new Set();
    for (const p of ordre()) {
      const c = p.conducteur;
      if (fini() || !c || c.mort || c.char === null) continue;
      const v = partie.chars[c.char];
      if (bouges.has(v.id) || M.pilote(partie, v) !== p) continue;
      bouges.add(v.id);
      await mouvement(v);
    }
    for (const v of [...partie.chars])
      if (!fini() && !v.epave && v.case && !bouges.has(v.id) && !M.pilote(partie, v)) await mouvement(v);
    if (fini()) break;
    noter(M.finPhaseMouvement(piste, partie));
    if (!fini()) await combat();
    await pause(400);
  }
  dessiner();
  $('#titre').textContent = partie.vainqueur === null ? 'Aucun survivant' : `Victoire : ${nom(partie.vainqueur)}`;
  const b = document.createElement('button');
  b.textContent = 'Nouvelle course';
  b.onclick = () => location.reload();
  $('#commandes').replaceChildren(b);
}

// ---------- Mise en place ----------
function composer() {
  dessiner();
  const option = (v, t, choisi) => `<option value="${v}"${v === choisi ? ' selected' : ''}>${t}</option>`;
  const ligne = i => `<div style="color:${COULEURS[i]}"><b>Char ${i + 1}</b>
    <select id="c${i}" aria-label="Contrôleur du Char ${i + 1}">${['Humain', 'IA', 'Absent'].map(v => option(v, v, i === 0 ? 'Humain' : i < 6 ? 'IA' : 'Absent')).join('')}</select>
    <select id="a${i}" aria-label="Armure du Char ${i + 1}">${option('legere', 'Armure légère', 'moyenne')}${option('moyenne', 'Armure moyenne', 'moyenne')}${option('lourde', 'Armure lourde', 'moyenne')}</select></div>`;
  $('#commandes').innerHTML = [...Array(8).keys()].map(ligne).join('') + '<button id="go">Lancer la course</button>';
  $('#go').onclick = () => placer([...Array(8).keys()]
    .map(i => ({ nom: `Char ${i + 1}`, controleur: $(`#c${i}`).value, armure: $(`#a${i}`).value }))
    .filter(j => j.controleur !== 'Absent')).catch(erreur);
}

async function placer(joueurs) {
  if (joueurs.length < 2) return composer();
  // Plus haut D100 : place son Char le premier
  const rangs = joueurs.map((j, i) => ({ i, de: des.d100() })).sort((a, b) => b.de - a.de);
  const libres = new Set(Object.keys(piste.cases)
    .filter(id => piste.cases[id].y >= 562 && piste.cases[id].x < piste.ligneDepart.x));
  for (const { i, de } of rangs) {
    const j = joueurs[i];
    if (j.controleur === 'IA') // au plus près de la ligne
      j.case = [...libres].sort((a, b) => M.avancee(piste, b) - M.avancee(piste, a))[0];
    else j.case = await demander(`${j.nom} (dé ${de}) : choisissez votre case de départ`, [],
      Object.fromEntries([...libres].map(id => [id, id])));
    libres.delete(j.case);
  }
  partie = M.creerPartie(piste, joueurs);
  await course();
}

function erreur(e) {
  console.error(e);
  $('#titre').textContent = `Erreur : ${e.message}`;
}

async function charger(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Chargement impossible : ${url}`);
  return r.json();
}

[piste, tables] = await Promise.all([charger('data/piste.json'), charger('data/tables.json')]).catch(erreur) ?? [];
if (piste) composer();
