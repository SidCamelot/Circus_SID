// IA de Circus Imperium : décide, le moteur applique. Aucun affichage.
import * as M from './moteur.js';

const PAS_VIRAGE = 60;   // coût d'un tirage de virage (en pixels de piste)
const APRES = 4;         // cases anticipées au-delà du mouvement du tour
const DANGER = [2, 1.4, 1.1, 1]; // selon la rangée : près du mur extérieur = risqué

const vehicule = (partie, p) => partie.chars[p.conducteur.char];
const adversaire = (partie, v, moi) => M.occupants(partie, v).some(p => p !== moi);

function progres(piste, de, vers) {
  const total = 2 * 1094 + 2 * Math.PI * 390;
  const d = (M.avancee(piste, vers) - M.avancee(piste, de) + total) % total;
  return d > total / 2 ? d - total : d;
}

// Blindage blanc restant sur une section
function blindage(char, section) {
  const zones = [section, ...Object.keys(M.PARTAGEES).filter(k => k.split('-').includes(section))];
  return zones.reduce((s, z) => s + (M.COQUE[z] ?? M.PARTAGEES[z])[0] - (char.coches[`${z}:0`] ?? 0), 0);
}

// Valeur d'un tamponnement immédiat
function chocs(piste, partie, char, cible, dir) {
  if (dir === 'A') return -600;
  if (blindage(char, dir === 'AVG' ? 'gauche' : 'droit') <= 3) return -500;
  if (cible.epave) return -120;
  const contreMur = !piste.cases[cible.case].voisines[dir === 'AVG' ? 'AG' : 'AD'];
  return contreMur ? 150 : 30;
}

// Meilleur chemin de « reste » cases ; les APRES dernières comptent pour moitié
function chemin(piste, partie, char, depart, reste, vitesse) {
  const memo = new Map();
  const chercher = (ici, n) => {
    if (n === 0) return { score: 0, dir: null };
    const cle = `${ici}:${n}`;
    if (memo.has(cle)) return memo.get(cle);
    const poids = n > APRES ? 1 : 0.5;
    let meilleur = { score: -Infinity, dir: null };
    for (const dir of M.AVANT) {
      const vers = piste.cases[ici].voisines[dir];
      if (!vers) continue;
      const { vmax, rangee } = piste.cases[vers];
      let score = progres(piste, ici, vers);
      if (vmax !== null && vitesse > vmax)
        score -= (vitesse - vmax) * PAS_VIRAGE * DANGER[rangee];
      const cible = M.occupant(partie, vers);
      if (cible && cible !== char) // seul le premier pas est certain
        score += ici === depart ? chocs(piste, partie, char, cible, dir) : -80;
      score = score * poids + chercher(vers, n - 1).score;
      if (score > meilleur.score) meilleur = { score, dir };
    }
    memo.set(cle, meilleur);
    return meilleur;
  };
  return chercher(depart, reste + APRES);
}

export function choisirPM(piste, partie, idChar) {
  const char = partie.chars[idChar];
  let meilleur = { pm: Math.min(1, char.pmMax), score: -Infinity };
  for (let pm = 1; pm <= char.pmMax; pm++) {
    const { score } = chemin(piste, partie, char, char.case, pm, pm);
    if (score >= meilleur.score) meilleur = { pm, score };
  }
  return meilleur.pm;
}

function veutFouetter(piste, partie) {
  const m = partie.mouvement, char = partie.chars[m.idChar];
  if (char.degats.betes >= 14 || blindage(char, 'avant') <= 6) return false;
  // Pas de fouet à l'approche d'un virage : la Frénésie y serait fatale
  let ici = char.case;
  for (let i = 0; i < 5; i++) {
    ici = piste.cases[ici].voisines.A;
    const { vmax } = piste.cases[ici];
    if (vmax !== null && vmax < m.annonces) return false;
    if (i === 0 && M.occupant(partie, ici)) return false;
  }
  const p = M.pilote(partie, char);
  const dernierTour = p.conducteur.tours === M.TOURS_A_FAIRE - 1;
  return m.coups < (dernierTour ? 4 : 2);
}

function veutRelancer(piste, tables, partie) {
  const m = partie.mouvement, char = partie.chars[m.idChar];
  const r = tables.virages[m.resultat], p = M.pilote(partie, char);
  if (!p || p.competence === 0 || char.frenesie || r.effet !== 'derapage') return false;
  let ici = char.case;
  for (let i = 0; i < r.lignes; i++) {
    ici = piste.cases[ici].voisines.AVD;
    if (!ici || M.occupant(partie, ici)) return true; // mur ou choc
  }
  return r.lignes > 1;
}

// Tests d'éjection et de chute laissés en attente par le moteur
export function resoudreTests(tables, partie, des, evenements) {
  for (let i = 0; i < evenements.length; i++) {
    const e = evenements[i];
    if (e.type === 'testEjection')
      evenements.push(...M.resoudreEjection(partie, des, e.idChar, e.modificateur));
    else if (e.type === 'testChute')
      evenements.push(...M.resoudreChute(tables, partie, des, e.idChar));
  }
  return evenements;
}

// Une seule décision : l'affichage peut animer le Mouvement pas à pas
export function pasIA(piste, tables, partie, des) {
  const m = partie.mouvement;
  if (!m) return [];
  const char = partie.chars[m.idChar];
  let ev = [];
  if (m.tirages > 0) {
    if (m.resultat === null) M.tirerVirage(tables, partie, des);
    else if (veutRelancer(piste, tables, partie)) M.relancerVirage(tables, partie, des);
    else {
      const vers = piste.cases[char.case].voisines.AVG;
      ev = M.appliquerVirage(piste, tables, partie, des,
        { deporter: !!vers && !M.occupant(partie, vers) });
    }
  } else if (m.restants > 0) {
    const choix = chemin(piste, partie, char, char.case, m.restants, m.annonces);
    // Les cases gagnées au fouet sont facultatives
    if (m.coups > 0 && choix.score < -200) M.finirMouvement(partie);
    else ev = M.deplacer(piste, tables, partie, des, choix.dir);
  } else if (M.peutFouetter(partie) && veutFouetter(piste, partie))
    ev = M.fouetter(tables, partie, des);
  else M.finirMouvement(partie);
  return resoudreTests(tables, partie, des, ev);
}

// Mouvement complet d'un véhicule, piloté ou non
export function jouerMouvement(piste, tables, partie, des, idChar) {
  const char = partie.chars[idChar];
  if (char.epave) return [];
  if (!M.pilote(partie, char) || char.frenesie)
    return resoudreTests(tables, partie, des,
      M.mouvementAuto(piste, tables, partie, des, idChar));
  M.annoncer(partie, idChar, choisirPM(piste, partie, idChar));
  const ev = [];
  while (partie.mouvement) ev.push(...pasIA(piste, tables, partie, des));
  return ev;
}

// ---------- Conducteur à pied ----------
export function jouerPieton(piste, tables, partie, des, idChar) {
  const p = partie.chars[idChar], c = p.conducteur;
  if (!c || c.mort || c.case === null || c.sonne) return [];
  const libres = partie.chars.filter(v => !v.epave && !v.attelage && !M.aBordDe(partie, v).length);
  const autour = id => [id, ...Object.values(piste.cases[id].voisines).filter(Boolean)];
  const ev = [];
  if (!c.aBouge) {
    const menace = new Set(partie.chars.filter(v => !v.epave && v.case !== null)
      .flatMap(v => partie.devants[v.case]));
    const note = ([, id]) => (libres.some(v => autour(id).includes(v.case)) ? 10 : 0)
      - (menace.has(id) ? 5 : 0)
      - (M.occupant(partie, id) && partie.devants[id].includes(c.case) ? 20 : 0);
    const options = [[null, c.case], ...Object.entries(piste.cases[c.case].voisines)
      .filter(([, id]) => id)];
    const [dir] = options.reduce((a, b) => (note(b) > note(a) ? b : a));
    ev.push(...M.deplacerPieton(piste, partie, des, idChar, dir));
  }
  // Monter : toujours dans un Char arrêté, sinon seulement avec de bonnes chances
  for (const v of libres) {
    if (c.case === null || c.mort || c.agi || c.sonne) break;
    if (!(v.crash || v.pmTour === 0 || M.avMod(p) >= 7)) continue;
    try {
      ev.push(...M.actionSpeciale(piste, tables, partie, des,
        { type: 'monter', idChar, idCible: v.id }));
    } catch (e) { if (!e.message.startsWith('Action interdite')) throw e; }
  }
  return resoudreTests(tables, partie, des, ev);
}

// ---------- Phase de Combat ----------
// Essaie l'action sur une copie : renvoie son seuil, ou null si interdite
function seuilDe(piste, tables, partie, action) {
  const des = { d10: () => 1, d100: () => 50 };
  try {
    const ev = M.resoudreCombat(piste, tables, structuredClone(partie), des, [action]);
    const e = ev.find(e => e.idChar === action.idChar
      && (e.attaque === action.type || e.action === action.type));
    return e ? e.seuil : null;
  } catch (e) {
    if (e.message.startsWith('Action interdite')) return null;
    throw e;
  }
}

const VALEUR = { reprise: 100, monter: 50, contact: 5.5, betes: 7, trident: 3,
  lancer: 2.5, fouetBetes: 2.5, fouetConducteur: 1 };

export function choisirAction(piste, tables, partie, idChar) {
  const p = partie.chars[idChar], c = p.conducteur;
  if (!c || c.mort || c.agi || c.sonne || c.traine) return null;
  const v = c.char === null ? null : vehicule(partie, p);
  const candidats = [{ type: 'reprise', idChar }];
  for (const t of partie.chars) {
    if (c.case !== null) candidats.push({ type: 'monter', idChar, idCible: t.id });
    if (t !== p && t.conducteur && !t.conducteur.mort)
      for (const type of ['contact', 'trident', 'lancer', 'fouetConducteur', 'betes'])
        candidats.push({ type, idChar, idCible: t.id, cible: 'conducteur' });
    if (t !== v && !t.epave) {
      candidats.push({ type: 'fouetBetes', idChar, idCible: t.id, cible: 'betes' });
      candidats.push({ type: 'betes', idChar, idCible: t.id, cible: 'char' });
    }
  }
  let choix = null, mieux = 0;
  for (const a of candidats) {
    // On n'attaque pas un Char vide qu'on pourrait récupérer
    if (a.type === 'monter' && M.aBordDe(partie, partie.chars[a.idCible]).length) continue;
    if (a.cible && a.cible !== 'conducteur' && !adversaire(partie, partie.chars[a.idCible], p)) continue;
    const seuil = seuilDe(piste, tables, partie, a);
    if (seuil === null) continue;
    const chance = Math.min(9, Math.max(1, seuil ?? 10)) / 10;
    const pieton = a.cible === 'conducteur' && partie.chars[a.idCible].conducteur.case !== null;
    const score = chance * VALEUR[a.type] * (pieton ? 2 : 1);
    if (score > mieux) { choix = a; mieux = score; }
  }
  return choix;
}
