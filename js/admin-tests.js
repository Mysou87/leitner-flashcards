// ── TESTS QCM EN CLASSE (admin) ───────────────────────────────
// Créer un test (paquets + classes), l'ouvrir pendant le cours, le fermer,
// suivre les résultats. Plusieurs profs peuvent avoir chacun·e un test ouvert
// en même temps : un test vise une liste d'élèves précise (student_ids),
// figée à la création à partir des groupes cochés.
// Les questions viennent des cartes qui ont 3 distracteurs (cards.distractors).

let testDecks = [];
let testParPaquet = {};      // deck_id -> { total, qcm }
const testCoches = new Set(); // paquets cochés, conservés au changement de filtre
let tousLesTests = [];
let testAffiche = null;      // test dont les résultats sont affichés
let resultatsLignes = [];    // pour l'export Excel
let minuterieResultats = null;

const CLE_AUTEUR = 'leitner_auteur_tests';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function aDesDistracteurs(c) {
  return Array.isArray(c.distractors) &&
    c.distractors.filter(d => String(d || '').trim() && String(d).trim() !== String(c.back || '').trim()).length >= 3;
}

function auteurMemorise() {
  try { return localStorage.getItem(CLE_AUTEUR) || ''; } catch { return ''; }
}

async function loadTests() {
  const auteur = document.getElementById('test-auteur');
  if (!auteur.value) auteur.value = auteurMemorise();

  const [decksRes, cartesRes] = await Promise.all([
    db.from('decks').select('id, name, subject, year_level, is_active').order('year_level').order('name'),
    toutesLesLignes(() => db.from('cards').select('id, deck_id, back, distractors').eq('is_active', true)),
    chargerGroupes(), // js/admin.js
  ]);

  if (cartesRes.error) {
    document.getElementById('test-decks-list').innerHTML =
      '<p class="error">La base n\'est pas encore prête pour les tests : lance le script <code>sql/tests-qcm.sql</code> dans Supabase (SQL Editor).</p>';
    return;
  }

  testParPaquet = {};
  (cartesRes.data || []).forEach(c => {
    const s = testParPaquet[c.deck_id] || (testParPaquet[c.deck_id] = { total: 0, qcm: 0 });
    s.total++;
    if (aDesDistracteurs(c)) s.qcm++;
  });
  testDecks = (decksRes.data || []).filter(d => d.is_active);
  remplirFiltres('test', testDecks); // js/admin.js
  renderTestDecks();
  renderTestGroupes();
  await chargerListeTests();
}

function renderTestDecks() {
  const container = document.getElementById('test-decks-list');
  const visibles = filtrerPaquets('test', testDecks);
  if (visibles.length === 0) {
    container.innerHTML = '<p class="hint">Aucun paquet pour ce filtre.</p>';
    majEligibles();
    return;
  }
  container.innerHTML = visibles.map(d => {
    const s = testParPaquet[d.id] || { total: 0, qcm: 0 };
    return `
      <label class="quiz-deck">
        <input type="checkbox" value="${d.id}"${testCoches.has(d.id) ? ' checked' : ''}${s.qcm === 0 ? ' disabled' : ''}>
        <span class="quiz-deck-nom" style="${s.qcm === 0 ? 'opacity:0.5' : ''}">${esc(d.name)}</span>
        <span class="quiz-deck-meta">${esc(d.year_level)} · ${esc(d.subject || '')} · ${s.qcm} / ${s.total} cartes prêtes pour le QCM</span>
      </label>`;
  }).join('');
  majEligibles();
}

function majEligibles() {
  const n = [...testCoches].reduce((t, id) => t + ((testParPaquet[id] || {}).qcm || 0), 0);
  const nb = parseInt(document.getElementById('test-nb').value, 10) || 10;
  document.getElementById('test-eligibles').textContent = testCoches.size === 0
    ? 'Coche au moins un paquet (les paquets grisés n\'ont pas encore de distracteurs).'
    : `${n} question${n > 1 ? 's' : ''} possible${n > 1 ? 's' : ''} dans ${testCoches.size} paquet${testCoches.size > 1 ? 's' : ''}` +
      (n < nb ? ` : moins que ${nb}, chaque élève aura ${n} question${n > 1 ? 's' : ''}.` : '.');
}

document.getElementById('test-decks-list').addEventListener('change', (e) => {
  if (e.target.type !== 'checkbox') return;
  if (e.target.checked) testCoches.add(e.target.value); else testCoches.delete(e.target.value);
  majEligibles();
});
document.getElementById('test-nb').addEventListener('input', majEligibles);
brancherFiltres('test', renderTestDecks); // js/admin.js

function renderTestGroupes() {
  const zone = document.getElementById('test-groupes');
  const choisis = new Set([...zone.querySelectorAll('input:checked')].map(c => c.value));
  zone.innerHTML = groupesDisponibles.length === 0
    ? '<p class="hint">Groupes illisibles (données de l\'app de suivi indisponibles).</p>'
    : groupesDisponibles.map(g =>
        `<label class="quiz-option"><input type="checkbox" value="${esc(g.nom)}"${choisis.has(g.nom) ? ' checked' : ''}> ${esc(g.nom)} (${g.eleves.length})</label>`
      ).join('');
}

// ── Création ──────────────────────────────────────────────────
document.getElementById('btn-test-creer').addEventListener('click', async () => {
  const nom = document.getElementById('test-nom').value.trim();
  const auteur = document.getElementById('test-auteur').value.trim();
  const groupes = [...document.querySelectorAll('#test-groupes input:checked')].map(c => c.value);
  const nb = parseInt(document.getElementById('test-nb').value, 10);
  const seuil = parseInt(document.getElementById('test-seuil').value, 10);

  if (!nom) { showMsg('test-creer-msg', 'Donne un nom au test.', true); return; }
  if (testCoches.size === 0) { showMsg('test-creer-msg', 'Coche au moins un paquet.', true); return; }
  if (groupes.length === 0) { showMsg('test-creer-msg', 'Coche au moins une classe.', true); return; }
  if (!(nb >= 1)) { showMsg('test-creer-msg', 'Nombre de questions invalide.', true); return; }
  if (!(seuil >= 0 && seuil <= 100)) { showMsg('test-creer-msg', 'Seuil invalide (0 à 100).', true); return; }

  // Élèves des classes cochées, dédoublonnés, encore actifs dans l'app
  const { data: actifs } = await db.from('students').select('id').eq('is_active', true);
  const idsActifs = new Set((actifs || []).map(e => e.id));
  const eleves = [...new Set(groupesDisponibles.filter(g => groupes.includes(g.nom)).flatMap(g => g.eleves))]
    .filter(id => idsActifs.has(id));
  if (eleves.length === 0) { showMsg('test-creer-msg', 'Aucun élève actif dans ces classes.', true); return; }

  try { localStorage.setItem(CLE_AUTEUR, auteur); } catch { /* sans importance */ }

  const { error } = await db.from('tests').insert({
    name: nom,
    deck_ids: [...testCoches],
    student_ids: eleves,
    groupes,
    nb_questions: nb,
    seuil,
    created_by: auteur || null,
    is_open: false,
  });
  if (error) { showMsg('test-creer-msg', 'Erreur : ' + error.message, true); return; }

  showMsg('test-creer-msg', `Test créé pour ${eleves.length} élèves. Il est fermé : ouvre-le au moment du cours.`);
  document.getElementById('test-nom').value = '';
  await chargerListeTests();
});

// ── Liste des tests ───────────────────────────────────────────
async function chargerListeTests() {
  const [testsRes, tentRes] = await Promise.all([
    db.from('tests').select('*').order('created_at', { ascending: false }),
    toutesLesLignes(() => db.from('test_attempts').select('id, test_id, submitted_at')),
  ]);
  tousLesTests = testsRes.data || [];
  const envoyes = {};
  (tentRes.data || []).forEach(a => { if (a.submitted_at) envoyes[a.test_id] = (envoyes[a.test_id] || 0) + 1; });

  const miens = document.getElementById('tests-miens').checked;
  const moi = auteurMemorise();
  const liste = miens ? tousLesTests.filter(t => (t.created_by || '') === moi) : tousLesTests;

  const tbody = document.getElementById('tests-tbody');
  if (liste.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="color:var(--text-light)">Aucun test${miens ? ' à ton nom' : ''}.</td></tr>`;
    return;
  }
  const nomsPaquets = Object.fromEntries(testDecks.map(d => [d.id, d.name]));
  tbody.innerHTML = liste.map(t => `
    <tr class="${t.is_open ? 'test-ligne-ouverte' : ''}">
      <td><strong>${esc(t.name)}</strong><br>
        <span class="quiz-deck-meta">${t.nb_questions} questions · ${t.seuil} % · ${t.deck_ids.map(id => esc(nomsPaquets[id] || '?')).join(', ')}</span></td>
      <td>${esc((t.groupes || []).join(', '))}</td>
      <td>${esc(t.created_by || '—')}</td>
      <td><span class="badge ${t.is_open ? 'badge-green' : 'badge-gray'}">${t.is_open ? '🟢 Ouvert' : 'Fermé'}</span></td>
      <td>${envoyes[t.id] || 0} / ${t.student_ids.length}</td>
      <td style="white-space:nowrap;display:flex;gap:6px;flex-wrap:wrap">
        <button class="btn-sm" style="background:${t.is_open ? '#F1F5F9' : 'var(--success)'};color:${t.is_open ? 'var(--text)' : 'white'}"
          data-action="basculer" data-id="${t.id}">${t.is_open ? 'Fermer' : 'Ouvrir'}</button>
        <button class="btn-sm" style="background:var(--primary);color:white" data-action="resultats" data-id="${t.id}">Résultats</button>
        <button class="btn-sm" data-action="dupliquer" data-id="${t.id}" title="Recréer ce test (mêmes paquets, classes et réglages), fermé">Dupliquer</button>
        <button class="btn-sm" style="background:var(--danger);color:white" data-action="supprimer" data-id="${t.id}">Supprimer</button>
      </td>
    </tr>`).join('');
}

document.getElementById('tests-miens').addEventListener('change', chargerListeTests);

document.getElementById('tests-tbody').addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  const test = tousLesTests.find(t => t.id === btn.dataset.id);
  if (!test) return;

  if (btn.dataset.action === 'basculer') {
    const ouvrir = !test.is_open;
    if (ouvrir && !confirm(`Ouvrir « ${test.name} » ? Les élèves de ${(test.groupes || []).join(', ')} pourront le passer dès maintenant.`)) return;

    // Fermer = ramasser les copies : les tentatives commencées mais pas
    // envoyées sont envoyées telles quelles (sans réponse = faux).
    let enCours = [];
    if (!ouvrir) {
      const { data } = await db.from('test_attempts').select('id, questions')
        .eq('test_id', test.id).is('submitted_at', null);
      enCours = data || [];
      const message = enCours.length > 0
        ? `${enCours.length} élève${enCours.length > 1 ? 's n\'ont' : ' n\'a'} pas encore envoyé : ` +
          `${enCours.length > 1 ? 'leurs' : 'ses'} réponses seront ramassées et corrigées telles quelles. Fermer quand même ?`
        : `Fermer « ${test.name} » ?`;
      if (!confirm(message)) return;
    }

    btn.disabled = true;
    const { error } = await db.from('tests').update({ is_open: ouvrir }).eq('id', test.id);
    if (error) { alert('Erreur : ' + error.message); btn.disabled = false; return; }
    if (!ouvrir && enCours.length > 0) {
      const echecs = await ramasserCopies(test, enCours);
      if (echecs > 0) alert(`${echecs} copie(s) n'ont pas pu être ramassées (problème de connexion ?). Rouvre puis referme le test pour réessayer.`);
    }
    await chargerListeTests();
    if (ouvrir) afficherResultats(test.id);
    else if (testAffiche === test.id) afficherResultats(test.id);
  } else if (btn.dataset.action === 'resultats') {
    afficherResultats(test.id);
  } else if (btn.dataset.action === 'dupliquer') {
    btn.disabled = true;
    await dupliquerTest(test);
    btn.disabled = false;
  } else if (btn.dataset.action === 'supprimer') {
    if (!confirm(`Supprimer « ${test.name} » et TOUS ses résultats ? C'est définitif.`)) return;
    const { error } = await db.from('tests').delete().eq('id', test.id);
    if (error) { alert('Erreur : ' + error.message); return; }
    if (testAffiche === test.id) {
      testAffiche = null;
      document.getElementById('test-resultats').classList.add('hidden');
    }
    await chargerListeTests();
  }
});

// ── Ramassage des copies à la fermeture ───────────────────────
// Même calcul que l'envoi côté élève. Le filtre « submitted_at is null »
// évite d'écraser une copie envoyée par l'élève au même moment.
// Renvoie le nombre de copies qui n'ont pas pu être enregistrées.
async function ramasserCopies(test, tentatives) {
  const maintenant = new Date().toISOString();
  const resultats = await Promise.all(tentatives.map(a => {
    const qs = a.questions || [];
    const score = qs.filter(q => q.chosen === q.correct).length;
    return db.from('test_attempts').update({
      score,
      total: qs.length,
      passed: score * 100 >= test.seuil * qs.length,
      submitted_at: maintenant,
    }).eq('id', a.id).is('submitted_at', null);
  }));
  return resultats.filter(r => r.error).length;
}

// ── Dupliquer un test (2e essai) ──────────────────────────────
// Mêmes paquets, classes et réglages, nouveau nom « … (2) », créé fermé.
// Les résultats du test d'origine sont conservés.
async function dupliquerTest(test) {
  // « Test (2) » -> « Test (3) », sinon on ajoute « (2) » ; jamais un nom déjà pris
  const m = test.name.match(/^(.*) \((\d+)\)$/);
  const base = m ? m[1] : test.name;
  const pris = new Set(tousLesTests.map(t => t.name));
  let n = m ? Number(m[2]) + 1 : 2;
  while (pris.has(`${base} (${n})`)) n++;
  const nom = `${base} (${n})`;

  // Élèves recalculés à partir des classes actuelles (arrivées, départs depuis
  // le premier test). Si une classe n'est plus lisible, on garde l'ancienne liste.
  await chargerGroupes(); // js/admin.js
  const groupes = test.groupes || [];
  let eleves = test.student_ids;
  const trouves = groupesDisponibles.filter(g => groupes.includes(g.nom));
  if (groupes.length > 0 && trouves.length === groupes.length) {
    const { data: actifs } = await db.from('students').select('id').eq('is_active', true);
    const idsActifs = new Set((actifs || []).map(e => e.id));
    const recalcules = [...new Set(trouves.flatMap(g => g.eleves))].filter(id => idsActifs.has(id));
    if (recalcules.length > 0) eleves = recalcules;
  }

  const auteur = document.getElementById('test-auteur').value.trim() || test.created_by || null;
  const { error } = await db.from('tests').insert({
    name: nom,
    deck_ids: test.deck_ids,
    student_ids: eleves,
    groupes,
    nb_questions: test.nb_questions,
    seuil: test.seuil,
    created_by: auteur,
    is_open: false,
  });
  if (error) { alert('Erreur : ' + error.message); return; }
  await chargerListeTests();
  alert(`Test « ${nom} » créé (fermé). Ouvre-le au moment du cours.`);
}

// ── Résultats d'un test ───────────────────────────────────────
async function afficherResultats(testId, { defiler = true } = {}) {
  testAffiche = testId;
  const test = tousLesTests.find(t => t.id === testId);
  if (!test) return;

  const [elevesRes, tentRes] = await Promise.all([
    db.from('students').select('id, first_name, last_name').in('id', test.student_ids),
    db.from('test_attempts').select('*').eq('test_id', testId),
  ]);
  const tentatives = Object.fromEntries((tentRes.data || []).map(a => [a.student_id, a]));
  const eleves = (elevesRes.data || []).sort((a, b) =>
    a.last_name.localeCompare(b.last_name, 'fr') || a.first_name.localeCompare(b.first_name, 'fr'));

  // Classe affichée = celles du test auxquelles l'élève appartient
  const classeDe = id => (groupesParEleve.get(id) || []).filter(g => (test.groupes || []).includes(g)).join(', ');

  resultatsLignes = eleves.map(e => {
    const a = tentatives[e.id];
    let statut = 'Pas commencé';
    if (a && a.submitted_at) statut = 'Envoyé';
    else if (a) statut = `En cours (${a.questions.filter(q => q.chosen != null).length}/${a.questions.length})`;
    return { eleve: e, classe: classeDe(e.id), tentative: a, statut };
  });

  const envoyes = resultatsLignes.filter(l => l.tentative && l.tentative.submitted_at);
  const reussis = envoyes.filter(l => l.tentative.passed).length;
  const enCours = resultatsLignes.filter(l => l.tentative && !l.tentative.submitted_at).length;
  const moyenne = envoyes.length
    ? (envoyes.reduce((s, l) => s + l.tentative.score / l.tentative.total, 0) / envoyes.length * 100).toFixed(0) + ' %'
    : '—';

  document.getElementById('test-resultats-titre').textContent =
    `Résultats — ${test.name} ${test.is_open ? '(ouvert)' : '(fermé)'}`;
  document.getElementById('test-resultats-bilan').textContent =
    `${envoyes.length} envoyé${envoyes.length > 1 ? 's' : ''} sur ${eleves.length} · ${enCours} en cours · ` +
    `${reussis} réussi${reussis > 1 ? 's' : ''} (≥ ${test.seuil} %) · moyenne ${moyenne}` +
    (test.is_open ? ' · actualisation automatique toutes les 10 s' : '');

  renderPlusRates(envoyes.map(l => l.tentative));

  const tbody = document.getElementById('test-resultats-tbody');
  tbody.innerHTML = resultatsLignes.map((l, i) => {
    const a = l.tentative;
    const fini = a && a.submitted_at;
    return `
      <tr>
        <td>${esc(l.eleve.last_name)} ${esc(l.eleve.first_name)}</td>
        <td>${esc(l.classe)}</td>
        <td>${esc(l.statut)}</td>
        <td>${fini ? `${a.score} / ${a.total}` : '—'}</td>
        <td>${fini ? (a.passed ? '<span class="badge badge-green">✅ Réussi</span>' : '<span class="badge badge-red">❌ Non réussi</span>') : ''}</td>
        <td style="white-space:nowrap;display:flex;gap:6px">
          ${a ? `<button class="btn-sm" data-detail="${i}">Détail</button>` : ''}
          ${a ? `<button class="btn-sm" data-reset="${a.id}" data-nom="${esc(l.eleve.first_name)} ${esc(l.eleve.last_name)}">Nouvelle tentative</button>` : ''}
        </td>
      </tr>
      <tr class="test-detail hidden" id="detail-${i}"><td colspan="6"></td></tr>`;
  }).join('');

  const panneau = document.getElementById('test-resultats');
  panneau.classList.remove('hidden');
  if (defiler) panneau.scrollIntoView({ behavior: 'smooth', block: 'start' });

  clearInterval(minuterieResultats);
  minuterieResultats = null;
  if (test.is_open) {
    minuterieResultats = setInterval(() => {
      const ongletVisible = document.getElementById('tab-tests').classList.contains('active');
      if (!ongletVisible || document.visibilityState !== 'visible' || testAffiche !== testId) return;
      // Ne pas effacer un détail que la prof est en train de lire
      if (document.querySelector('#test-resultats-tbody .test-detail:not(.hidden)')) return;
      afficherResultats(testId, { defiler: false });
    }, 10000);
  }
}

// Les 5 questions les plus ratées parmi les tests envoyés
function renderPlusRates(tentatives) {
  const zone = document.getElementById('test-plus-rates');
  const stats = {};
  tentatives.forEach(a => a.questions.forEach(q => {
    const s = stats[q.card_id] || (stats[q.card_id] = { front: q.front, vus: 0, rates: 0 });
    s.vus++;
    if (q.chosen !== q.correct) s.rates++;
  }));
  const pires = Object.values(stats).filter(s => s.rates > 0)
    .sort((a, b) => b.rates / b.vus - a.rates / a.vus || b.rates - a.rates).slice(0, 5);
  if (pires.length === 0) { zone.innerHTML = ''; return; }
  zone.innerHTML = '<p style="font-weight:600;font-size:0.88rem;margin-bottom:6px">Questions les plus ratées</p>' +
    '<ol class="quiz-list" style="margin-bottom:16px">' +
    pires.map((s, i) => `<li class="test-detail-q"><span data-rate="${i}"></span> <span class="quiz-deck-meta">— ratée ${s.rates} fois sur ${s.vus}</span></li>`).join('') +
    '</ol>';
  pires.forEach((s, i) => rendreContenu(zone.querySelector(`[data-rate="${i}"]`), s.front));
}

document.getElementById('test-resultats-tbody').addEventListener('click', async (e) => {
  const detail = e.target.closest('button[data-detail]');
  if (detail) {
    const i = Number(detail.dataset.detail);
    const ligne = document.getElementById(`detail-${i}`);
    if (!ligne.classList.contains('hidden')) { ligne.classList.add('hidden'); return; }
    const a = resultatsLignes[i].tentative;
    const cellule = ligne.querySelector('td');
    cellule.innerHTML = '';
    a.questions.forEach((q, n) => {
      const bloc = document.createElement('div');
      bloc.className = 'test-detail-q';
      const juste = q.chosen === q.correct;
      const choisie = q.chosen == null ? '<em>sans réponse</em>' : '<span data-r="choisie"></span>';
      bloc.innerHTML = `<strong>${juste ? '✅' : '❌'} ${n + 1}.</strong> <span data-r="q"></span><br>` +
        `Réponse : ${choisie}${juste ? '' : ' · attendue : <span data-r="bonne"></span>'}`;
      rendreContenu(bloc.querySelector('[data-r="q"]'), q.front);
      if (q.chosen != null) rendreContenu(bloc.querySelector('[data-r="choisie"]'), q.options[q.chosen]);
      if (!juste) rendreContenu(bloc.querySelector('[data-r="bonne"]'), q.options[q.correct]);
      cellule.appendChild(bloc);
    });
    ligne.classList.remove('hidden');
    return;
  }

  const reset = e.target.closest('button[data-reset]');
  if (reset) {
    if (!confirm(`Effacer la tentative de ${reset.dataset.nom} ? Il pourra repasser le test (avec de nouvelles questions) tant qu'il est ouvert.`)) return;
    const { error } = await db.from('test_attempts').delete().eq('id', reset.dataset.reset);
    if (error) { alert('Erreur : ' + error.message); return; }
    await afficherResultats(testAffiche, { defiler: false });
    await chargerListeTests();
  }
});

document.getElementById('btn-test-rafraichir').addEventListener('click', async () => {
  if (!testAffiche) return;
  await chargerListeTests();
  afficherResultats(testAffiche, { defiler: false });
});

document.getElementById('btn-test-excel').addEventListener('click', () => {
  const test = tousLesTests.find(t => t.id === testAffiche);
  if (!test) return;
  const lignes = resultatsLignes.map(l => {
    const a = l.tentative;
    const fini = a && a.submitted_at;
    return {
      Nom: l.eleve.last_name,
      Prénom: l.eleve.first_name,
      Classe: l.classe,
      Statut: l.statut,
      Note: fini ? a.score : '',
      Sur: fini ? a.total : '',
      'Pourcentage': fini ? Math.round(a.score / a.total * 100) : '',
      Résultat: fini ? (a.passed ? 'Réussi' : 'Non réussi') : '',
      'Envoyé le': fini ? new Date(a.submitted_at).toLocaleString('fr-BE') : '',
    };
  });
  const feuille = XLSX.utils.json_to_sheet(lignes);
  const classeur = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(classeur, feuille, 'Résultats');
  const nomFichier = `Test ${test.name}`.replace(/[\\/:*?"<>|]/g, '-');
  XLSX.writeFile(classeur, `${nomFichier}.xlsx`);
});
