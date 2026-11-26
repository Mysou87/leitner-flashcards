// ── Tests QCM en classe (app élève) ───────────────────────────
// Un test est ouvert et fermé par un·e prof depuis l'admin, pour une liste
// d'élèves précise (ses classes). Plusieurs tests peuvent être ouverts en même
// temps pour des classes différentes : l'élève ne voit que ceux qui le visent.
// Chaque élève reçoit ses propres questions, tirées au hasard parmi les cartes
// des paquets du test qui ont des distracteurs. Une seule tentative.

let testsOuverts = [];  // tests ouverts qui visent l'élève connecté
let mesTentatives = {}; // test_id -> ligne de test_attempts
let testCourant = null; // { test, tentative }
let testIndex = 0;

function echapper(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function melanger(tableau) {
  const t = [...tableau];
  for (let i = t.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [t[i], t[j]] = [t[j], t[i]];
  }
  return t;
}

// Distracteurs utilisables d'une carte : au moins 3 textes non vides,
// différents de la bonne réponse
function distracteursValides(carte) {
  if (!Array.isArray(carte.distractors)) return null;
  const bonne = String(carte.back || '').trim();
  const d = [...new Set(carte.distractors.map(x => String(x || '').trim()))]
    .filter(x => x && x !== bonne);
  return d.length >= 3 ? d.slice(0, 3) : null;
}

// ── Liste des tests ouverts sur l'accueil ─────────────────────
async function chargerTests() {
  if (!student) return;
  const { data: tests, error } = await db
    .from('tests')
    .select('id, name, deck_ids, nb_questions, seuil, is_open')
    .eq('is_open', true)
    .contains('student_ids', [student.id]);

  // Table absente (script SQL pas encore lancé) ou réseau : on n'affiche rien
  testsOuverts = error ? [] : (tests || []);
  mesTentatives = {};
  if (testsOuverts.length > 0) {
    const { data: tentatives } = await db
      .from('test_attempts')
      .select('*')
      .eq('student_id', student.id)
      .in('test_id', testsOuverts.map(t => t.id));
    (tentatives || []).forEach(a => { mesTentatives[a.test_id] = a; });
  }
  renderTestsOuverts();
  if (!error) await chargerMesTests();
}

// ── Page « Mes tests » : tous les tests envoyés, ouverts ou fermés ──
let mesTestsPasses = []; // [{ test, tentative }] du plus récent au plus ancien
let retourCorrection = 'view-decks'; // d'où on a ouvert la correction

async function chargerMesTests() {
  const { data: envoyes } = await db
    .from('test_attempts')
    .select('*')
    .eq('student_id', student.id)
    .not('submitted_at', 'is', null)
    .order('submitted_at', { ascending: false });
  const ids = [...new Set((envoyes || []).map(a => a.test_id))];
  let tests = [];
  if (ids.length > 0) {
    const { data } = await db.from('tests').select('id, name, seuil').in('id', ids);
    tests = data || [];
  }
  const parId = Object.fromEntries(tests.map(t => [t.id, t]));
  mesTestsPasses = (envoyes || [])
    .filter(a => parId[a.test_id])
    .map(a => ({ test: parId[a.test_id], tentative: a }));

  const lien = document.getElementById('mes-tests-link');
  if (mesTestsPasses.length === 0) { lien.classList.add('hidden'); return; }
  const reussis = mesTestsPasses.filter(x => x.tentative.passed).length;
  document.getElementById('mes-tests-summary').textContent =
    `${mesTestsPasses.length} test${mesTestsPasses.length > 1 ? 's' : ''} · ` +
    `${reussis} réussi${reussis > 1 ? 's' : ''}`;
  lien.classList.remove('hidden');
}

function renderMesTests() {
  const zone = document.getElementById('mes-tests-list');
  zone.innerHTML = '';
  mesTestsPasses.forEach(({ test, tentative: a }) => {
    const date = new Date(a.submitted_at).toLocaleDateString('fr-BE', { day: 'numeric', month: 'long', year: 'numeric' });
    const carte = document.createElement('div');
    carte.className = 'deck-card';
    carte.innerHTML = `
      <div class="deck-info">
        <h3>${echapper(test.name)}</h3>
        <div class="deck-meta">${date} · ${a.passed ? '✅ Réussi' : '❌ Non réussi'}</div>
      </div>
      <div class="due-badge ${a.passed ? 'up-to-date' : ''}">${a.score} / ${a.total}</div>`;
    carte.addEventListener('click', () => {
      retourCorrection = 'view-mes-tests';
      afficherResultatTest(test, a);
    });
    zone.appendChild(carte);
  });
}

document.getElementById('mes-tests-link').addEventListener('click', () => {
  renderMesTests();
  showView('view-mes-tests');
});

document.getElementById('btn-back-mes-tests').addEventListener('click', () => {
  refreshDecksView();
  showView('view-decks');
});

function renderTestsOuverts() {
  const zone = document.getElementById('tests-ouverts');
  zone.innerHTML = '';
  testsOuverts.forEach(test => {
    const a = mesTentatives[test.id];
    let etat;
    let badge;
    if (a && a.submitted_at) {
      etat = 'Envoyé · touche pour revoir ta correction';
      badge = `${a.score} / ${a.total}`;
    } else if (a) {
      etat = 'Commencé · touche pour continuer';
      badge = 'Continuer';
    } else {
      etat = `${test.nb_questions} questions · réussi à partir de ${test.seuil} %`;
      badge = 'Commencer';
    }
    const carte = document.createElement('div');
    carte.className = 'deck-card test-ouvert' + (a && a.submitted_at ? ' envoye' : '');
    carte.innerHTML = `
      <div class="deck-info">
        <h3>📝 Test : ${echapper(test.name)}</h3>
        <div class="deck-meta">${etat}</div>
      </div>
      <div class="due-badge">${badge}</div>`;
    carte.addEventListener('click', () => { retourCorrection = 'view-decks'; ouvrirTest(test); });
    zone.appendChild(carte);
  });
}

// Un test ouvert pendant que l'élève est déjà sur l'accueil doit apparaitre
// sans qu'il doive recharger la page
setInterval(() => {
  if (!student || document.visibilityState !== 'visible') return;
  if (!document.getElementById('view-decks').classList.contains('active')) return;
  chargerTests();
}, 20000);

// ── Démarrer ou reprendre un test ─────────────────────────────
async function ouvrirTest(test) {
  const existante = mesTentatives[test.id];
  if (existante && existante.submitted_at) {
    afficherResultatTest(test, existante);
    return;
  }

  // Le test a peut-être été fermé depuis l'affichage de l'accueil
  const { data: frais } = await db.from('tests').select('is_open').eq('id', test.id).maybeSingle();
  if (!frais || !frais.is_open) {
    alert('Ce test est fermé.');
    chargerTests();
    return;
  }

  let tentative = existante;
  if (!tentative) {
    tentative = await creerTentative(test);
    if (!tentative) return;
  }
  testCourant = { test, tentative };
  // Reprendre à la première question sans réponse
  const premiere = tentative.questions.findIndex(q => q.chosen == null);
  testIndex = premiere === -1 ? 0 : premiere;
  showView('view-test');
  renderQuestionTest();
}

// Tirage : au moins une question de chaque paquet coché (une carte au hasard
// par paquet, paquets pris dans un ordre aléatoire s'il y en a plus que de
// questions), puis le reste au hasard parmi toutes les cartes restantes.
// L'ordre final est mélangé, pour ne pas regrouper les questions par paquet.
function tirerCartes(eligibles, nb) {
  const parPaquet = {};
  melanger(eligibles).forEach(c => { (parPaquet[c.deck_id] = parPaquet[c.deck_id] || []).push(c); });
  const choisies = melanger(Object.values(parPaquet)).slice(0, nb).map(cartes => cartes[0]);
  const dejaPrises = new Set(choisies.map(c => c.id));
  const reste = melanger(eligibles.filter(c => !dejaPrises.has(c.id)));
  return melanger([...choisies, ...reste.slice(0, Math.max(0, nb - choisies.length))]);
}

async function creerTentative(test) {
  const { data: cartes, error } = await toutesLesLignes(() => db
    .from('cards')
    .select('id, deck_id, front, back, distractors')
    .in('deck_id', test.deck_ids)
    .eq('is_active', true));
  if (error) { alert('Impossible de charger le test. Réessaie dans un instant.'); return null; }

  const eligibles = (cartes || []).filter(c => distracteursValides(c));
  if (eligibles.length === 0) {
    alert('Ce test n\'a pas encore de questions. Préviens ton enseignante.');
    return null;
  }

  const questions = tirerCartes(eligibles, test.nb_questions).map(c => {
    const options = melanger([c.back.trim(), ...distracteursValides(c)]);
    return {
      card_id: c.id,
      deck_id: c.deck_id,
      front: c.front,
      options,
      correct: options.indexOf(c.back.trim()),
      chosen: null,
    };
  });

  const { data, error: errInsert } = await db
    .from('test_attempts')
    .insert({ test_id: test.id, student_id: student.id, questions })
    .select()
    .single();

  if (errInsert) {
    // Déjà commencé sur un autre appareil : on reprend cette tentative-là
    const { data: deja } = await db.from('test_attempts').select('*')
      .eq('test_id', test.id).eq('student_id', student.id).maybeSingle();
    if (deja) {
      mesTentatives[test.id] = deja;
      if (deja.submitted_at) { afficherResultatTest(test, deja); return null; }
      return deja;
    }
    alert('Impossible de démarrer le test. Réessaie dans un instant.');
    return null;
  }
  mesTentatives[test.id] = data;
  return data;
}

// ── Affichage d'une question ──────────────────────────────────
function renderQuestionTest() {
  const { test, tentative } = testCourant;
  const qs = tentative.questions;
  const q = qs[testIndex];

  document.getElementById('test-titre').textContent = test.name;
  document.getElementById('test-compteur').textContent = `${testIndex + 1} / ${qs.length}`;
  const repondues = qs.filter(x => x.chosen != null).length;
  document.getElementById('test-barre').style.width = (repondues / qs.length * 100) + '%';

  const enonce = document.getElementById('test-question');
  enonce.innerHTML = md(q.front);
  renderMath(enonce);

  const zone = document.getElementById('test-options');
  zone.innerHTML = '';
  q.options.forEach((opt, i) => {
    // Un <div> plutôt qu'un <button> : certains navigateurs (téléphones,
    // tablettes) stylent le contenu des boutons à leur façon et la barre de
    // fraction de KaTeX, très fine, y disparaissait.
    const bouton = document.createElement('div');
    bouton.setAttribute('role', 'button');
    bouton.tabIndex = 0;
    bouton.className = 'qcm-option' + (q.chosen === i ? ' choisie' : '');
    bouton.innerHTML = `<span class="qcm-lettre">${'ABCD'[i]}</span><div class="qcm-texte">${md(opt)}</div>`;
    renderMath(bouton);
    bouton.addEventListener('click', () => choisirReponse(i));
    bouton.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choisirReponse(i); }
    });
    zone.appendChild(bouton);
  });

  document.getElementById('btn-test-prec').disabled = testIndex === 0;
  const derniere = testIndex === qs.length - 1;
  document.getElementById('btn-test-suiv').classList.toggle('hidden', derniere);
  document.getElementById('btn-test-envoyer').classList.toggle('hidden', !derniere);
}

let sauvegardeEnAttente = null;

function choisirReponse(i) {
  const { tentative } = testCourant;
  tentative.questions[testIndex].chosen = i;
  renderQuestionTest();
  // Enregistrer à chaque choix : si l'élève recharge ou change d'appareil,
  // il retrouve ses réponses. Aucune ligne mise à jour = copie déjà ramassée.
  sauvegardeEnAttente = db.from('test_attempts')
    .update({ questions: tentative.questions })
    .eq('id', tentative.id)
    .is('submitted_at', null)
    .select('id')
    .then(({ data, error }) => {
      if (!error && data && data.length === 0) verifierRamassage();
    });
}

// L'enseignante a fermé le test pendant que l'élève le passait : sa copie a
// été envoyée telle quelle depuis l'admin. On le prévient et on montre la
// correction. Renvoie true si c'est le cas.
let verificationEnCours = false;
async function verifierRamassage() {
  if (!testCourant || verificationEnCours) return false;
  verificationEnCours = true;
  const { test, tentative } = testCourant;
  const { data } = await db.from('test_attempts').select('*').eq('id', tentative.id).maybeSingle();
  verificationEnCours = false;
  if (!data || !data.submitted_at || !testCourant) return false;
  mesTentatives[test.id] = data;
  testCourant = null;
  alert('Le test a été fermé par ton enseignante : tes réponses ont été envoyées telles quelles.');
  afficherResultatTest(test, data);
  return true;
}

// Sans clic de l'élève, on s'en rend compte au plus tard après 15 secondes
setInterval(() => {
  if (!testCourant || document.visibilityState !== 'visible') return;
  if (!document.getElementById('view-test').classList.contains('active')) return;
  verifierRamassage();
}, 15000);

document.getElementById('btn-test-prec').addEventListener('click', () => {
  if (testIndex > 0) { testIndex--; renderQuestionTest(); }
});

document.getElementById('btn-test-suiv').addEventListener('click', () => {
  if (testIndex < testCourant.tentative.questions.length - 1) { testIndex++; renderQuestionTest(); }
});

document.getElementById('btn-test-quitter').addEventListener('click', () => {
  // Les réponses sont déjà enregistrées : il pourra reprendre tant que le test est ouvert
  testCourant = null;
  refreshDecksView();
  showView('view-decks');
  chargerTests();
});

document.getElementById('btn-test-envoyer').addEventListener('click', async () => {
  const { test, tentative } = testCourant;
  const qs = tentative.questions;
  const sansReponse = qs.filter(q => q.chosen == null).length;
  const message = sansReponse > 0
    ? `Il te reste ${sansReponse} question${sansReponse > 1 ? 's' : ''} sans réponse (comptée${sansReponse > 1 ? 's' : ''} fausse${sansReponse > 1 ? 's' : ''}). Envoyer quand même ?`
    : 'Envoyer ton test ? Tu ne pourras plus changer tes réponses.';
  if (!confirm(message)) return;

  const btn = document.getElementById('btn-test-envoyer');
  btn.disabled = true;
  btn.textContent = 'Envoi…';
  if (sauvegardeEnAttente) await sauvegardeEnAttente;
  if (!testCourant) { // ramassée entretemps : la correction est déjà affichée
    btn.disabled = false;
    btn.textContent = 'Envoyer le test ✓';
    return;
  }

  const score = qs.filter(q => q.chosen === q.correct).length;
  const total = qs.length;
  const maj = {
    questions: qs,
    score,
    total,
    passed: score * 100 >= test.seuil * total,
    submitted_at: new Date().toISOString(),
  };
  const { data, error } = await db.from('test_attempts')
    .update(maj).eq('id', tentative.id).is('submitted_at', null)
    .select().maybeSingle();

  btn.disabled = false;
  btn.textContent = 'Envoyer le test ✓';

  if (error) { alert('L\'envoi a échoué. Vérifie ta connexion et réessaie.'); return; }
  // Aucune ligne mise à jour : déjà envoyée depuis un autre appareil, ou
  // tentative effacée entretemps (« Nouvelle tentative » dans l'admin). On ne
  // montre un résultat que s'il est réellement enregistré en base.
  let finale = data;
  if (!finale) {
    const { data: enBase } = await db.from('test_attempts').select('*')
      .eq('test_id', test.id).eq('student_id', student.id).maybeSingle();
    if (enBase && enBase.submitted_at) {
      // Ramassée à la fermeture (ou envoyée depuis un autre appareil)
      alert('Ton test avait déjà été envoyé (fermeture du test par ton enseignante) : voici ta correction.');
      finale = enBase;
    } else if (enBase) {
      const { data: maj2 } = await db.from('test_attempts').update(maj)
        .eq('id', enBase.id).is('submitted_at', null).select().maybeSingle();
      finale = maj2;
    } else {
      const { data: cree } = await db.from('test_attempts')
        .insert({ test_id: test.id, student_id: student.id, ...maj }).select().maybeSingle();
      finale = cree;
    }
    if (!finale) {
      alert('Ton test n\'a pas pu être enregistré. Préviens ton enseignante avant de fermer la page.');
      return;
    }
  }
  mesTentatives[test.id] = finale;
  testCourant = null;
  afficherResultatTest(test, finale);
});

// ── Résultat et correction ────────────────────────────────────
function afficherResultatTest(test, a) {
  const pct = a.total > 0 ? Math.round(a.score / a.total * 100) : 0;
  document.getElementById('test-fin-emoji').textContent = a.passed ? '🎉' : '💪';
  document.getElementById('test-fin-titre').textContent = a.passed ? 'Test réussi !' : 'Test non réussi';
  document.getElementById('test-fin-stats').innerHTML = `
    <div class="stat-row"><span class="stat-label">Test</span><span class="stat-value">${echapper(test.name)}</span></div>
    <div class="stat-row"><span class="stat-label">Ta note</span><span class="stat-value ${a.passed ? 'good' : 'bad'}">${a.score} / ${a.total} (${pct} %)</span></div>
    <div class="stat-row"><span class="stat-label">Pour réussir</span><span class="stat-value">${test.seuil} %</span></div>`;

  const liste = document.getElementById('test-correction');
  liste.innerHTML = '';
  a.questions.forEach((q, n) => {
    const juste = q.chosen === q.correct;
    const bloc = document.createElement('div');
    bloc.className = 'correction-item ' + (juste ? 'juste' : 'faux');
    const titre = document.createElement('div');
    titre.className = 'correction-titre';
    titre.innerHTML = `<span>${juste ? '✓' : '✗'} Question ${n + 1}</span>${q.chosen == null ? '<span class="correction-vide">sans réponse</span>' : ''}`;
    const enonce = document.createElement('div');
    enonce.className = 'correction-enonce';
    enonce.innerHTML = md(q.front);
    bloc.append(titre, enonce);
    q.options.forEach((opt, i) => {
      const ligne = document.createElement('div');
      let classe = 'correction-option';
      let marque = '';
      if (i === q.correct) { classe += ' bonne'; marque = '✓'; }
      else if (i === q.chosen) { classe += ' mauvaise'; marque = '✗'; }
      ligne.className = classe;
      ligne.innerHTML = `<span class="qcm-lettre">${marque || 'ABCD'[i]}</span><div class="qcm-texte">${md(opt)}</div>`;
      bloc.appendChild(ligne);
    });
    renderMath(bloc);
    liste.appendChild(bloc);
  });

  showView('view-test-fin');
}

// Retour depuis la correction (bouton en bas et petite flèche en haut) :
// vers « Mes tests » si on venait de là, sinon vers l'accueil
['btn-test-fin-retour', 'btn-test-fin-haut'].forEach(id => {
  document.getElementById(id).addEventListener('click', () => {
    if (retourCorrection === 'view-mes-tests') {
      retourCorrection = 'view-decks';
      renderMesTests();
      showView('view-mes-tests');
      return;
    }
    refreshDecksView();
    showView('view-decks');
    chargerTests();
  });
});
