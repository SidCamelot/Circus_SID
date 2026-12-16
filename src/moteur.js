// Moteur de Circus Imperium : aucune dépendance à l'affichage.
// L'état de la partie est un objet simple (sauvegardable en JSON).

export const PM_DEPART = 8;
export const TOURS_A_FAIRE = 3;
export const COMPETENCE_DEPART = 4;
export const COUPS_FOUET_MAX = 6;
// Clés de piste.json : A = avant, AVG / AVD = avant gauche / droite
export const AVANT = ['A', 'AVG', 'AVD'];

export const ARMURES = { legere: { av: 9, points: 5 }, moyenne: { av: 8, points: 10 },
  lourde: { av: 7, points: 15 } };
// Feuille de Char : cases propres à chaque section (blanches, grises)
export const COQUE = { avant: [24, 1], arriere: [24, 1], gauche: [52, 2], droit: [52, 2] };
// Cases à cheval sur deux sections (blanches, grises)
export const PARTAGEES = { 'avant-gauche': [5, 0], 'avant-droit': [5, 0],
  'arriere-gauche': [4, 1], 'arriere-droit': [4, 1] };
// PM quand la case portant ce numéro est cochée (PV restants < numéro)
const SEUILS_PM = [[46, 7], [40, 6], [31, 5], [26, 4], [21, 3], [15, 2], [8, 1], [1, 0]];

export const avMod = char => ARMURES[char.conducteur.armure].av - char.conducteur.blessures;

export function creerDes(alea = Math.random) {
  const d10 = () => 1 + Math.floor(alea() * 10);
  const d100 = () => 1 + Math.floor(alea() * 100);
  return { d10, d100 };
}

export function creerPartie(piste, joueurs) {
  const prises = new Set();
  const chars = joueurs.map((j, id) => {
    const c = piste.cases[j.case];
    // Départ : ligne droite du bas, entièrement derrière la ligne
    if (!c || c.y < 562 || c.x >= piste.ligneDepart.x)
      throw new Error(`Case de départ interdite : ${j.case}`);
    if (prises.has(j.case)) throw new Error(`Case déjà occupée : ${j.case}`);
    prises.add(j.case);
    return { id, nom: j.nom, controleur: j.controleur ?? 'Humain',
      case: j.case, pmMax: PM_DEPART, tours: -1, // -1 : ligne pas encore franchie
      competence: COMPETENCE_DEPART, coches: {}, epave: false, pmTour: 0,
      conducteur: nouveauConducteur(j.armure ?? 'moyenne', id), cochesVirages: [], cochesFouet: [],
      degats: { betes: 0, avant: 0, arriere: 0, gauche: 0, droit: 0 }, frenesie: false };
  });
  // Cases avant de chaque case, pour placer les Bêtes Dételées
  const devants = Object.fromEntries(Object.entries(piste.cases)
    .map(([id, c]) => [id, AVANT.map(d => c.voisines[d]).filter(Boolean)]));
  return { chars, devants, mouvement: null, vainqueur: null };
}

export const occupant = (partie, idCase) =>
  partie.chars.find(c => c.case === idCase);

// Position le long de la piste, 0 sur la ligne de départ
export function avancee(piste, idCase) {
  const { x, y } = piste.cases[idCase];
  const G = 612, D = 1706, M = 562, R = 390;
  const x0 = piste.ligneDepart.x, droite = D - G, demi = Math.PI * R;
  const total = 2 * droite + 2 * demi;
  if (x > D) return D - x0 + R * Math.atan2(x - D, y - M);
  if (x < G) return D - x0 + demi + droite + R * Math.atan2(G - x, M - y);
  if (y < M) return D - x0 + demi + (D - x);
  return (x - x0 + total) % total;
}

// Ordre de course : tours, puis avancée, puis corde (rangée intérieure)
export function ordreDeCourse(piste, partie) {
  // Un Conducteur compte avec ses tours et sa position, quel que soit son Char
  const cle = e => {
    const c = e.conducteur;
    const ou = !c || c.mort ? e.case : c.case ?? partie.chars[c.char].case;
    return { t: c ? c.tours : e.tours, a: Math.round(avancee(piste, ou) / 20),
      r: piste.cases[ou].rangee };
  };
  return [...partie.chars].sort((p, q) => {
    const a = cle(p), b = cle(q);
    return b.t - a.t || b.a - a.a || b.r - a.r;
  }).map(c => c.id);
}

// Le joueur annonce ses PM avant de bouger
export function annoncer(partie, idChar, pm) {
  const char = partie.chars[idChar];
  if (partie.mouvement) throw new Error('Un mouvement est déjà en cours');
  if (!pilote(partie, char) || char.frenesie)
    throw new Error('Char sans Conducteur, frénétique ou détruit');
  if (!Number.isInteger(pm) || pm < 0 || pm > char.pmMax)
    throw new Error(`PM invalides : ${pm}`);
  char.pmTour = pm;
  partie.mouvement = { idChar, annonces: pm, restants: pm,
    tirages: 0, resultat: null, // tirages de virage à résoudre
    coups: 0, fini: false };
}

export function coupsPossibles(piste, partie) {
  const m = partie.mouvement;
  if (!m || m.tirages > 0 || m.restants === 0) return [];
  const ici = piste.cases[partie.chars[m.idChar].case];
  return AVANT.flatMap(dir => {
    const vers = ici.voisines[dir];
    if (!vers) return [];
    const cible = occupant(partie, vers);
    // Occupée : de côté = tamponnement, de face = tamponnement arrière
    const type = !cible ? 'libre' : dir === 'A' ? 'tamponArriere' : 'tamponnement';
    return [{ dir, vers, type }];
  });
}

export function deplacer(piste, tables, partie, des, dir) {
  const coup = coupsPossibles(piste, partie).find(c => c.dir === dir);
  if (!coup) throw new Error(`Coup impossible : ${dir}`);
  const m = partie.mouvement, char = partie.chars[m.idChar];
  m.restants--;
  const evenements = coup.type === 'libre'
    ? entrer(piste, partie, des, char, coup.vers)
    : tamponner(piste, tables, partie, des, char, coup.vers, dir);

  const { vmax } = piste.cases[coup.vers];
  if (partie.mouvement === m && vmax !== null && m.annonces > vmax && partie.vainqueur === null) {
    m.tirages = m.annonces - vmax;
    evenements.push({ type: 'virage', tirages: m.tirages });
  }
  detelerTout(partie, evenements);
  terminer(partie);
  return evenements;
}

// Entrée d'un Char dans une case : tours, victoire, Piétinement
function entrer(piste, partie, des, char, idCase, pousse = false) {
  const passe = franchissement(piste, char.case, idCase);
  const evenements = [];
  char.case = idCase;
  const passagers = occupants(partie, char);
  for (const p of passagers) if (p.conducteur.traine) p.conducteur.traine.cases++;
  if (passe !== 0) {
    // +1 : ligne franchie ; -1 : projeté en arrière, le tour est à refranchir
    char.tours += passe;
    for (const p of passagers) p.conducteur.tours += passe;
    evenements.push({ type: passe === 1 ? 'ligne' : 'ligneArriere', tours: char.tours });
    if (passe === 1) verifierVictoire(partie, char, evenements);
  }
  // Une Épave poussée ne blesse pas les piétons
  if (!char.epave && partie.vainqueur === null)
    for (const victime of pietons(partie, idCase))
      pietiner(partie, des, char, victime, pousse, evenements);
  return evenements;
}

function nouveauConducteur(armure, id) {
  if (!ARMURES[armure]) throw new Error(`Armure inconnue : ${armure}`);
  // char : le Char où il se trouve (ou qui le traîne) ; case : non nulle s'il est à pied
  return { armure, resteArmure: ARMURES[armure].points, blessures: 0, char: id,
    case: null, traine: null, mort: false, sonne: 0, aBouge: false, agi: false, tours: -1 };
}

// Conducteurs vivants liés à un véhicule (à bord ou traînés)
export const occupants = (partie, v) => partie.chars.filter(p =>
  p.conducteur && !p.conducteur.mort && p.conducteur.char === v.id);
export const aBordDe = (partie, v) => occupants(partie, v).filter(p => !p.conducteur.traine);
// Seul à bord : il dirige. Aucun ou plusieurs : Char sans Conducteur
export function pilote(partie, v) {
  if (v.epave) return null;
  const a = aBordDe(partie, v);
  return a.length === 1 ? a[0] : null;
}

// Un seul prétendant sur le Char : il gagne. Sinon ils devront se battre
function verifierVictoire(partie, v, evenements) {
  if (partie.vainqueur !== null || v.epave) return;
  const prets = occupants(partie, v).filter(p => p.conducteur.tours >= TOURS_A_FAIRE);
  if (prets.length !== 1) return;
  partie.vainqueur = prets[0].id;
  evenements.push({ type: 'victoire', idChar: prets[0].id });
}

export function blesserConducteur(char, points, evenements) {
  const c = char.conducteur;
  const absorbes = Math.min(points, c.resteArmure);
  c.resteArmure -= absorbes;
  c.blessures = Math.min(10, c.blessures + points - absorbes);
  evenements.push({ type: 'blessure', idChar: char.id, points, absorbes });
  if (c.blessures === 10 && !c.mort) {
    c.mort = true;
    evenements.push({ type: 'mort', idChar: char.id });
  }
}

// p : l'entrée du Conducteur ; il garde son propre nombre de tours
function mettreAPied(p, idCase) {
  Object.assign(p.conducteur, { case: idCase, char: null, traine: null, aBouge: true });
}

// Incident (mur, tamponnement, destruction) : les traînés sont largués sur place
function larguer(partie, v, evenements) {
  for (const p of occupants(partie, v).filter(p => p.conducteur.traine)) {
    mettreAPied(p, v.case);
    p.conducteur.sonne = Math.max(p.conducteur.sonne, 1);
    evenements.push({ type: 'largage', idChar: p.id, case: v.case });
  }
}

export const pietons = (partie, idCase) => partie.chars.filter(c =>
  c.conducteur && c.conducteur.case === idCase && !c.conducteur.mort);

// SRA Frénésie des Bêtes, d'après les PV restants (tableau des Bêtes)
export const sraFrenesie = char =>
  [[46, 8], [31, 7], [16, 6], [0, 5]].find(([n]) => 60 - char.degats.betes >= n)[1];

// Attaque par Piétinement ; auto : sans jet (Char poussé, piéton arrivé de face)
function pietiner(partie, des, char, victime, auto, evenements) {
  if (!auto) {
    const de = des.d10(), seuil = sraFrenesie(char);
    const reussi = de === 1 || (de !== 10 && de <= seuil);
    evenements.push({ type: 'jetPietinement', idChar: char.id, idVictime: victime.id, de, seuil, reussi });
    if (!reussi) return;
  }
  const de = des.d10();
  evenements.push({ type: 'pietinement', idChar: char.id, idVictime: victime.id, de });
  victime.conducteur.sonne = Math.max(victime.conducteur.sonne, 1);
  blesserConducteur(victime, de + char.pmTour, evenements);
}

// Un piéton va dans une case adjacente (dir null : il reste sur place)
export function deplacerPieton(piste, partie, des, idChar, dir) {
  const char = partie.chars[idChar], c = char.conducteur;
  if (partie.mouvement) throw new Error('Un mouvement est déjà en cours');
  if (!c || c.case === null || c.mort || c.sonne || c.aBouge)
    throw new Error('Ce Conducteur ne peut pas se déplacer');
  if (dir === null) { c.aBouge = true; return []; }
  // AR, la case juste derrière, n'est pas dans piste.json : c'est celle dont A est ici
  const depart = c.case, vers = dir === 'AR'
    ? Object.keys(piste.cases).find(id => piste.cases[id].voisines.A === depart)
    : piste.cases[depart].voisines[dir];
  if (!vers) throw new Error(`Pas de case : ${dir}`);
  Object.assign(c, { case: vers, aBouge: true });
  c.tours += franchissement(piste, depart, vers);
  const evenements = [{ type: 'pieton', idChar, vers }];
  const present = occupant(partie, vers);
  if (present && !present.epave && partie.devants[vers].includes(depart))
    pietiner(partie, des, present, char, true, evenements);
  return evenements;
}

// À la fin du tour, après le Combat
export function finTour(partie) {
  const evenements = [];
  for (const char of partie.chars) {
    char.aFouette = char.crash = false;
    char.repriseOuverte = char.frenesie; // reprise possible au tour suivant
    const c = char.conducteur;
    if (!c) continue;
    c.sonne = Math.max(0, c.sonne - 1);
    c.aBouge = c.agi = false;
    if (c.traine) { // largage possible après un Combat complet
      if (c.traine.frais) c.traine.frais = false;
      else c.traine.liberable = true;
    }
  }
  // Après un combat à bord, il peut ne rester qu'un prétendant
  for (const v of partie.chars) verifierVictoire(partie, v, evenements);
  return evenements;
}

// Le Conducteur traîné choisit de se libérer
export function liberer(partie, idChar) {
  const p = partie.chars[idChar], c = p.conducteur;
  if (!c?.traine?.liberable || c.mort) throw new Error('Libération impossible');
  const vers = partie.chars[c.char].case;
  mettreAPied(p, vers);
  return [{ type: 'largage', idChar, case: vers }];
}

// ---------- Actions Spéciales ----------
export const SPECIALES = ['monter', 'changer', 'sauter', 'dételer', 'chevaucher'];

const arrete = v => v.crash || v.pmTour === 0;

// Vérifie l'action et calcule son seuil (null : réussite sans jet)
function preparerSpeciale(piste, partie, { type, idChar, idCible }) {
  const p = partie.chars[idChar], c = p?.conducteur;
  const refus = raison => { throw new Error(`Action interdite (${type}) : ${raison}`); };
  if (!c || c.mort || c.sonne || c.traine || c.agi) refus('Conducteur incapable d\'agir');
  const v = c.char === null ? null : partie.chars[c.char];
  const t = partie.chars[idCible];
  if (type === 'monter' || type === 'changer') {
    if ((type === 'monter') !== (v === null)) refus(v ? 'déjà à bord' : 'il est à pied');
    if (!t || t === v || t.epave || t.attelage) refus('pas un Char');
    if (aBordDe(partie, t).length >= 3) refus('Char complet');
    const dir = direction(piste, c.case ?? v.case, t.case);
    if (dir === null || (type === 'changer' && ['ICI', 'A', 'AR'].includes(dir)))
      refus('hors de portée');
    return avMod(p) - (type === 'changer' ? 4 : arrete(t) ? 0 : 3);
  }
  if (!v) refus('il est à pied');
  if (type === 'sauter') return arrete(v) ? null : avMod(p);
  if (v.attelage || v.epave || v.degats.betes >= 60) refus('pas de Bêtes à dételer');
  if (aBordDe(partie, v).length > 1) refus('adversaire à bord');
  if (type === 'dételer') return null;
  if (!partie.devants[v.case].some(id => !occupant(partie, id))) refus('pas de place pour les Bêtes');
  return avMod(p) - 4;
}

function jouerSpeciale(piste, tables, partie, des, action, seuil, combat) {
  const { type, idChar, idCible } = action;
  const p = partie.chars[idChar], c = p.conducteur;
  if (c.mort) return [];
  const v = c.char === null ? null : partie.chars[c.char];
  const t = partie.chars[idCible];
  // Combat simultané : le Char quitté ou visé a pu être détruit entre-temps
  if (type === 'monter' || type === 'changer') {
    if (t.epave || aBordDe(partie, t).length >= 3) return [];
  } else if (!v || v.epave) return [];
  const de = seuil === null ? null : des.d10();
  const reussi = de === null || de === 1 || (de !== 10 && de <= seuil);
  const evenements = [{ type: 'speciale', action: type, idChar, idCible, de, seuil, reussi }];
  c.agi = true;
  if (type === 'monter' || type === 'changer') {
    if (reussi) Object.assign(c, { char: t.id, case: null });
    // Char à l'arrêt : pas de Table d'Échec, il reste où il est
    else if (!arrete(t)) echec(tables, partie, des, p, t, combat, evenements);
  } else if (type === 'sauter') {
    if (reussi) mettreAPied(p, v.case);
    else echec(tables, partie, des, p, v, combat, evenements);
  } else { // dételage : le Char devient Épave, les Bêtes partent devant
    const id = partie.chars.length;
    deteler(partie, v, evenements);
    v.epave = true;
    v.frenesie = false;
    evenements.push({ type: 'epave', idChar: v.id, case: v.case });
    larguer(partie, v, evenements);
    if (type === 'dételer') mettreAPied(p, v.case);
    else if (reussi) c.char = id;
    else echec(tables, partie, des, p, partie.chars[id], combat, evenements);
  }
  // Le Char en mouvement qui perd son pilote arrête là
  const m = partie.mouvement;
  if (m && !pilote(partie, partie.chars[m.idChar])) partie.mouvement = null;
  return evenements;
}

// Table d'Échec (1D10) : v est le Char visé
function echec(tables, partie, des, p, v, combat, evenements) {
  const de = des.d10();
  const r = tables.echec.find(l => de >= l.min && de <= l.max);
  evenements.push({ type: 'echec', idChar: p.id, de });
  if (r.traine) Object.assign(p.conducteur,
    { char: v.id, case: null, traine: { cases: 0, liberable: false, frais: combat } });
  else {
    mettreAPied(p, v.case);
    blesserConducteur(p, r.degats, evenements);
  }
}

// Action Spéciale pendant la Phase de Mouvement, y compris celui d'un autre
export function actionSpeciale(piste, tables, partie, des, action) {
  const seuil = preparerSpeciale(piste, partie, action);
  const evenements = jouerSpeciale(piste, tables, partie, des, action, seuil, false);
  for (const v of partie.chars) verifierVictoire(partie, v, evenements);
  terminer(partie);
  return evenements;
}

// À appeler sur l'événement testChute (Conducteur sur des Bêtes Dételées blessées)
export function resoudreChute(tables, partie, des, idChar) {
  const p = partie.chars[idChar], c = p.conducteur;
  if (c.mort || c.traine || !partie.chars[c.char]?.attelage) return [];
  const v = partie.chars[c.char];
  const de = des.d10(), seuil = avMod(p);
  const reussi = de === 1 || (de !== 10 && de <= seuil);
  const evenements = [{ type: 'chute', idChar, de, seuil, tombe: !reussi }];
  if (!reussi) {
    echec(tables, partie, des, p, v, false, evenements);
    if (partie.mouvement?.idChar === v.id) partie.mouvement = null;
  }
  return evenements;
}

// +1 ligne franchie, -1 repassée à l'envers, 0 sinon
function franchissement(piste, de, vers) {
  const a = piste.cases[de], b = piste.cases[vers], x0 = piste.ligneDepart.x;
  if (a.y <= 562) return 0;
  if (a.x < x0 && b.x >= x0) return 1;
  if (a.x >= x0 && b.x < x0) return -1;
  return 0;
}

// Coche une case de la section : blanches puis grises, les propres d'abord
function cocherCoque(char, section) {
  const partagees = Object.keys(PARTAGEES).filter(k => k.split('-').includes(section));
  for (const couleur of [0, 1])
    for (const zone of [section, ...partagees]) {
      const max = (COQUE[zone] ?? PARTAGEES[zone])[couleur];
      const cle = `${zone}:${couleur}`;
      if ((char.coches[cle] ?? 0) < max) {
        char.coches[cle] = (char.coches[cle] ?? 0) + 1;
        return couleur === 0 ? 'blanche' : 'grise';
      }
    }
  return 'noire';
}

// L'attelage quitte l'Épave : case avant, sinon avant gauche puis droite
function detelerTout(partie, evenements) {
  for (const id of partie.aDeteler ?? []) deteler(partie, partie.chars[id], evenements);
  partie.aDeteler = [];
}

function deteler(partie, char, evenements) {
  const vers = partie.devants[char.case].find(id => !occupant(partie, id));
  if (!vers || char.degats.betes >= 60) return;
  const id = partie.chars.length;
  partie.chars.push({ id, nom: `Bêtes de ${char.nom}`, attelage: true, conducteur: null,
    case: vers, pmMax: char.pmMax, tours: char.tours, competence: 0,
    cochesVirages: char.cochesVirages, cochesFouet: char.cochesFouet, coches: {},
    epave: false, pmTour: 0, frenesie: char.frenesie,
    degats: { betes: char.degats.betes, avant: 0, arriere: 0, gauche: 0, droit: 0 } });
  evenements.push({ type: 'detelage', idChar: id, origine: char.id, vers });
}

// Une Épave n'encaisse plus rien
function blesser(partie, char, cible, points, evenements) {
  if (char.epave) return;
  if (char.attelage) cible = 'betes'; // dételées : elles prennent tout
  evenements.push({ type: 'degats', idChar: char.id, cible, points });
  if (cible === 'betes') {
    char.degats.betes = Math.min(60, char.degats.betes + points);
    const restants = 60 - char.degats.betes;
    for (const [n, pm] of SEUILS_PM) if (restants < n) char.pmMax = pm;
    if (char.attelage && restants === 0) { // Bêtes mortes : Épave
      char.epave = true;
      char.frenesie = false;
      evenements.push({ type: 'epave', idChar: char.id, case: char.case });
      larguer(partie, char, evenements);
      for (const p of aBordDe(partie, char)) mettreAPied(p, char.case);
      if (partie.mouvement?.idChar === char.id) partie.mouvement = null;
    } else if (char.attelage)
      for (const p of aBordDe(partie, char))
        evenements.push({ type: 'testChute', idChar: p.id });
    return;
  }
  for (let i = 0; i < points; i++) {
    char.degats[cible]++;
    const couleur = cocherCoque(char, cible);
    if (couleur === 'grise')
      for (const p of aBordDe(partie, char)) blesserConducteur(p, 1, evenements);
    if (couleur === 'noire') {
      char.epave = true;
      char.frenesie = false;
      evenements.push({ type: 'epave', idChar: char.id, case: char.case });
      larguer(partie, char, evenements);
      for (const p of aBordDe(partie, char)) {
        blesserConducteur(p, char.pmTour, evenements);
        mettreAPied(p, char.case);
        p.conducteur.sonne = 2; // ce tour et le suivant
      }
      if (partie.mouvement?.idChar === char.id) partie.mouvement = null;
      (partie.aDeteler ??= []).push(char.id);
      return;
    }
  }
}

// À appeler sur l'événement testEjection (1 réussit, 10 échoue)
export function resoudreEjection(partie, des, idChar, modificateur) {
  const p = partie.chars[idChar], c = p.conducteur;
  if (c.mort || c.char === null || c.traine || partie.chars[c.char].epave) return [];
  const de = des.d10(), seuil = avMod(p) + modificateur;
  const reussi = de === 1 || (de !== 10 && de <= seuil);
  const evenements = [{ type: 'ejection', idChar, de, seuil, ejecte: !reussi }];
  if (!reussi) {
    const v = partie.chars[c.char];
    mettreAPied(p, v.case);
    blesserConducteur(p, 1, evenements);
    if (partie.mouvement?.idChar === v.id && !pilote(partie, v)) partie.mouvement = null;
  }
  return evenements;
}

// L'attaquant entre dans la case occupée idCase (dir : A, AVG ou AVD)
function tamponner(piste, tables, partie, des, char, idCase, dir) {
  const cible = occupant(partie, idCase);
  const evenements = [{ type: 'tamponnement', idChar: char.id, idCible: cible.id }];
  const dejaEpave = char.epave;
  larguer(partie, char, evenements);
  larguer(partie, cible, evenements);
  let vers; // 'AG' ou 'AD' : où la cible est projetée
  if (dir === 'A') {
    blesser(partie, char, 'betes', 6, evenements);
    blesser(partie, cible, 'arriere', 6, evenements);
    // 1-5 : arrière gauche, ou arrière droit en Frénésie
    vers = (des.d10() <= 5) !== char.frenesie ? 'AG' : 'AD';
  } else {
    const gauche = dir === 'AVG';
    blesser(partie, char, gauche ? 'gauche' : 'droit', 3, evenements);
    blesser(partie, cible, gauche ? 'droit' : 'gauche', 6, evenements);
    vers = gauche ? 'AG' : 'AD';
  }
  const depart = char.case;
  char.case = null; // sa case se libère pendant la réaction en chaîne
  evenements.push(...projeter(piste, tables, partie, des, cible, vers));
  char.case = depart;
  // Détruit dans le choc : l'Épave reste sur place
  // (sauf si la cible a rebondi sur sa case : il prend alors la place libérée)
  if (dejaEpave || !char.epave || partie.chars.some(c => c !== char && c.case === depart))
    evenements.push(...entrer(piste, partie, des, char, idCase));
  return evenements;
}

// Projection en AG ou AD ; sans case de ce côté, c'est le mur
function projeter(piste, tables, partie, des, char, vers) {
  const voisines = piste.cases[char.case].voisines;
  let dest = voisines[vers], sens = vers, mur = null;
  if (!dest) {
    mur = vers === 'AD' ? 'droit' : 'gauche';
    // Rebond droit derrière : la case dont l'avant (A) est celle-ci
    dest = Object.keys(piste.cases)
      .find(id => piste.cases[id].voisines.A === char.case);
    // Il entre alors par le côté du mur : la cible suivante part à l'opposé
    sens = vers === 'AD' ? 'AG' : 'AD';
  }
  const evenements = [];
  const suivant = occupant(partie, dest);
  if (suivant) {
    const pousseVersDroite = sens === 'AD';
    evenements.push({ type: 'tamponnement', idChar: char.id, idCible: suivant.id });
    larguer(partie, char, evenements);
    larguer(partie, suivant, evenements);
    blesser(partie, char, pousseVersDroite ? 'droit' : 'gauche', 3, evenements);
    blesser(partie, suivant, pousseVersDroite ? 'gauche' : 'droit', 6, evenements);
    const depart = char.case;
    char.case = null;
    evenements.push(...projeter(piste, tables, partie, des, suivant, sens));
    char.case = depart;
  }
  evenements.push({ type: 'projection', idChar: char.id, vers: dest },
    ...entrer(piste, partie, des, char, dest, true));
  if (mur) evenements.push(...percuterMur(tables, partie, des, char, mur));
  return evenements;
}

// Table de Percussion du Mur (1D10) ; l'éjection reste à résoudre (AV)
export function percuterMur(tables, partie, des, char, cote) {
  const de = des.d10();
  const r = tables.mur.find(l => de >= l.min && de <= l.max);
  if (char.epave) return [];
  const evenements = [{ type: 'mur', idChar: char.id, cote, de }];
  larguer(partie, char, evenements);
  if (r.char) blesser(partie, char, cote, r.char, evenements);
  if (r.betes) blesser(partie, char, 'betes', r.betes, evenements);
  if (r.finFrenesie) char.frenesie = false;
  if (r.crash) {
    char.crash = true;
    evenements.push({ type: 'crash', idChar: char.id });
    if (partie.mouvement?.idChar === char.id) partie.mouvement = null;
  }
  if (r.ejection !== undefined && !char.epave)
    for (const p of aBordDe(partie, char))
      evenements.push({ type: 'testEjection', idChar: p.id, modificateur: r.ejection });
  return evenements;
}

function terminer(partie) {
  const m = partie.mouvement;
  if (!m) return;
  const epuise = m.restants === 0 && m.tirages === 0;
  if (partie.vainqueur !== null || (epuise && (m.fini || m.coups === COUPS_FOUET_MAX)))
    partie.mouvement = null;
}

export function peutFouetter(partie) {
  const m = partie.mouvement;
  return !!m && !m.fini && m.restants === 0 && m.tirages === 0
    && m.coups < COUPS_FOUET_MAX && !partie.chars[m.idChar].frenesie
    && !!pilote(partie, partie.chars[m.idChar]);
}

// Un coup de fouet : les cases gagnées se jouent ensuite avec deplacer()
export function fouetter(tables, partie, des) {
  if (!peutFouetter(partie)) throw new Error('Fouet impossible');
  const m = partie.mouvement, char = partie.chars[m.idChar];
  const de = des.d100();
  const ligne = cocher(tables.fouet, char.cochesFouet, de);
  const r = tables.fouet[ligne];
  const evenements = [{ type: 'fouet', de, ligne }];
  m.coups++;
  pilote(partie, char).aFouette = true; // plus de trident ce tour
  m.restants = r.avance ?? 0;
  if (r.betes) blesser(partie, char, 'betes', r.betes, evenements);
  if (r.char) blesser(partie, char, 'avant', r.char, evenements);
  if (r.frenesie && !char.epave) {
    char.frenesie = true;
    evenements.push({ type: 'frenesie' });
  }
  if (r.fin || r.frenesie) m.fini = true;
  detelerTout(partie, evenements);
  terminer(partie);
  return evenements;
}

// Arrêter là : les PM annoncés sont dus, les cases du fouet sont facultatives
export function finirMouvement(partie) {
  const m = partie.mouvement;
  if (!m) return;
  if (m.tirages > 0 || (m.coups === 0 && m.restants > 0))
    throw new Error('Mouvement incomplet');
  partie.mouvement = null;
}

// Coche une case de la table : ligne du dé, sinon la suivante qui a une case
// libre, sinon on repart du début. Table pleine : elle est effacée.
export function cocher(table, coches, de) {
  table.forEach((_, i) => { coches[i] ??= 0; });
  if (table.every((l, i) => coches[i] >= l.cases)) coches.fill(0);
  let i = table.findIndex(l => de >= l.min && de <= l.max);
  while (coches[i] >= table[i].cases) i = (i + 1) % table.length;
  coches[i]++;
  return i;
}

// 1) Tirer : le résultat attend la décision du joueur
export function tirerVirage(tables, partie, des) {
  const m = partie.mouvement;
  if (!m || m.tirages === 0 || m.resultat !== null)
    throw new Error('Aucun tirage à faire');
  const de = des.d100();
  const ligne = cocher(tables.virages, partie.chars[m.idChar].cochesVirages, de);
  m.resultat = ligne;
  return { de, ligne, ...tables.virages[ligne] };
}

// 2a) Dépenser 1 point de compétence pour refaire le tirage
export function relancerVirage(tables, partie, des) {
  const m = partie.mouvement;
  if (!m || m.resultat === null) throw new Error('Aucun tirage à remplacer');
  const char = partie.chars[m.idChar];
  const p = pilote(partie, char);
  if (!p || char.frenesie || p.competence === 0) throw new Error('Compétence inutilisable');
  p.competence--;
  m.resultat = null;
  return tirerVirage(tables, partie, des);
}

// 2b) Appliquer le résultat (deporter : choix du joueur si le résultat le permet)
export function appliquerVirage(piste, tables, partie, des, { deporter = false } = {}) {
  const m = partie.mouvement;
  if (!m || m.resultat === null) throw new Error('Aucun résultat à appliquer');
  const char = partie.chars[m.idChar];
  const r = tables.virages[m.resultat];
  const evenements = [];
  m.resultat = null;
  m.tirages--;

  let dir = null, lignes = 0;
  if (r.effet === 'derapage') { dir = 'AVD'; lignes = r.lignes; }
  else if (r.effet === 'deporter' && deporter) { dir = 'AVG'; lignes = 1; }

  // Ces déplacements ne coûtent pas de PM et ne provoquent aucun tirage
  for (let n = 0; n < lignes && partie.vainqueur === null
    && partie.mouvement === m; n++) {
    const vers = piste.cases[char.case].voisines[dir];
    if (!vers) {
      if (r.effet === 'derapage') { // mur extérieur : fin de la série
        m.tirages = 0;
        evenements.push(...percuterMur(tables, partie, des, char, 'droit'));
      }
      break;
    }
    evenements.push({ type: r.effet, vers }, ...(occupant(partie, vers)
      ? tamponner(piste, tables, partie, des, char, vers, dir)
      : entrer(piste, partie, des, char, vers)));
  }
  detelerTout(partie, evenements);
  terminer(partie);
  return evenements;
}

// Sans Conducteur ou Frénétique : tout droit, jusqu'au premier obstacle
export function mouvementAuto(piste, tables, partie, des, idChar) {
  const char = partie.chars[idChar];
  if (partie.mouvement) throw new Error('Un mouvement est déjà en cours');
  const libre = !pilote(partie, char);
  if (char.epave || (!libre && !char.frenesie)) throw new Error('Mouvement automatique impossible');
  const pm = char.pmMax + (char.frenesie ? des.d10() : 0);
  char.pmTour = pm;
  const m = partie.mouvement = { idChar, annonces: pm, restants: pm,
    tirages: 0, resultat: null, coups: 0, fini: true };
  const evenements = [];
  while (partie.mouvement === m) {
    if (m.tirages > 0) {
      tirerVirage(tables, partie, des);
      evenements.push(...appliquerVirage(piste, tables, partie, des));
    } else if (m.restants > 0) {
      const obstacle = coupsPossibles(piste, partie).find(c => c.dir === 'A').type !== 'libre';
      evenements.push(...deplacer(piste, tables, partie, des, 'A'));
      if (obstacle) { m.restants = 0; m.tirages = 0; partie.mouvement = null; }
    } else partie.mouvement = null;
  }
  return evenements;
}

// Fin de la phase de Mouvement : blessures de Frénésie, puis programme TOG
export function finPhaseMouvement(piste, partie) {
  if (partie.mouvement) throw new Error('Un mouvement est déjà en cours');
  const evenements = [];
  for (const char of partie.chars)
    if (char.frenesie && !char.epave) blesser(partie, char, 'betes', 4, evenements);
  for (const p of partie.chars) {
    const t = p.conducteur?.traine;
    if (!t || !t.cases || p.conducteur.mort) continue;
    blesserConducteur(p, t.cases, evenements);
    t.cases = 0;
  }

  // Le laser part quand l'avant-dernier boucle le tour surveillé
  partie.tourTOG ??= 1;
  const enCourse = ordreDeCourse(piste, partie).map(id => partie.chars[id])
    .filter(p => p.conducteur && !p.conducteur.mort && p.conducteur.char !== null);
  const char = p => partie.chars[p.conducteur.char];
  if (enCourse.filter(p => !char(p).frenesie).length < 2) return evenements;
  if (enCourse.filter(p => p.conducteur.tours >= partie.tourTOG).length >= enCourse.length - 1) {
    const dernier = char(enCourse.at(-1));
    if (!dernier.frenesie) {
      dernier.frenesie = true;
      evenements.push({ type: 'tog', idChar: dernier.id, tour: partie.tourTOG },
        { type: 'frenesie', idChar: dernier.id });
    }
    partie.tourTOG++;
  }
  return evenements;
}

// ---------- Phase de Combat ----------
// [PV restants minimum, SRA normal, modificateur de dommages]
const BETES = [[46, 6, 5], [31, 5, 0], [16, 4, -3], [0, 3, -4]];
const etatBetes = char => BETES.find(([n]) => 60 - char.degats.betes >= n);

// Case juste derrière : celle dont l'avant (A) est idCase
const derriere = (piste, idCase) =>
  Object.keys(piste.cases).find(id => piste.cases[id].voisines.A === idCase);

// Position de « vers » vue depuis « de » : A, AVG, AVD, AG, AD, AR, ICI ou null
function direction(piste, de, vers) {
  if (de === vers) return 'ICI';
  if (derriere(piste, de) === vers) return 'AR';
  return Object.entries(piste.cases[de].voisines).find(([, v]) => v === vers)?.[0] ?? null;
}

// Distance en cases (limitée à 2, la portée du trident)
function distance(piste, de, vers) {
  const autour = id => [...Object.values(piste.cases[id].voisines), derriere(piste, id)]
    .filter(Boolean);
  if (de === vers) return 0;
  if (autour(de).includes(vers)) return 1;
  return autour(de).some(v => autour(v).includes(vers)) ? 2 : Infinity;
}

// Vérifie qu'une attaque est permise et calcule son seuil
// idChar : le Conducteur ; idCible : un Conducteur, ou un véhicule ('betes', 'char')
function preparer(piste, partie, action) {
  const { type, idChar, idCible } = action;
  const p = partie.chars[idChar], c = p?.conducteur;
  const refus = raison => { throw new Error(`Action interdite (${type}) : ${raison}`); };
  if (!c || c.mort || c.sonne || c.agi || c.traine) refus('Conducteur incapable d\'agir');
  const v = c.char === null ? null : partie.chars[c.char];
  const seul = !!v && pilote(partie, v) === p;
  if (type === 'reprise') {
    if (!seul || !v.frenesie || !v.repriseOuverte) refus('pas de reprise possible');
    return { ...action, veh: v.id, seuil: avMod(p) - etatBetes(v)[1] };
  }
  const t = partie.chars[idCible];
  const cible = action.cible ?? (type === 'betes' ? 'char' : 'conducteur');
  const d = t?.conducteur;
  if (!t || (cible === 'conducteur' && (t === p || !d || d.mort))) refus('cible absente');
  const aPied = cible === 'conducteur' && d.case !== null;
  const traine = cible === 'conducteur' && !!d.traine;
  if (cible !== 'conducteur' && (t.epave || t === v)) refus('mauvaise cible');
  if (type === 'betes' ? !(cible === 'char' || aPied || traine) : cible === 'char') refus('mauvaise cible');
  const tv = cible !== 'conducteur' ? t : aPied ? null : partie.chars[d.char];
  const ici = c.case ?? v.case, la = aPied ? d.case : tv.case;
  const dir = direction(piste, ici, la);
  const ok = seuil => ({ ...action, cible, veh: c.char, seuil });
  if (type === 'contact') {
    const memeChar = !!v && !aPied && !traine && d.char === v.id;
    if (!memeChar && !(c.case !== null && aPied && dir === 'ICI')) refus('même Char ou même case');
    return ok(avMod(p));
  }
  if (!v || v.epave) refus('il faut être sur son Char');
  if (!seul) refus('adversaire à bord : combat au contact seulement');
  if (v.frenesie) refus('Bêtes frénétiques');
  if (type === 'betes') {
    if (!AVANT.includes(dir)) refus('cible hors des cases avant');
    return ok(etatBetes(v)[1]);
  }
  if (v.attelage) refus('sur les Bêtes, seules leurs attaques sont possibles');
  if (type === 'trident' || type === 'lancer') {
    if (p.aFouette) refus('il a fouetté ce tour');
    if (c.sansTrident) refus('trident déjà lancé');
  }
  if (type === 'lancer') {
    const n = distance(piste, ici, la);
    if (n < 1 || n > 2) refus('portée de 1 à 2 cases');
    return ok(avMod(p) - n);
  }
  const adjacent = dir !== null && dir !== 'ICI';
  const surPieton = aPied && dir === 'ICI';
  const mien = traine && tv === v;
  const permis = {
    trident: surPieton || mien || (!traine && adjacent && dir !== 'A' && dir !== 'AR'),
    fouetConducteur: surPieton || mien || (adjacent && dir !== 'AR'),
    fouetBetes: cible === 'betes' && adjacent && dir !== 'A',
  }[type];
  if (!permis) refus('cible hors de portée');
  return ok(avMod(p));
}

// Bêtes frénétiques : cible au hasard dans les cases avant, piétons et traînés d'abord
function ciblesFrenesie(piste, partie, des) {
  return partie.chars.filter(c => c.frenesie && !c.epave).flatMap(char => {
    const devant = partie.devants[char.case];
    const devantChars = devant.map(id => occupant(partie, id)).filter(t => t && !t.epave);
    const tendres = [...devant.flatMap(id => pietons(partie, id)),
      ...devantChars.flatMap(v => occupants(partie, v).filter(p => p.conducteur.traine))]
      .map(t => ({ idCible: t.id, cible: 'conducteur' }));
    const choix = tendres.length ? tendres
      : devantChars.map(t => ({ idCible: t.id, cible: 'char' }));
    if (!choix.length) return [];
    let i = 0;
    if (choix.length > 1) {
      const limite = 10 - 10 % choix.length;
      let de = des.d10();
      while (de > limite) de = des.d10();
      i = Math.floor((de - 1) * choix.length / limite);
    }
    return [{ type: 'betes', idChar: char.id, veh: char.id, ...choix[i], seuil: sraFrenesie(char) }];
  });
}

// Attaques simultanées : tout est vérifié et tiré avant d'appliquer le moindre effet
export function resoudreCombat(piste, tables, partie, des, actions) {
  if (partie.mouvement) throw new Error('Un mouvement est déjà en cours');
  if (new Set(actions.map(a => a.idChar)).size !== actions.length)
    throw new Error('Une seule action par Conducteur');
  const attaques = actions.filter(a => !SPECIALES.includes(a.type))
    .map(a => preparer(piste, partie, a));
  const speciales = actions.filter(a => SPECIALES.includes(a.type))
    .map(a => [a, preparerSpeciale(piste, partie, a)]);
  const jets = [...attaques, ...ciblesFrenesie(piste, partie, des)].map(a => {
    const de = des.d10(), reussi = de === 1 || (de !== 10 && de <= a.seuil);
    let points = { contact: de, fouetConducteur: 1, trident: 3, lancer: 3 }[a.type] ?? 0;
    if (a.type === 'betes' && reussi)
      points = Math.max(1, des.d10() + etatBetes(partie.chars[a.veh])[2]);
    return { ...a, de, reussi, points };
  });
  const evenements = [], fouettes = [];
  for (const j of jets) {
    const t = partie.chars[j.idCible];
    evenements.push({ ...j, type: 'attaque', attaque: j.type });
    if (j.type === 'lancer') partie.chars[j.idChar].conducteur.sansTrident = true;
    if (!j.reussi) continue;
    if (j.type === 'reprise') {
      partie.chars[j.veh].frenesie = false;
      evenements.push({ type: 'reprise', idChar: j.veh });
    } else if (j.type === 'fouetBetes') fouettes.push(t);
    else if (j.cible === 'conducteur') blesserConducteur(t, j.points, evenements);
    // Char attaqué par des Bêtes : à l'arrière
    else blesser(partie, t, j.cible === 'betes' ? 'betes' : 'arriere', j.points, evenements);
  }
  // Sauts et dételages, puis les coups de fouet, qui déplacent
  for (const [a, seuil] of speciales)
    evenements.push(...jouerSpeciale(piste, tables, partie, des, a, seuil, true));
  for (const t of fouettes) subirFouet(piste, tables, partie, des, t, evenements);
  detelerTout(partie, evenements);
  return evenements;
}

// Tirage Fouet subi : la victime avance tout droit, virages compris
function subirFouet(piste, tables, partie, des, char, evenements) {
  if (char.epave) return;
  const de = des.d100(), ligne = cocher(tables.fouet, char.cochesFouet, de);
  const r = tables.fouet[ligne];
  evenements.push({ type: 'fouetSubi', idChar: char.id, de, ligne });
  if (r.betes) blesser(partie, char, 'betes', r.betes, evenements);
  if (r.char) blesser(partie, char, 'avant', r.char, evenements);
  if (r.frenesie && !char.epave) {
    char.frenesie = true;
    evenements.push({ type: 'frenesie', idChar: char.id });
  }
  if (!r.avance || char.epave) return;
  const m = partie.mouvement = { idChar: char.id, annonces: char.pmTour,
    restants: r.avance, tirages: 0, resultat: null, coups: 0, fini: true };
  while (partie.mouvement === m && (m.tirages > 0 || m.restants > 0)) {
    if (m.tirages > 0) {
      tirerVirage(tables, partie, des);
      evenements.push(...appliquerVirage(piste, tables, partie, des));
    } else {
      const devant = coupsPossibles(piste, partie).find(c => c.dir === 'A');
      evenements.push(...deplacer(piste, tables, partie, des, 'A'));
      if (devant.type !== 'libre') break;
    }
  }
  partie.mouvement = null;
}
