'use strict';
/* CivicVoice - front end (vanilla JS, no libraries) */
const $ = (s, r = document) => r.querySelector(s);
const app = $('#app');
let cleanup = null;
function mount(...kids) { app.replaceChildren(...kids.flat(Infinity).filter(k => k != null && k !== false)); }

function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style') e.style.cssText = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value') e.value = v;
    else if (k === 'selected' || k === 'checked' || k === 'disabled') e[k] = !!v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    e.append(k.nodeType ? k : document.createTextNode(String(k)));
  }
  return e;
}
const fmt = n => (n == null ? '–' : Number(n).toLocaleString('en-KE'));
const RANKCOL = ['#006600', '#bb0000', '#0b0b0b', '#777', '#aaa', '#ccc'];
const rc = i => RANKCOL[Math.min(i, RANKCOL.length - 1)];
const initials = n => (n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0].toUpperCase()).join('');
const avatar = (n, i = 0) => h('div', { class: 'avatar c' + Math.min(i + 1, 4) }, initials(n));
const loading = t => mount(h('div', { class: 'spin' }, t || 'Loading…'));
const errBox = e => h('div', { class: 'err' }, e.message || String(e));
const demoTag = x => (x ? h('span', { class: 'tag demo' }, 'demo') : null);
const resLink = (p, s, id) => `#/results?p=${p}&s=${s}&id=${id}`;

async function api(path, o = {}) {
  const headers = {};
  if (o.body) headers['Content-Type'] = 'application/json';
  if (o.token) headers['X-Token'] = o.token;
  const res = await fetch(path, { method: o.method || 'GET', headers, body: o.body ? JSON.stringify(o.body) : undefined, credentials: 'same-origin' });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) { const e = new Error((data && data.error) || 'Something went wrong'); e.status = res.status; throw e; }
  return data;
}
let GEO = null;
const geo = async () => GEO || (GEO = await api('/api/geo'));

function bar(name, sub, p, votes, color, o = {}) {
  return h('div', { class: 'bar' + (o.me ? ' me' : '') + (o.first ? ' rank1' : '') },
    h('div', { class: 'lab' },
      h('span', null, h('b', null, name), ' ', sub ? h('small', null, sub) : null, ' ', o.tag),
      h('span', { class: 'num' }, p.toFixed(1) + '%', votes != null ? h('small', null, ' · ' + fmt(votes)) : null)),
    h('div', { class: 'track' }, h('div', { class: 'fill', style: `width:${Math.max(0, Math.min(100, p))}%;background:${color}` })));
}
const mini = p => h('span', { class: 'mini' }, h('i', { style: `width:${Math.min(100, p)}%` }));
const statCard = (v, l) => h('div', { class: 'card stat' }, h('b', null, v), h('span', null, l));

/* ---------------------------------------------------------------- router */
const routes = { '': pageHome, home: pageHome, vote: pageVote, results: pageResults, candidate: pageCandidate, admin: pageAdmin, guide: pageGuide, agent: pageAgent, myresults: pageMyResults, candidates: pageCandidates, about: pageAbout, privacy: pagePrivacy, terms: pageTerms, profile: pageProfile, report: pageReport };
async function route() {
  document.body.classList.toggle('staff', /#\/(admin|candidate|profile|agent|myresults)(\?|\/|$)/.test(location.hash));
  document.body.classList.toggle('cand', !!sessionStorage.getItem('ctoken') && /#\/(candidate|profile|myresults)(\?|\/|$)/.test(location.hash));
  document.body.classList.toggle('admin', /#\/admin/.test(location.hash));
  if (/#\/results/.test(location.hash) && !Object.keys(sessionStorage).some(k => /tok/i.test(k))) { location.hash = '#/'; return; }
  if (cleanup) { cleanup(); cleanup = null; }
  const raw = (location.hash || '#/').slice(1);
  const [path, qs] = raw.split('?');
  const name = path.replace(/^\/+/, '').split('/')[0];
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('on', a.dataset.r === (name || 'home')));
  $('#nav').classList.remove('open');
  window.scrollTo(0, 0);
  try {
    const sum = await api('/api/summary').catch(() => null);
    $('#demo-banner').hidden = !(sum && sum.has_demo);
    await (routes[name] || pageHome)(new URLSearchParams(qs || ''), sum);
  } catch (e) { mount(errBox(e)); }
}
window.addEventListener('hashchange', route);
$('#burger').addEventListener('click', () => $('#nav').classList.toggle('open'));
route();

/* ---------------------------------------------------------------- HOME */
async function pageHome(_, sum) {
  loading();
  const g = await geo();
  const [gov, sen, wr, mp] = await Promise.all(['governor', 'senator', 'woman_rep', 'mp'].map(p => api(`/api/results?p=${p}&s=county`)));
  const leaderCard = (d, label) => {
    const l = d.candidates[0];
    return h('a', { href: resLink(d.position, 'county', 0), class: 'card', style: 'text-decoration:none;color:inherit' },
      h('small', null, label + ' · county-wide'),
      l && d.total ? h('div', { class: 'leader', style: 'margin-top:8px' }, avatar(l.name, 0),
        h('div', null, h('h3', { style: 'margin:0' }, l.name), h('small', null, l.party || 'Independent'), ' ', demoTag(l.is_demo)),
        h('div', { style: 'margin-left:auto;text-align:right' }, h('div', { class: 'big', style: 'color:var(--green)' }, l.pct.toFixed(0) + '%'), h('small', null, 'leading')))
        : h('p', { class: 'muted' }, 'No responses yet. Be the first!'),
      h('small', null, fmt(d.total) + ' opinions'));
  };
  mount(
    h('section', { class: 'hero' }, h('div', null,
      h('h1', null, 'Who is ', h('span', null, 'leading'), ' in ', h('em', null, "Murang'a"), '?'),
      h('p', null, "Tell us who you would vote for in the Governor, Senator, Woman Rep, MP and MCA races. Your answers are anonymous and help candidates understand what Murang'a voters really care about."),
      h('div', { class: 'cta' }, h('a', { class: 'btn', href: '#/vote' }, 'Give your opinion →'), h('a', { class: 'btn ghost', href: '#/results' }, 'See the results'))), await slider()),
    h('div', { class: 'card' }, h('h2', null, 'News Updates'), newsBox()),
    h('div', { class: 'card' }, h('h2', null, 'Murang\'a Speaks'), h('p', { class: 'muted' }, 'Each figure stands for voters who have shared their opinion. Colours show age groups, with the largest group first.'), crowd(sum)),
    h('div', { class: 'tiles' },
      ...[['\u2705', 'Am I registered?', 'Check your IEBC details', '#/guide'], ['\ud83d\uddf3\ufe0f', 'Polling day guide', 'What to carry and do', '#/guide'], ['\ud83d\udcca', 'Results by station', 'County to polling station', '#/results'], ['\ud83d\udea8', 'Report an incident', 'Bribery, intimidation, rumours', '#/report']]
        .map(([i, t, d, hr]) => h('a', { class: 'tile', href: hr }, h('div', { class: 'ico' }, i), h('h3', null, t), h('small', null, d)))),
    h('div', { class: 'grid g4' },
      statCard(fmt(sum.respondents), 'opinions shared'),
      statCard(`${sum.wards_covered}/35`, 'wards with responses'),
      statCard(`${sum.stations_covered}/${sum.stations_total}`, 'polling stations covered'),
      statCard(fmt(sum.candidates), 'candidates on the poll')),
    h('div', { class: 'sec' }, h('h2', null, 'Who is vying')), raceGrid(await cands()),
    h('div', { class: 'sec' }, h('h2', null, 'How it works')),
    h('div', { class: 'grid g3' },
      h('div', { class: 'card' }, h('h3', null, '1 · Tell us about you'), h('p', null, 'Your age bracket and your polling station. No names, no phone numbers, no ID.')),
      h('div', { class: 'card' }, h('h3', null, '2 · Choose your candidates'), h('p', null, 'Governor, Senator, Woman Rep, your MP and your MCA. You may pick "Undecided".')),
      h('div', { class: 'card' }, h('h3', null, '3 · Watch the tally'), h('p', null, 'Results update live: county, constituency, ward and polling station.'))),
    h('div', { class: 'card dark', style: 'margin-top:20px' },
      h('h3', null, 'Are you a candidate?'),
      h('p', { style: 'color:#ccc' }, 'Log in with your private access code to see how you are doing, which polling stations you are winning, where you are behind and which issues matter to your supporters.'),
      h('a', { class: 'btn red', href: '#/candidate' }, 'Candidate login'))
  );
}

/* ---------------------------------------------------------------- VOTE */
const S = {};
function resetVote() { Object.assign(S, { step: 0, age: null, gender: null, kid: null, wid: null, sid: null, votes: {}, issue: [], likely: null, rating: null, source: [], ans: {}, ballot: null, err: '', done: null }); }

async function pageVote() {
  loading();
  const g = await geo();
  const me = await api('/api/me');
  resetVote();
  if (me.voted) {
    mount(h('div', { class: 'card' }, h('h2', null, 'Thank you, you have already taken part ✅'),
      h('p', null, 'Each device can give one opinion so the poll stays fair. Explore the results:'),
      h('a', { class: 'btn', href: '#/results' }, 'See the results')));
    return;
  }
  window.QS = await api('/api/questions').catch(() => []);
  if (!sessionStorage.getItem('consent')) return consent();
  render();

  function consent() {
    const box = h('input', { type: 'checkbox', id: 'cb' });
    const go = h('button', { class: 'btn', disabled: true, onclick: () => { sessionStorage.setItem('consent', '1'); render(); } }, 'Agree and continue');
    box.addEventListener('change', () => { go.disabled = !box.checked; });
    mount(h('div', { class: 'card consent' }, h('h2', null, 'Before you start'),
      h('p', null, 'CivicVoice is an independent opinion poll. It is not run by the IEBC.'),
      h('ul', null, h('li', null, 'We ask your age bracket, gender, ward and polling station, never your name, ID or phone number.'),
        h('li', null, 'Your choices are stored anonymously and shown only as totals.'),
        h('li', null, 'Taking part is voluntary. You can stop at any time.'),
        h('li', null, 'Results come from self-selected people. They are not an official result or a prediction.')),
      h('label', { class: 'check' }, box, ' I am 18 or older and I agree to take part under the Data Protection Act, 2019.'), h('p'), go));
  }

  function render() {
    const steps = ['About you', 'Your choices', 'Your concerns'];
    const head = h('div', null, h('h1', { style: 'font-size:2rem' }, 'Give your opinion'),
      h('p', { class: 'muted' }, 'Takes about 1 minute. Anonymous. One response per device.'),
      h('div', { class: 'steps' }, steps.map((_, i) => h('i', { class: i < S.step ? 'done' : i === S.step ? 'cur' : '' }))),
      h('h3', null, `Step ${S.step + 1} of 3 · ${steps[S.step]}`));
    const body = [step0, step1, step2][S.step]();
    mount(h('div', { style: 'max-width:760px;margin:0 auto' }, head, h('div', { class: 'card' }, body), S.err ? h('div', { class: 'err' }, S.err) : null));
  }

  function step0() {
    const k = g.constituencies.find(x => x.id === S.kid);
    const w = k && k.wards.find(x => x.id === S.wid);
    const ready = S.age && S.gender && S.sid;
    return [
      h('div', { class: 'field' }, h('label', null, 'Your age bracket'),
        h('div', { class: 'chips' }, g.age_brackets.map(a => h('button', { class: 'chip' + (S.age === a ? ' on' : ''), onclick: () => { S.age = a; render(); } }, a)))),
      h('div', { class: 'field' }, h('label', null, 'Gender'),
        h('div', { class: 'chips' }, g.genders.map(a => h('button', { class: 'chip' + (S.gender === a ? ' on' : ''), onclick: () => { S.gender = a; render(); } }, a)))),
      h('div', { class: 'field' }, h('label', { for: 'sk' }, 'Constituency where you are registered to vote'),
        h('select', { id: 'sk', onchange: e => { S.kid = +e.target.value || null; S.wid = S.sid = null; render(); } },
          h('option', { value: '' }, 'Select constituency…'), g.constituencies.map(x => h('option', { value: x.id, selected: x.id === S.kid }, x.name)))),
      k ? h('div', { class: 'field' }, h('label', { for: 'sw' }, 'Ward'),
        h('select', { id: 'sw', onchange: e => { S.wid = +e.target.value || null; S.sid = null; render(); } },
          h('option', { value: '' }, 'Select ward…'), k.wards.map(x => h('option', { value: x.id, selected: x.id === S.wid }, x.name)))) : null,
      w ? h('div', { class: 'field' }, h('label', { for: 'ss' }, 'Polling station'),
        h('select', { id: 'ss', onchange: e => { S.sid = +e.target.value || null; render(); } },
          h('option', { value: '' }, 'Select polling station…'), w.stations.map(x => h('option', { value: x.id, selected: x.id === S.sid }, x.name)))) : null,
      h('div', { class: 'nav2' }, h('span'), h('button', { class: 'btn', disabled: !ready, onclick: async () => {
        try { S.err = ''; S.ballot = await api('/api/ballot?station_id=' + S.sid); S.step = 1; } catch (e) { S.err = e.message; }
        render();
      } }, 'Next →'))
    ];
  }

  function step1() {
    const pos = S.ballot.positions;
    const a = S.ballot.area;
    const titles = { governor: 'Governor of Murang\'a', senator: 'Senator', woman_rep: 'Woman Representative', mp: `Member of Parliament — ${a.crumbs[1].label}`, mca: `MCA — ${a.crumbs[2].label} ward` };
    const blocks = pos.map(p => {
      if (!p.candidates.length) return h('div', { class: 'field' }, h('h3', null, titles[p.key]), h('p', { class: 'muted' }, 'No candidates have been registered for this race yet.'));
      const opt = (id, name, sub, tag) => h('div', { class: 'opt' + (S.votes[p.key] === id ? ' on' : ''), role: 'radio', tabindex: 0, onclick: () => { S.votes[p.key] = id; render(); },
        onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); S.votes[p.key] = id; render(); } } },
        h('span', { class: 'dot' }), h('span', null, h('b', null, name, ' ', tag), sub ? h('small', null, sub) : null));
      return h('div', { class: 'field' }, h('h3', null, titles[p.key]),
        p.candidates.map(c => opt(c.id, c.name, c.party || 'Independent', demoTag(c.is_demo))),
        opt('u', 'Undecided / prefer not to say', null));
    });
    const need = pos.filter(p => p.candidates.length);
    const ready = need.every(p => S.votes[p.key] !== undefined);
    return [...blocks, h('div', { class: 'nav2' },
      h('button', { class: 'btn ghost', onclick: () => { S.step = 0; S.err = ''; render(); } }, '← Back'),
      h('button', { class: 'btn', disabled: !ready, onclick: () => { S.step = 2; S.err = ''; render(); } }, 'Next →'))];
  }

  function step2() {
    return [
      h('div', { class: 'field' }, h('label', null, 'How would you rate county services? (1 = poor, 5 = excellent)'),
        h('div', { class: 'chips' }, [1, 2, 3, 4, 5].map(a => h('button', { class: 'chip' + (S.rating === a ? ' on' : ''), onclick: () => { S.rating = a; render(); } }, '★ ' + a)))),
      h('div', { class: 'field' }, h('label', null, 'Where do you get election news? (choose all that apply)'),
        h('div', { class: 'chips' }, ['Radio', 'TV', 'Social media', 'Friends and family', 'Other'].map(a => h('button', { class: 'chip' + (S.source.includes(a) ? ' on' : ''), onclick: () => { ((arr, a) => arr.includes(a) ? arr.splice(arr.indexOf(a), 1) : arr.push(a))(S.source, a); render(); } }, a)))),
      h('div', { class: 'field' }, h('label', null, 'Which issues matter most to you? (choose all that apply)'),
        h('div', { class: 'chips' }, g.issues.map(a => h('button', { class: 'chip' + (S.issue.includes(a) ? ' on' : ''), onclick: () => { ((arr, a) => arr.includes(a) ? arr.splice(arr.indexOf(a), 1) : arr.push(a))(S.issue, a); render(); } }, a)))),
      ...(window.QS || []).map(q => h('div', { class: 'field' }, h('label', null, q.text + (q.multi ? ' (choose all that apply)' : '')), h('div', { class: 'chips' }, q.options.map(a => { const cur = S.ans[q.id] || []; return h('button', { class: 'chip' + (cur.includes(a) ? ' on' : ''), onclick: () => { S.ans[q.id] = q.multi ? (cur.includes(a) ? cur.filter(x => x !== a) : [...cur, a]) : [a]; render(); } }, a); })))),
      h('div', { class: 'field' }, h('label', null, 'Will you vote on election day?'),
        h('div', { class: 'chips' }, g.likelihood.map(a => h('button', { class: 'chip' + (S.likely === a ? ' on' : ''), onclick: () => { S.likely = a; render(); } }, a)))),
      h('p', { class: 'muted' }, 'We do not collect your name, phone number or ID number.'),
      h('div', { class: 'nav2' },
        h('button', { class: 'btn ghost', onclick: () => { S.step = 1; render(); } }, '← Back'),
        h('button', { class: 'btn red', disabled: !(S.issue.length && S.likely && S.rating && S.source.length), onclick: submit }, 'Submit my opinion ✔'))
    ];
  }

  async function submit() {
    try {
      const votes = {};
      Object.entries(S.votes).forEach(([k, v]) => { votes[k] = v; });
      await api('/api/vote', { method: 'POST', body: { age_bracket: S.age, gender: S.gender, station_id: S.sid, votes, top_issue: S.issue[0], issues_all: S.issue.join(', '), answers: S.ans, likelihood: S.likely, county_rating: S.rating, news_source: S.source.join(', ') } });
      mount(h('div', { class: 'card', style: 'max-width:620px;margin:40px auto;text-align:center;padding:40px' },
        h('div', { style: 'font-size:3.2rem' }, '✅'), h('h2', null, 'Thank you!'), h('p', null, 'Your opinion has been received. Asante for taking part.'),
        h('a', { class: 'btn', href: '#/' }, 'Back to home')));
    } catch (e) { S.err = e.message; render(); }
  }
}

/* ---------------------------------------------------------------- RESULTS */
async function pageResults(params) {
  const p = params.get('p') || 'governor', s = params.get('s') || 'county', id = params.get('id') || '0';
  const g = await geo();
  loading('Loading results…');
  const draw = d => {
    const tabs = h('div', { class: 'tabs' }, g.positions.map(x => h('a', { class: 'tab' + (x.key === p ? ' on' : ''), href: resLink(x.key, s, id), style: 'text-decoration:none' }, x.label)));
    const crumbs = h('div', { class: 'crumbs' }, d.area.crumbs.map((c, i) => [i ? h('span', null, '›') : null,
      h('a', { href: resLink(p, c.scope, c.id), class: i === d.area.crumbs.length - 1 ? 'cur' : '' }, c.label)]));
    let main;
    if (d.applicable) {
      const lead = d.candidates[0];
      main = h('div', { class: 'grid g2', style: 'align-items:start' },
        h('div', { class: 'card' }, h('h3', null, `${d.position_label} · ${d.area.name}`),
          d.candidates.length ? h('div', { class: 'bars' }, d.candidates.map((c, i) => bar(c.name, c.party || 'Independent', c.pct, c.votes, rc(i), { first: i === 0, tag: demoTag(c.is_demo) })),
            d.undecided ? bar('Undecided', null, d.undecided_pct, d.undecided, '#cfcabb') : null)
            : h('p', { class: 'muted' }, 'No candidates have been registered for this race here yet.'),
          h('small', null, `Percentages are of all ${fmt(d.total)} answers to this question, including undecided.`)),
        h('div', { class: 'card dark' },
          h('small', { style: 'color:#aaa' }, 'Current leader'),
          lead && d.total ? h('div', { class: 'leader', style: 'margin:10px 0' }, avatar(lead.name, 0), h('div', null, h('h3', { style: 'margin:0' }, lead.name), h('small', { style: 'color:#bbb' }, lead.party || 'Independent'))) : h('p', null, 'No answers yet'),
          lead && d.candidates[1] && d.total ? h('p', null, `Leads ${d.candidates[1].name} by `, h('b', { style: 'color:#7ddc7d' }, (lead.pct - d.candidates[1].pct).toFixed(1) + ' points')) : null,
          h('div', { class: 'grid', style: 'grid-template-columns:1fr 1fr;margin-top:10px' },
            h('div', null, h('div', { class: 'big' }, fmt(d.total)), h('small', { style: 'color:#aaa' }, 'answers here')),
            h('div', null, h('div', { class: 'big' }, fmt(d.respondents)), h('small', { style: 'color:#aaa' }, 'people in this area'))),
          h('small', { style: 'color:#888;display:block;margin-top:10px' }, 'Updated ' + d.generated_at)));
    } else {
      const need = p === 'mp' ? 'constituency' : 'ward';
      main = h('div', { class: 'note' }, `The ${d.position_label} race is decided per ${need}. Choose a ${need} below to see its tally.`);
    }
    const kidsTable = d.children.length ? h('div', null,
      h('div', { class: 'sec' }, h('h2', null, `${d.position_label} by ${d.child_scope}`), h('small', null, 'Click a row to drill down ›')),
      h('div', { class: 'tw' }, h('table', null,
        h('thead', null, h('tr', null, h('th', null, d.child_scope[0].toUpperCase() + d.child_scope.slice(1)), h('th', { class: 'n' }, 'Answers'), h('th', null, 'Leading'), h('th', null, 'Share'), h('th', { class: 'n' }, 'Lead by'))),
        h('tbody', null, d.children.map(k => h('tr', { class: 'click', tabindex: 0, onclick: () => { location.hash = resLink(p, d.child_scope, k.id); } },
          h('td', null, h('b', null, k.name)), h('td', { class: 'n' }, fmt(k.total)),
          h('td', null, k.leader ? [h('b', null, k.leader.name), ' ', h('small', null, k.leader.party)] : h('span', { class: 'muted' }, k.total ? '—' : 'no data')),
          h('td', null, k.leader ? [mini(k.leader.pct), ' ', k.leader.pct.toFixed(1) + '%'] : ''),
          h('td', { class: 'n' }, k.leader ? '+' + k.margin.toFixed(1) : '')))))) ) : null;
    const demoRows = (arr, title) => arr.some(a => a.total) ? h('div', { class: 'card' }, h('h3', null, title),
      h('table', null, h('tbody', null, arr.map(a => h('tr', null, h('td', null, h('b', null, a.key)), h('td', { class: 'n' }, fmt(a.total)),
        h('td', null, a.leader ? [a.leader.name, ' ', h('small', null, a.leader.pct.toFixed(0) + '%')] : h('span', { class: 'muted' }, '—'))))))) : null;
    mount(h('h1', { style: 'font-size:2rem' }, 'Poll results'), tabs, crumbs, main, kidsTable,
      d.applicable && d.total ? h('div', { class: 'sec' }, h('h2', null, 'Who supports whom?')) : null,
      d.applicable && d.total ? h('div', { class: 'grid g2' }, demoRows(d.age, 'By age bracket (answers · leader)'), demoRows(d.gender, 'By gender (answers · leader)')) : null);
  };
  const load = async () => draw(await api(`/api/results?p=${p}&s=${s}&id=${id}`));
  await load();
  const t = setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 30000);
  cleanup = () => clearInterval(t);
}

/* ---------------------------------------------------------------- CANDIDATE PORTAL */
async function pageCandidate() {
  const tok = sessionStorage.getItem('ctoken');
  if (!tok) return candLogin();
  loading('Loading your dashboard…');
  let d;
  try { d = await api('/api/candidate/me', { token: tok }); } catch (e) { if (e.status === 401) { sessionStorage.removeItem('ctoken'); return candLogin(); } throw e; }
  candDash(d);
}

function candLogin(msg) {
  setTimeout(() => { const m = document.querySelector('#app .card'); if (m) m.append(h('p', null, h('a', { class: 'btn ghost', href: '#/' }, '← Back to home'))); }, 0);
  const inp = h('input', { type: 'password', placeholder: 'Access code', autocomplete: 'off' });
  const out = h('div');
  const go = async () => {
    try {
      const r = await api('/api/candidate/login', { method: 'POST', body: { pin: inp.value } });
      sessionStorage.setItem('ctoken', r.token); pageCandidate();
    } catch (e) { out.replaceChildren(errBox(e)); }
  };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  mount(h('div', { class: 'card', style: 'max-width:440px;margin:20px auto;text-align:center' },
    h('h2', null, 'Candidate login'), h('p', { class: 'muted' }, 'Enter the private access code given to you by the poll administrator.'),
    inp, out, h('button', { class: 'btn', style: 'margin-top:14px;width:100%', onclick: go }, 'See how I am doing')));
}

async function candDash(d) {
  const c = d.candidate, me = d.me;
  const ordinal = n => n + (['th', 'st', 'nd', 'rd'][(n % 100 > 10 && n % 100 < 14) ? 0 : (n % 10 < 4 ? n % 10 : 0)]);
  const leading = me.rank === 1 && d.total > 0;
  const headline = !d.total ? 'No responses yet in your area' :
    leading ? (d.top_rival ? `You are leading by ${d.gap.toFixed(1)} points` : 'You are leading') :
      `You are ${Math.abs(d.gap).toFixed(1)} points behind ${d.race[0].name}`;
  const st = d.stations;
  const withData = st.filter(x => x.total > 0);
  const insights = [];
  const strongest = withData.filter(x => x.total >= 3).sort((a, b) => b.pct - a.pct)[0];
  if (strongest) insights.push(['', `Your strongest polling station is ${strongest.name} (${strongest.ward}) — ${strongest.pct}% of ${strongest.total} answers.`]);
  const weakest = withData.filter(x => x.total >= 3 && x.status === 'trailing').sort((a, b) => a.gap - b.gap)[0];
  if (weakest) insights.push(['bad', `Your biggest gap is at ${weakest.name} (${weakest.ward}): ${Math.abs(weakest.gap)} points behind ${weakest.rival}.`]);
  const close = withData.filter(x => x.total >= 3 && x.status === 'trailing' && x.gap > -8).sort((a, b) => b.gap - a.gap).slice(0, 3);
  if (close.length) insights.push(['bad', `Winnable stations (within 8 points): ${close.map(x => x.name).join(', ')}.`]);
  const nodata = st.length - withData.length;
  if (nodata) insights.push(['', `${nodata} of ${st.length} polling stations in your area have no responses yet — share the poll link there so your numbers are reliable.`]);
  const ages = d.age.filter(a => a.total >= 5).sort((a, b) => b.pct - a.pct);
  if (ages.length > 1) insights.push(['', `Strongest with ages ${ages[0].key} (${ages[0].pct}%); weakest with ${ages[ages.length - 1].key} (${ages[ages.length - 1].pct}%).`]);
  if (d.my_issues[0]) insights.push(['', `Your supporters care most about: ${d.my_issues[0].key}${d.my_issues[1] ? ' and ' + d.my_issues[1].key : ''}.`]);

  const pill = s => h('span', { class: 'pill ' + (s === 'leading' ? 'pill-lead' : s === 'trailing' ? 'pill-trail' : 'pill-none') }, s === 'leading' ? 'LEADING' : s === 'trailing' ? 'BEHIND' : s === 'tied' ? 'TIED' : 'NO DATA');
  const gapTxt = x => x.status === 'nodata' ? '' : (x.gap > 0 ? '+' : '') + x.gap.toFixed(1);

  let filter = 'all', q = '', sortKey = 'pct', sortDir = -1;
  const tableWrap = h('div');
  function drawStations() {
    let rows = st.filter(x => (filter === 'all' || x.status === filter) && (!q || (x.name + ' ' + x.ward).toLowerCase().includes(q)));
    rows = rows.slice().sort((a, b) => {
      const va = a[sortKey], vb = b[sortKey];
      if (typeof va === 'string') return sortDir * String(va).localeCompare(String(vb));
      return sortDir * ((va ?? -1) - (vb ?? -1));
    });
    const th = (label, key, cls) => h('th', { class: 's ' + (cls || ''), onclick: () => { if (sortKey === key) sortDir *= -1; else { sortKey = key; sortDir = key === 'name' ? 1 : -1; } drawStations(); } }, label + (sortKey === key ? (sortDir > 0 ? ' ▲' : ' ▼') : ''));
    tableWrap.replaceChildren(h('div', { class: 'tw', style: 'max-height:560px;overflow:auto' }, h('table', null,
      h('thead', null, h('tr', null, th('Polling station', 'name'), th('Ward', 'ward'), th('Answers', 'total', 'n'), th('Your share', 'pct'), th('Rank', 'rank', 'n'), h('th', null, 'Closest rival'), th('Gap', 'gap', 'n'), h('th', null, 'Status'))),
      h('tbody', null, rows.map(x => h('tr', null, h('td', null, h('b', null, x.name)), h('td', null, x.ward), h('td', { class: 'n' }, x.total),
        h('td', null, x.total ? [mini(x.pct), ' ', x.pct.toFixed(1) + '%'] : '–'), h('td', { class: 'n' }, x.rank || '–'),
        h('td', null, x.rival && x.total ? [x.rival, ' ', h('small', null, x.rival_pct + '%')] : '–'), h('td', { class: 'n' }, gapTxt(x)), h('td', null, pill(x.status)))),
        rows.length ? null : h('tr', null, h('td', { colspan: 8, class: 'muted' }, 'No stations match.'))))));
  }
  drawStations();

  const areaTable = (rows, title) => rows.length ? h('div', null, h('div', { class: 'sec' }, h('h2', null, title)),
    h('div', { class: 'tw' }, h('table', null,
      h('thead', null, h('tr', null, h('th', null, 'Name'), h('th', { class: 'n' }, 'Answers'), h('th', null, 'Your share'), h('th', { class: 'n' }, 'Rank'), h('th', null, 'Closest rival'), h('th', { class: 'n' }, 'Gap'), h('th', null, 'Status'))),
      h('tbody', null, rows.map(x => h('tr', null, h('td', null, h('b', null, x.name), x.cons ? [' ', h('small', null, x.cons)] : null), h('td', { class: 'n' }, x.total),
        h('td', null, x.total ? [mini(x.pct), ' ', x.pct.toFixed(1) + '%'] : '–'), h('td', { class: 'n' }, x.rank || '–'),
        h('td', null, x.rival && x.total ? [x.rival, ' ', h('small', null, x.rival_pct + '%')] : '–'), h('td', { class: 'n' }, gapTxt(x)), h('td', null, pill(x.status)))))))) : null;

  const trend = () => {
    const t = d.trend;
    if (t.length < 2) return h('p', { class: 'muted' }, 'The trend line appears once responses arrive on at least two different days.');
    const W = 640, H = 190, pad = 34, max = Math.max(60, Math.ceil((Math.max(...t.map(x => x.pct)) + 8) / 10) * 10);
    const X = i => pad + (W - pad * 1.5) * i / (t.length - 1), Y = v => H - 28 - (H - 48) * v / max;
    const pts = t.map((x, i) => `${X(i).toFixed(1)},${Y(x.pct).toFixed(1)}`).join(' ');
    const ns = 'http://www.w3.org/2000/svg';
    const el = (n, a, txt) => { const e = document.createElementNS(ns, n); for (const k in a) e.setAttribute(k, a[k]); if (txt != null) e.textContent = txt; return e; };
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': 'Your cumulative share over time' });
    for (let v = 0; v <= max; v += max / 4) { svg.append(el('line', { x1: pad, x2: W - 10, y1: Y(v), y2: Y(v), stroke: '#e3e1d8' }), el('text', { x: pad - 6, y: Y(v) + 4, 'text-anchor': 'end', 'font-size': 11, fill: '#777' }, Math.round(v) + '%')); }
    svg.append(el('polyline', { points: pts, fill: 'none', stroke: '#006600', 'stroke-width': 3, 'stroke-linejoin': 'round' }));
    t.forEach((x, i) => svg.append(el('circle', { cx: X(i), cy: Y(x.pct), r: 4, fill: '#bb0000' })));
    svg.append(el('text', { x: pad, y: H - 8, 'font-size': 11, fill: '#777' }, t[0].date), el('text', { x: W - 10, y: H - 8, 'text-anchor': 'end', 'font-size': 11, fill: '#777' }, t[t.length - 1].date));
    return svg;
  };

  const demoBars = (arr, title) => h('div', { class: 'card' }, h('h3', null, title), h('div', { class: 'bars' }, arr.map(a => bar(a.key, a.total + ' answers', a.pct, null, a.total ? 'var(--green)' : '#ccc'))));
  const issueBars = (arr, title) => { const mx = Math.max(1, ...arr.map(a => a.n)); return h('div', { class: 'card' }, h('h3', null, title), arr.length ? h('div', { class: 'bars' }, arr.slice(0, 6).map(a => bar(a.key, null, 100 * a.n / mx, a.n, 'var(--red)'))) : h('p', { class: 'muted' }, 'No data yet')); };

  const chip = (k, l) => h('button', { class: 'chip' + (filter === k ? ' on' : ''), onclick: e => { filter = k; document.querySelectorAll('.fchip').forEach(x => x.classList.remove('on')); e.target.classList.add('on'); drawStations(); }, 'data-k': k }, l);
  const fchips = ['all|All', 'leading|Leading', 'trailing|Behind', 'nodata|No data'].map(x => { const [k, l] = x.split('|'); const b = chip(k, l); b.classList.add('fchip'); return b; });

  const mine = (await cands()).find(x => x.id === c.id) || c;
  mount(
    candNav('#/candidate'),
    h('div', { class: 'card dark', style: 'padding:26px' },
      h('div', { class: 'leader' }, mine.photo ? face(mine, 'hdr') : null, h('div', null, h('h1', { style: 'font-size:1.8rem;margin:0' }, c.name, ' ', demoTag(c.is_demo)), h('div', { class: 'psub' }, mine.party_logo ? h('img', { src: mine.party_logo, alt: '' }) : null, h('span', null, `${c.party || 'Independent'} · ${c.position_label} · ${d.area.name}`))),
        h('div', { style: 'margin-left:auto;display:flex;gap:8px;flex-wrap:wrap' }, h('a', { class: 'btn sm', href: '#/myresults' }, 'Election results'), h('a', { class: 'btn sm', href: '#/profile' }, 'Edit my profile'), h('button', { class: 'btn sm ghost', onclick: () => print() }, 'Print'),
          h('button', { class: 'btn sm red', onclick: () => { sessionStorage.removeItem('ctoken'); candLogin(); } }, 'Log out'))),
      h('h2', { style: 'margin:18px 0 0;color:' + (leading ? '#7ddc7d' : '#ff8d8d') }, headline)),
    h('div', { class: 'grid g4', style: 'margin-top:14px' },
      statCard(me.pct.toFixed(1) + '%', 'your share'), statCard(d.total ? `${ordinal(me.rank)} of ${d.race.length}` : '–', 'your position'),
      statCard(fmt(d.total), 'answers in your area'), statCard(`${d.stations_leading}/${d.stations_total}`, 'polling stations you lead')),
    insights.length ? h('div', { class: 'sec' }, h('h2', null, 'What the numbers say')) : null,
    insights.map(i => h('div', { class: 'insight ' + i[0] }, i[1])),
    h('div', { class: 'grid g2', style: 'margin-top:18px;align-items:start' },
      h('div', { class: 'card' }, h('h3', null, 'The race'), h('div', { class: 'bars' }, d.race.map((r, i) => bar(r.name, r.party || 'Independent', r.pct, r.votes, rc(i), { me: r.id === c.id, first: i === 0 })),
        d.undecided ? bar('Undecided', null, d.undecided_pct, d.undecided, '#cfcabb') : null)),
      h('div', { class: 'card' }, h('h3', null, 'Your share over time'), trend())),
    areaTable(d.constituencies, 'Your standing by constituency'),
    areaTable(d.wards, 'Your standing by ward'),
    h('div', { class: 'sec' }, h('h2', null, 'Your standing by polling station'),
      h('div', { class: 'toolbar', style: 'margin:0' }, fchips, h('input', { type: 'text', placeholder: 'Search station or ward…', oninput: e => { q = e.target.value.toLowerCase(); drawStations(); } }))),
    tableWrap,
    h('div', { class: 'sec' }, h('h2', null, 'Who supports you')),
    h('div', { class: 'grid g2' }, demoBars(d.age, 'Your share by age bracket'), demoBars(d.gender, 'Your share by gender')),
    h('div', { class: 'sec' }, h('h2', null, 'What voters care about')),
    h('div', { class: 'grid g2' }, issueBars(d.area_issues, `Top issues in ${d.area.name}`), issueBars(d.my_issues, 'Top issues among YOUR supporters')),
    h('small', { style: 'display:block;margin-top:16px' }, 'Opinion poll of self-selected participants — not an official result. Generated ' + d.generated_at));
}

/* ---------------------------------------------------------------- ADMIN */
async function pageAdmin() {
  const tok = sessionStorage.getItem('atoken');
  if (!tok) return adminLogin();
  try { await api('/api/admin/overview', { token: tok }); } catch (e) { if (e.status === 401) { sessionStorage.removeItem('atoken'); return adminLogin(); } throw e; }
  adminHome('overview');
}
function adminLogin() {
  const inp = h('input', { type: 'password', placeholder: 'Admin password', autocomplete: 'current-password' });
  const out = h('div');
  const go = async () => {
    try {
      const r = await api('/api/admin/login', { method: 'POST', body: { password: inp.value } });
      sessionStorage.setItem('atoken', r.token); sessionStorage.setItem('defpw', r.default_password ? '1' : ''); pageAdmin();
    } catch (e) { out.replaceChildren(errBox(e)); }
  };
  inp.addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
  mount(h('div', { class: 'card', style: 'max-width:420px;margin:20px auto' }, h('h2', null, 'Admin'), inp, out, h('button', { class: 'btn', style: 'margin-top:12px;width:100%', onclick: go }, 'Sign in')));
}

async function adminHome(tab) {
  const tok = sessionStorage.getItem('atoken'), keep = (document.querySelector('.tabs') || {}).scrollTop || 0;
  window.ADMTAB = tab || 'overview';
  const A = (path, o = {}) => api(path, { ...o, token: tok });
  const g = (GEO = null, await geo());
  const me = await A('/api/admin/account');
  const tabs = h('div', { class: 'tabs' }, h('div', { class: 'who' }, '👤 ' + me.name), [['overview', 'Overview'], ['candidates', 'Candidates'], ['slider', 'Home page slides'], ['profiles', 'Candidate profiles'], ['addstation', 'Add station'], ['opinions', 'Opinions'], ['questions', 'Questions'], ['guides', 'Voter guide'], ['about', 'About & contacts'], ['reports', 'Incident reports'], ['stations', 'Polling stations'], ['import', 'Bulk import'], ['agents', 'Polling agents'], ['election', 'Election results'], ['geo', 'Stations & wards'], ['account', 'My account']].map(([k, l]) => h('button', { class: 'tab' + (tab === k ? ' on' : ''), onclick: () => { adminHome(k); window.scrollTo(0, 0); } }, (tab === k ? '● ' : '') + l)),
    h('button', { class: 'tab', onclick: () => { sessionStorage.removeItem('atoken'); adminLogin(); } }, 'Sign out'));
  const msg = h('div');
  const say = (t, bad) => msg.replaceChildren(h('div', { class: bad ? 'err' : 'ok' }, t));
  let body;

  if (tab === 'overview') {
    const o = await A('/api/admin/overview');
    const cnt = h('input', { type: 'number', value: 1500, min: 50, max: 6000, style: 'max-width:120px' });
    body = h('div', null,
      sessionStorage.getItem('defpw') ? h('div', { class: 'err' }, 'You are using the default admin password. Set the ADMIN_PASSWORD environment variable before going live.') : null,
      h('div', { class: 'grid g4' }, statCard(fmt(o.respondents_real), 'real responses'), statCard(fmt(o.today), 'responses today'), statCard(fmt(o.candidates_real), 'real candidates'), statCard(`${o.wards} / ${o.stations}`, 'wards / polling stations')),
      h('div', { class: 'grid g2', style: 'margin-top:16px' },
        h('div', { class: 'card' }, h('h3', null, 'Demo data'), h('p', null, `Currently: ${fmt(o.respondents_demo)} demo responses, ${o.candidates_demo} demo candidates. Use demo data to preview every screen, then remove it before launch.`),
          h('div', { class: 'toolbar' }, cnt, h('button', { class: 'btn sm', onclick: async () => { try { const r = await A('/api/admin/demo', { method: 'POST', body: { count: +cnt.value } }); say(`Created ${r.created} demo responses.`); adminHome('overview'); } catch (e) { say(e.message, 1); } } }, 'Load demo data'),
            h('button', { class: 'btn sm red', onclick: async () => { if (!confirm('Remove ALL demo candidates and demo responses?')) return; try { const r = await A('/api/admin/demo', { method: 'DELETE' }); say(`Removed ${r.respondents_removed} responses and ${r.candidates_removed} candidates.`); adminHome('overview'); } catch (e) { say(e.message, 1); } } }, 'Remove demo data'))),
        h('div', { class: 'card' }, h('h3', null, 'Export'), h('p', null, 'Download every response (age, gender, station, issue, choices) as a CSV for Excel.'),
          h('button', { class: 'btn sm', onclick: async () => { try { const t = await A('/api/admin/export'); const a = h('a', { href: URL.createObjectURL(new Blob([t], { type: 'text/csv' })), download: 'murangapoll_responses.csv' }); document.body.append(a); a.click(); a.remove(); } catch (e) { say(e.message, 1); } } }, 'Download CSV')),
        h('div', { class: 'card' }, h('h3', null, 'Fair-play limits'), h('p', null, `One response per device (cookie) and at most ${o.ip_limit} per network per day.`))));
  } else if (tab === 'candidates') {
    const list = (await A('/api/admin/candidates')).candidates;
    const f = { name: h('input', { type: 'text', placeholder: 'Candidate full name', maxlength: 80 }), party: h('input', { type: 'text', placeholder: 'Party (or Independent)', maxlength: 60 }),
      pos: h('select', null, g.positions.map(x => h('option', { value: x.key }, x.label))), k: h('select', null, h('option', { value: '' }, 'Constituency…'), g.constituencies.map(x => h('option', { value: x.id }, x.name))),
      w: h('select', null), pin: h('input', { type: 'text', placeholder: 'Access code or password (blank = random)', maxlength: 30 }) };
    const fk = h('div', { class: 'field' }, h('label', null, 'Constituency'), f.k), fw = h('div', { class: 'field' }, h('label', null, 'Ward'), f.w);
    const sync = () => { const p = f.pos.value; fk.style.display = (p === 'mp' || p === 'mca') ? '' : 'none'; fw.style.display = p === 'mca' ? '' : 'none';
      const k = g.constituencies.find(x => x.id === +f.k.value); f.w.replaceChildren(h('option', { value: '' }, 'Ward…'), ...(k ? k.wards.map(x => h('option', { value: x.id }, x.name)) : [])); };
    f.pos.addEventListener('change', sync); f.k.addEventListener('change', sync); sync();
    body = h('div', null,
      h('div', { class: 'card' }, h('h3', null, 'Add a candidate'), h('div', { class: 'grid g2' }, h('div', { class: 'field' }, h('label', null, 'Name'), f.name), h('div', { class: 'field' }, h('label', null, 'Party'), f.party),
        h('div', { class: 'field' }, h('label', null, 'Position'), f.pos), fk, fw, h('div', { class: 'field' }, h('label', null, 'Access code'), f.pin)),
        h('button', { class: 'btn', onclick: async () => { try { const r = await A('/api/admin/candidates', { method: 'POST', body: { pin: f.pin.value, name: f.name.value, party: f.party.value, position: f.pos.value, constituency_id: f.k.value, ward_id: f.w.value } }); await adminHome('candidates'); $('#app').prepend(h('div', { class: 'ok' }, `Added. Give this private access code to the candidate: ${r.pin}`)); } catch (e) { say(e.message, 1); } } }, 'Add candidate')),
      h('div', { class: 'sec' }, h('h2', null, `Current candidates (${list.length})`), h('small', { class: 'muted' }, 'Manage access codes and profiles under "Candidate profiles".')),
      ...g.positions.map(p => { const l = list.filter(c => c.position === p.key); return h('div', { class: 'card' }, h('h3', null, `${p.label} (${l.length})`),
        l.length ? h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['#', 'Name', 'Party', 'Area', 'Answers'].map(x => h('th', null, x)))),
          h('tbody', null, [...l].sort((a, b) => a.name.localeCompare(b.name)).map((c, n) => h('tr', null, h('td', null, String(n + 1)), h('td', null, h('b', null, c.name)), h('td', null, c.party || 'Independent'), h('td', null, c.area), h('td', null, String(fmt(c.votes)))))))) : h('small', { class: 'muted' }, 'No candidates in this position yet.')); }));
  } else if (tab === 'slider') {
    CANDS = null; const all = await cands(), on = new Set(all.filter(c => c.featured).map(c => c.id)), msg = h('div');
    const boxes = all.map(c => { const b = h('input', { type: 'checkbox', checked: on.has(c.id) }); b.dataset.id = c.id; return h('label', { class: 'check' }, b, ` ${c.name} (${c.label}, ${c.area})`); });
    body = h('div', { class: 'card' }, h('h2', null, 'Who appears on the home page slider'), h('p', { class: 'muted' }, 'Choose at least 3, up to everyone.'), boxes,
      h('p'), h('button', { class: 'btn', onclick: async () => { try { await A('/api/admin/slider', { method: 'POST', body: { ids: [...document.querySelectorAll('.check input:checked')].map(x => +x.dataset.id) } }); CANDS = null; msg.replaceChildren(h('div', { class: 'ok' }, 'Done ✓ Profile saved.'), /#\/profile/.test(location.hash) ? h('a', { class: 'btn', href: '#/candidate' }, 'Back to dashboard') : ''); } catch (e) { msg.replaceChildren(errBox(e)); } } }, 'Save slider'), msg);
  } else if (tab === 'guides') {
    const gs = await api('/api/guides'), t = h('input', { placeholder: 'Title' }), bd = h('textarea', { rows: 5, placeholder: 'Guide text' });
    body = h('div', null, h('div', { class: 'card frm' }, h('h2', null, 'Add a voter guide'), t, bd, h('p'), h('button', { class: 'btn', onclick: async () => { await A('/api/admin/guide', { method: 'POST', body: { title: t.value, body: bd.value } }); route(); } }, 'Publish guide')),
      gs.map(g => h('details', { class: 'card' }, h('summary', null, h('b', null, g.title)), (() => { const t2 = h('input', { value: g.title }), b2 = h('textarea', { rows: 5 }, g.body); return h('div', { class: 'frm' }, t2, b2, h('p'), h('button', { class: 'btn', onclick: async () => { await A('/api/admin/guide/update', { method: 'POST', body: { id: g.id, title: t2.value, body: b2.value } }); route(); } }, 'Save changes')); })(), h('button', { class: 'btn red sm', onclick: async () => { await A('/api/admin/guide/delete', { method: 'POST', body: { id: g.id } }); route(); } }, 'Delete'))));
  } else if (tab === 'addstation') {
    const ws = await A('/api/admin/wards'), sel = h('select', null, ws.map(w => h('option', { value: w.id }, `${w.kn} › ${w.name}`))), nm = h('input', { placeholder: 'Polling station name' }), msg = h('div');
    body = h('div', { class: 'card frm' }, h('h2', null, 'Add a polling station'), h('label', null, 'Constituency › Ward'), sel, h('label', null, 'Station name'), nm, h('p'),
      h('button', { class: 'btn', onclick: async () => { try { await A('/api/admin/station', { method: 'POST', body: { ward_id: +sel.value, name: nm.value } }); nm.value = ''; msg.replaceChildren(h('div', { class: 'ok' }, 'Station added')); } catch (e) { msg.replaceChildren(errBox(e)); } } }, 'Add station'), msg);
  } else if (tab === 'opinions') {
    const rows = await A('/api/admin/opinions');
    body = h('div', null, h('div', { class: 'sec' }, h('h2', null, `Opinions (latest ${rows.length})`), h('button', { class: 'btn red sm', onclick: async () => { if (prompt('This erases ALL opinions permanently. Type DELETE to confirm.') === 'DELETE') { await A('/api/admin/opinions/clear', { method: 'POST', body: { confirm: 'DELETE' } }); adminHome('opinions'); } } }, 'Delete all')),
      h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['#', 'When', 'Age', 'Gender', 'Ward', 'Rating', 'News from', 'Issues', ''].map(x => h('th', null, x)))),
        h('tbody', null, rows.map(r => h('tr', null, [r.id, r.created_at, r.age, r.gender, r.ward, r.rating, r.news, r.issue].map(x => h('td', null, x == null ? '' : String(x))), h('td', null, h('button', { class: 'btn red sm', onclick: async () => { await A('/api/admin/opinion/delete', { method: 'POST', body: { id: r.id } }); adminHome('opinions'); } }, 'Delete'))))))));
  } else if (tab === 'questions') {
    const qs = await api('/api/questions'), st = await A('/api/admin/question-stats'), msg = h('div');
    const form = (q) => { const t = h('input', { value: q ? q.text : '', placeholder: 'Question' }), o = h('input', { value: q ? q.options.join(', ') : '', placeholder: 'Options, separated by commas' }), mu = h('input', { type: 'checkbox', checked: !!(q && q.multi) });
      return h('div', { class: 'frm' }, t, o, h('label', { class: 'check' }, mu, ' Allow several answers'), h('p'),
        h('button', { class: 'btn', onclick: async () => { try { await A(q ? '/api/admin/question/update' : '/api/admin/question', { method: 'POST', body: { id: q && q.id, text: t.value, options: o.value, multi: mu.checked } }); adminHome('questions'); } catch (e) { msg.replaceChildren(errBox(e)); } } }, q ? 'Save changes' : 'Add question')); };
    body = h('div', null, h('div', { class: 'card' }, h('h2', null, 'Add a question'), form(null), msg),
      h('div', { class: 'card' }, h('h2', null, 'Built-in questions'), h('p', { class: 'muted' }, 'Age bracket, gender, ward and station, ballot choices, county services rating, news sources, issues that matter, will you vote.')),
      h('h2', null, 'Your questions'), qs.length ? qs.map(q => h('details', { class: 'card' }, h('summary', null, h('b', null, q.text), q.multi ? ' (several answers)' : ''),
        h('div', null, q.options.map(a => h('div', null, `${a}: `, h('b', null, String((st.find(x => x.q === q.id && x.a === a) || { n: 0 }).n))))), form(q),
        h('button', { class: 'btn red sm', onclick: async () => { await A('/api/admin/question/delete', { method: 'POST', body: { id: q.id } }); adminHome('questions'); } }, 'Delete question'))) : h('p', { class: 'muted' }, 'No extra questions yet.'));
  } else if (tab === 'about') {
    const L = await api('/api/settings'), f = {}; const fld = (k, l, ta) => [h('label', null, l), f[k] = h(ta ? 'textarea' : 'input', { rows: 5, value: L[k] || '' }, ta ? (L[k] || '') : null)], msg = h('div');
    body = h('div', { class: 'card frm' }, h('h2', null, 'About us and contacts'), ...fld('org', 'Organisation name'), ...fld('email', 'Email'), ...fld('phone', 'Phone'), ...fld('place', 'Location'), ...fld('about', 'About us text', true), h('p'),
      h('button', { class: 'btn', onclick: async () => { const b = {}; for (const k in f) b[k] = f[k].value; await A('/api/admin/settings', { method: 'POST', body: b }); msg.replaceChildren(h('div', { class: 'ok' }, 'Done ✓ Saved')); } }, 'Save'), msg);
  } else if (tab === 'profiles') {
    CANDS = null; const all = await cands(), codes = (await A('/api/admin/candidates')).candidates, pinOf = id => (codes.find(x => x.id === id) || {}).pin || '';
    const sel = () => [...document.querySelectorAll('.csel:checked')].map(x => +x.dataset.id);
    const all_ = h('input', { type: 'checkbox', onchange: e => document.querySelectorAll('.csel').forEach(x => { x.checked = e.target.checked; }) });
    const bulk = async (action, ask) => { const ids = sel(); if (!ids.length) return say('Select at least one candidate first', true); if (ask && !confirm(ask.replace('N', ids.length))) return; await A('/api/admin/candidates/bulk', { method: 'POST', body: { ids, action } }); adminHome('profiles'); };
    body = h('div', null, h('div', { class: 'toolbar' }, h('button', { class: 'btn', onclick: () => adminHome('candidates') }, '+ Add new candidate'),
      h('label', { class: 'check' }, all_, ' Select all'),
      h('button', { class: 'btn sm ghost', onclick: () => bulk('random') }, 'Give new random code'),
      h('button', { class: 'btn sm ghost', onclick: () => bulk('revoke', 'Delete the access code of N candidate(s)? They will not be able to log in until you set a new code. Their profile stays.') }, 'Delete access code'),
      h('button', { class: 'btn sm red', onclick: () => bulk('delete', 'Delete N candidate(s) and all their votes permanently?') }, 'Delete candidate')),
      h('p', { class: 'muted' }, 'Tick one or more candidates, then use a button above. Open a candidate to edit their profile or type a code of your choice.'),
      all.map(c => { const pin = pinOf(c.id), none = pin.startsWith('x-'); const cb = h('input', { type: 'checkbox', class: 'csel' }); cb.dataset.id = c.id;
        return h('details', { class: 'card' }, h('summary', null, cb, ' ', h('b', null, c.name), ` · ${c.label} · ${c.area} · code: `, h('span', { class: 'pin' }, none ? '— none —' : pin)),
          h('button', { class: 'btn sm ghost', onclick: async () => { const np = prompt('Type the access code or password this candidate wants (4 to 30 characters).'); if (np) { try { await A(`/api/admin/candidates/${c.id}/reset-pin`, { method: 'POST', body: { pin: np } }); adminHome('profiles'); } catch (e) { alert(e.message); } } } }, 'Set access code'),
          profileForm(c, b => A('/api/admin/profile/' + c.id, { method: 'POST', body: b }))); }));
  } else if (tab === 'import') {
    const POSK = t => { t = (t || '').toLowerCase(); return t.includes('gov') ? 'governor' : t.includes('sen') ? 'senator' : t.includes('woman') ? 'woman_rep' : t.includes('mca') ? 'mca' : (t === 'mp' || t.includes('member of parl') || t.includes('parliament')) ? 'mp' : ''; };
    const csv = txt => { const rows = []; let r = [], f = '', q = false; for (let k = 0; k < txt.length; k++) { const ch = txt[k];
      if (q) { if (ch === '"' && txt[k + 1] === '"') { f += '"'; k++; } else if (ch === '"') q = false; else f += ch; } else if (ch === '"') q = true; else if (ch === ',') { r.push(f); f = ''; } else if (ch === '\n' || ch === '\r') { if (ch === '\r' && txt[k + 1] === '\n') k++; r.push(f); f = ''; if (r.some(x => x.trim())) rows.push(r); r = []; } else f += ch; }
      r.push(f); if (r.some(x => x.trim())) rows.push(r); return rows; };
    const ta = h('textarea', { rows: 9, placeholder: 'name,party,position,constituency,ward,bio\nNdindi Nyoro,UDA,MP,Kiharu,,Incumbent MP\nJane Wanjiru,DCP,MCA,,Mbiri,' }), cf = h('input', { type: 'file', accept: '.csv,text/csv' }), out = h('div'), pf = h('input', { type: 'file', accept: 'image/*', multiple: true }), out2 = h('div'), lgf = h('input', { type: 'file', accept: 'image/*', multiple: true }), out3 = h('div');
    cf.addEventListener('change', async () => { if (cf.files[0]) ta.value = await cf.files[0].text(); });
    const tpl = 'data:text/csv;charset=utf-8,' + encodeURIComponent('name,party,position,constituency,ward,bio\nNdindi Nyoro,UDA,MP,Kiharu,,Incumbent MP\nJane Wanjiru,DCP,MCA,,Mbiri,\n');
    body = h('div', null, h('div', { class: 'card frm' }, h('h2', null, 'Step 1: import candidates from a spreadsheet'),
      h('p', { class: 'muted' }, 'Columns: name, party, position (Governor, Senator, Woman Rep, MP or MCA), constituency (for MPs), ward (for MCAs), bio. Save from Excel as CSV.'),
      h('a', { href: tpl, download: 'candidates-template.csv' }, 'Download the template'), h('label', null, 'Choose your CSV file, or paste it below'), cf, ta, h('p'),
      h('button', { class: 'btn', onclick: async () => { const rows = csv(ta.value); if (rows.length < 2) return out.replaceChildren(h('div', { class: 'err' }, 'Add a header row and at least one candidate'));
        const hd = rows[0].map(x => x.trim().toLowerCase()), g2 = (r, k) => (r[hd.indexOf(k)] || '').trim();
        const data = rows.slice(1).map(r => ({ name: g2(r, 'name'), party: g2(r, 'party'), position: POSK(g2(r, 'position')), constituency: g2(r, 'constituency'), ward: g2(r, 'ward'), bio: g2(r, 'bio') }));
        out.replaceChildren(h('small', null, 'Importing…')); try { const res = await A('/api/admin/candidates/import', { method: 'POST', body: { rows: data } }); CANDS = null;
          out.replaceChildren(h('div', { class: 'ok' }, `Done ✓ ${res.added} added, ${res.skipped} already existed.`), ...res.errors.map(e => h('div', { class: 'err' }, e))); } catch (e) { out.replaceChildren(errBox(e)); } } }, 'Import candidates'), out),
      h('div', { class: 'card frm' }, h('h2', null, 'Step 2: add many photos at once'),
        h('p', { class: 'muted' }, 'Select all the photos together. Name each file after the candidate, for example "ndindi-nyoro.jpg". They are matched by name and cropped to 300 x 300.'), pf, h('p'),
        h('button', { class: 'btn', onclick: async () => { CANDS = null; const all = await cands(), norm = t => t.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z]+/g, ' ').trim(); let ok = 0; const miss = [];
          for (const f of pf.files) { const c = all.find(x => norm(x.name) === norm(f.name)) || all.find(x => norm(f.name).includes(norm(x.name)) || norm(x.name).includes(norm(f.name)));
            if (!c) { miss.push(f.name); continue; } out2.replaceChildren(h('small', null, `Uploading ${ok + 1} of ${pf.files.length}…`));
            const data = await new Promise(res => { const im = new Image(); im.onload = () => { const k = document.createElement('canvas'); k.width = k.height = 300; const m = Math.min(im.width, im.height); k.getContext('2d').drawImage(im, (im.width - m) / 2, (im.height - m) * 0.15, m, m, 0, 0, 300, 300); res(k.toDataURL('image/jpeg', .85)); }; im.onerror = () => res(null); im.src = URL.createObjectURL(f); });
            if (data) { try { await A('/api/admin/candidates/photo', { method: 'POST', body: { id: c.id, photo: data } }); ok++; } catch (e) { miss.push(f.name); } } else miss.push(f.name); }
          CANDS = null; out2.replaceChildren(h('div', { class: 'ok' }, `Done ✓ ${ok} photo(s) added.`), ...miss.map(m => h('div', { class: 'err' }, `No match for ${m}`))); } }, 'Upload photos'), out2),
      h('div', { class: 'card frm' }, h('h2', null, 'Step 3: add party logos at once'), h('p', { class: 'muted' }, 'Name each logo file after the party, for example "dcp.png" or "uda.jpg". Each logo is placed on every candidate of that party.'), lgf, h('p'),
        h('button', { class: 'btn', onclick: async () => { CANDS = null; const all = await cands(), parties = [...new Set(all.map(c => c.party).filter(Boolean))], norm = t => t.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, ' ').trim(); let ok = 0, nc = 0; const miss = [];
          for (const f of lgf.files) { const p = parties.find(x => norm(x) === norm(f.name)) || parties.find(x => norm(f.name).includes(norm(x)) || norm(x).includes(norm(f.name))); if (!p) { miss.push(f.name); continue; }
            const d = await new Promise(res => { const im = new Image(); im.onload = () => { const r = Math.min(1, 220 / Math.max(im.width, im.height)), k = document.createElement('canvas'); k.width = im.width * r; k.height = im.height * r; k.getContext('2d').drawImage(im, 0, 0, k.width, k.height); res(k.toDataURL('image/png')); }; im.onerror = () => res(null); im.src = URL.createObjectURL(f); });
            if (d) { const r = await A('/api/admin/candidates/logo', { method: 'POST', body: { party: p, logo: d } }); ok++; nc += r.count; } }
          CANDS = null; out3.replaceChildren(h('div', { class: 'ok' }, `Done ✓ ${ok} logo(s) placed on ${nc} candidate(s).`), ...miss.map(m => h('div', { class: 'err' }, `No party matches ${m}`))); } }, 'Upload logos'), out3));
  } else if (tab === 'agents') {
    const geo = await A('/api/admin/geo'), ags = await A('/api/admin/agents'), msg = h('div');
    const kS = h('select'), wS = h('select'), sS = h('select'), nm = h('input', { placeholder: 'Agent name (optional)' }), cd = h('input', { placeholder: 'Code (leave blank for a random one)', maxlength: 30 });
    const K = () => geo.constituencies.find(k => k.id == kS.value), W = () => ((K() || {}).wards || []).find(w => w.id == wS.value);
    const fillS = () => sS.replaceChildren(...(((W() || {}).stations) || []).map(s => h('option', { value: s.id }, s.name)));
    const fillW = () => { wS.replaceChildren(...(((K() || {}).wards) || []).map(w => h('option', { value: w.id }, w.name))); fillS(); };
    kS.replaceChildren(...geo.constituencies.map(k => h('option', { value: k.id }, k.name))); kS.onchange = fillW; wS.onchange = fillS; fillW();
    const cnt = h('b', null, '0 selected'), picked = () => [...document.querySelectorAll('.asel:checked')].map(x => +x.dataset.i), upd = () => { cnt.textContent = picked().length + ' selected'; };
    const tbody = h('tbody'), table = h('table', null, h('thead', null, h('tr', null, ['', 'Constituency', 'Ward', 'Station', 'Agent', 'Code'].map(x => h('th', null, x)))), tbody);
    const flt = h('input', { placeholder: 'Search station, ward or code…', style: 'max-width:240px', oninput: () => paint() }), selAll = h('input', { type: 'checkbox', onchange: e => { document.querySelectorAll('.asel').forEach(x => { x.checked = e.target.checked; }); upd(); } });
    const shown = () => ags.filter(a => !flt.value || [a.cons, a.ward, a.station, a.name, a.code].join(' ').toLowerCase().includes(flt.value.toLowerCase()));
    const paint = () => { tbody.replaceChildren(...shown().map(a => { const b = h('input', { type: 'checkbox', class: 'asel', onchange: upd }); b.dataset.i = a.id; return h('tr', null, h('td', null, b), [a.cons, a.ward, a.station, a.name].map(x => h('td', null, x || '')), h('td', null, h('b', { class: 'pin' }, a.code))); })); selAll.checked = false; upd(); };
    paint();
    body = h('div', null, h('div', { class: 'card frm' }, h('h2', null, 'Give a polling agent a code'), h('p', { class: 'muted' }, 'Pick the station the agent is placed at. The agent signs in with the code and can only enter results for that station.'),
      h('label', null, 'Constituency'), kS, h('label', null, 'Ward'), wS, h('label', null, 'Polling station'), sS, nm, cd, h('p'),
      h('button', { class: 'btn', onclick: async () => { try { const r = await A('/api/admin/agents/create', { method: 'POST', body: { station_id: +sS.value, name: nm.value, code: cd.value } }); alert('Agent code: ' + r.code); adminHome('agents'); } catch (e) { msg.replaceChildren(errBox(e)); } } }, 'Create agent code'),
      h('button', { class: 'btn ghost', style: 'margin-left:8px', onclick: async () => { const w = W(); if (!w || !confirm(`Create a random code for each of the ${w.stations.length} stations in ${w.name}?`)) return; for (const s of w.stations) { if (!ags.find(a => a.station_id === s.id)) await A('/api/admin/agents/create', { method: 'POST', body: { station_id: s.id } }); } adminHome('agents'); } }, 'Codes for every station in this ward'), msg),
      h('h2', null, `Agent codes (${ags.length})`),
      h('div', { class: 'toolbar gtool' }, cnt, flt,
        h('label', { class: 'check' }, selAll, ' Select all shown'),
        h('button', { class: 'btn sm', onclick: async () => { if (!confirm('Create a code for every station that has none yet?')) return; const r = await A('/api/admin/agents/bulk', { method: 'POST', body: {} }); alert(`Created ${r.created} code(s).`); adminHome('agents'); } }, 'Codes for ALL stations'),
        h('button', { class: 'btn sm ghost', onclick: () => { const rows = shown(); const q = x => `"${String(x || '').replace(/"/g, '""')}"`; const csv = 'constituency,ward,station,agent,code\n' + rows.map(a => [a.cons, a.ward, a.station, a.name, a.code].map(q).join(',')).join('\n');
          const l = document.createElement('a'); l.href = URL.createObjectURL(new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' })); l.download = 'agent-codes.csv'; l.click(); } }, '⬇ Download CSV'),
        h('button', { class: 'btn sm ghost', onclick: () => { const w = window.open('', '_blank'); if (!w) return alert('Allow pop-ups to print'); w.document.write('<title>Agent code slips</title><style>body{font-family:Arial}.s{display:inline-block;width:46%;margin:1%;padding:12px;border:2px dashed #555;box-sizing:border-box}.c{font-size:28px;font-weight:bold;letter-spacing:3px}</style>' +
          shown().map(a => `<div class="s"><b>${a.station}</b><br>${a.ward} · ${a.cons}<br>Agent: ${a.name || '........'}<br>Code: <span class="c">${a.code}</span><br><small>${location.origin}/#/agent</small></div>`).join('')); w.document.close(); w.print(); } }, '🖨️ Print slips'),
        h('button', { class: 'btn red sm', onclick: async () => { const ids = picked(); if (!ids.length) return alert('Tick at least one code first'); if (!confirm(`Delete ${ids.length} code(s)? Those agents can no longer sign in.`)) return; await A('/api/admin/agents/delete-many', { method: 'POST', body: { ids } }); adminHome('agents'); } }, 'Delete selected'),
        h('button', { class: 'btn red sm', onclick: async () => { if (prompt('This deletes EVERY agent code. Type DELETE to confirm.') !== 'DELETE') return; await A('/api/admin/agents/delete-many', { method: 'POST', body: { all: true } }); adminHome('agents'); } }, 'Delete ALL codes')),
      h('div', { class: 'tw' }, table));
  } else if (tab === 'election') {
    const pos = window.ELPOS || 'governor', e = await A('/api/admin/election?position=' + pos), pct = e.stations ? Math.round(e.reporting * 100 / e.stations) : 0;
    const sel = h('select', { onchange: ev => { window.ELPOS = ev.target.value; adminHome('election'); } }, POSN.map(([k, l]) => h('option', { value: k, selected: k === pos }, l)));
    body = h('div', null, h('div', { class: 'sec' }, h('h2', null, 'Election results'), sel), h('div', { class: 'card' }, h('b', null, `${e.reporting} of ${e.stations} stations reporting · ${e.verified} verified`), h('div', { class: 'meter' }, h('i', { style: `width:${pct}%` }))),
      h('div', { class: 'card' }, e.candidates.length ? e.candidates.map((c, k) => h('div', { class: 'rrow' }, h('b', null, `${k + 1}. ${c.name}`), h('small', null, c.party || ''), h('span', { class: 'bar' }, h('i', { style: `width:${c.pct}%` })), h('b', null, `${fmt(c.votes)} · ${c.pct.toFixed(1)}%`))) : 'No candidates in this position yet.'),
      h('h3', null, 'Returns received'), h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['Ward', 'Station', 'Registered', 'Spoilt', 'Received', 'Status', ''].map(x => h('th', null, x)))),
        h('tbody', null, e.returns.map(r => h('tr', null, [r.ward, r.station, r.registered, r.spoilt, r.updated_at, r.status].map(x => h('td', null, x == null ? '' : String(x))),
          h('td', null, h('button', { class: 'btn sm ' + (r.status === 'verified' ? 'ghost' : ''), onclick: async () => { await A('/api/admin/returns/status', { method: 'POST', body: { station_id: r.station_id, position: r.position, status: r.status === 'verified' ? 'pending' : 'verified' } }); adminHome('election'); } }, r.status === 'verified' ? 'Reopen' : 'Verify'))))))));
  } else if (tab === 'geo') {
    const geo = await A('/api/admin/geo'), nW = geo.constituencies.reduce((t, k) => t + k.wards.length, 0), nS = geo.constituencies.reduce((t, k) => t + k.wards.reduce((u, w) => u + w.stations.length, 0), 0);
    const picked = () => [...document.querySelectorAll('.gsel:checked')].map(x => ({ type: x.dataset.t, id: +x.dataset.i })), cnt = h('b', null, '0 selected'), upd = () => { cnt.textContent = picked().length + ' selected'; };
    const chk = (t, i) => { const b = h('input', { type: 'checkbox', class: 'gsel', onchange: upd }); b.dataset.t = t; b.dataset.i = i; return b; };
    const add = async (type, parent_id, label) => { const n = prompt('Name of the new ' + label); if (!n) return; try { await A('/api/admin/geo/add', { method: 'POST', body: { type, parent_id, name: n } }); adminHome('geo'); } catch (e) { alert(e.message); } };
    body = h('div', null, h('div', { class: 'sec' }, h('h2', null, 'Constituencies, wards and polling stations')),
      h('p', { class: 'muted' }, `${geo.constituencies.length} constituencies · ${nW} wards · ${nS} polling stations, all in A to Z order. Tick what you want to remove, then press the red button. To load the IEBC list in one go use Polling stations → Import (Constituency | Ward | Station).`),
      h('div', { class: 'toolbar gtool' }, cnt, h('button', { class: 'btn sm', onclick: () => add('constituency', null, 'constituency') }, '+ Constituency'), h('button', { class: 'btn sm', onclick: () => { const p = picked().filter(x => x.type === 'constituency'); if (p.length !== 1) return alert('Tick exactly one constituency first, then press + Ward'); add('ward', p[0].id, 'ward'); } }, '+ Ward'), h('button', { class: 'btn sm', onclick: () => { const p = picked().filter(x => x.type === 'ward'); if (p.length !== 1) return alert('Tick exactly one ward first, then press + Station'); add('station', p[0].id, 'polling station'); } }, '+ Station'), h('button', { class: 'btn red sm', onclick: async () => { const it = picked(); if (!it.length) return alert('Tick at least one item first'); if (!confirm(`Remove ${it.length} selected item(s)? Their opinions, results and agent codes are deleted too. This cannot be undone.`)) return; const r = await A('/api/admin/geo/delete-many', { method: 'POST', body: { items: it } }); alert(`Removed. ${r.opinions_deleted} opinion(s) deleted with them.`); adminHome('geo'); } }, 'Remove selected'),
        h('button', { class: 'btn ghost sm', onclick: () => { document.querySelectorAll('.gsel').forEach(x => { x.checked = false; }); upd(); } }, 'Clear ticks')),
      geo.constituencies.map(k => h('details', { class: 'card gk' }, h('summary', null, chk('constituency', k.id), ' ', h('b', null, k.name), ` · ${k.wards.length} wards`),
        k.wards.map(w => { const sts = w.stations.map(x => h('label', { class: 'stc' }, chk('station', x.id), ' ', x.name));
          return h('details', { class: 'inner' }, h('summary', null, chk('ward', w.id), ' ', h('b', null, w.name), ` · ${w.stations.length} stations`),
            h('div', { class: 'stbar' }, h('label', { class: 'stc' }, h('input', { type: 'checkbox', onchange: e => { sts.forEach(l => { l.querySelector('input').checked = e.target.checked; }); upd(); } }), ' Tick all stations here')),
            h('div', { class: 'stgrid' }, sts)); }))));
  } else if (tab === 'account') {
    const nm = h('input', { value: me.name }), cur = h('input', { type: 'password', placeholder: 'Current password' }), np = h('input', { type: 'password', placeholder: 'New password (at least 8 characters)' }), np2 = h('input', { type: 'password', placeholder: 'Repeat new password' }), m2 = h('div');
    body = h('div', { class: 'card frm' }, h('h2', null, 'My account'), h('label', null, 'Display name'), nm, h('label', null, 'Change password (leave blank to keep the current one)'), cur, np, np2, h('p'),
      h('button', { class: 'btn', onclick: async () => { if (np.value && np.value !== np2.value) return m2.replaceChildren(h('div', { class: 'err' }, 'The two new passwords do not match')); try { await A('/api/admin/account', { method: 'POST', body: { name: nm.value, current: cur.value, new: np.value } }); sessionStorage.removeItem('defpw'); m2.replaceChildren(h('div', { class: 'ok' }, 'Done ✓ Saved')); } catch (e) { m2.replaceChildren(errBox(e)); } } }, 'Save'), m2);
  } else if (tab === 'reports') {
    const rs = await A('/api/admin/reports');
    body = h('div', null, h('div', { class: 'sec' }, h('h2', null, `Incident reports (${rs.length})`)),
      rs.length ? h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['When', 'Type', 'Place', 'Details'].map(x => h('th', null, x)))),
        h('tbody', null, rs.map(r => h('tr', null, h('td', null, r.created_at), h('td', null, r.kind), h('td', null, r.place), h('td', null, r.details)))))) : h('div', { class: 'card' }, 'No reports yet.'));
  } else {
    const ta = h('textarea', { rows: 9, placeholder: 'One station per line:\nKiharu | Mbiri | Kithambo Primary School\nKandara | Muruka | Muruka Market' });
    const tpl = 'data:text/csv;charset=utf-8,' + encodeURIComponent('constituency,ward,station\nKiharu,Mbiri,Kithambo Primary School\nKandara,Muruka,Muruka Market\n');
    const ff = h('input', { type: 'file', accept: '.csv,.txt,text/csv,text/plain' });
    ff.addEventListener('change', async () => { if (!ff.files[0]) return; const lines = (await ff.files[0].text()).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
      const out = lines.filter(l => !/^"?constituency"?\s*[,|\t]/i.test(l)).map(l => { if (l.includes('|')) return l; const m = l.match(/^"?([^",\t]+)"?\s*[,\t]\s*"?([^",\t]+)"?\s*[,\t]\s*"?(.+?)"?$/); return m ? `${m[1].trim()} | ${m[2].trim()} | ${m[3].trim()}` : l; });
      ta.value = out.join('\n'); say(`Loaded ${out.length} line(s) from the file. Check them, then press Import.`); });
    body = h('div', null,
      h('div', { class: 'card' }, h('h3', null, 'Import polling stations'), h('p', null, 'The built-in stations are SAMPLES so you can test. Paste the real IEBC polling stations here (one per line: Constituency | Ward | Station). Existing ones are skipped; missing wards are created.'),
        h('p', null, h('a', { href: tpl, download: 'polling-stations-template.csv' }, '⬇ Download the template'), '  ·  or choose a CSV file to load: ', ff), ta,
        h('button', { class: 'btn', style: 'margin-top:10px', onclick: async () => { try { const r = await A('/api/admin/stations/import', { method: 'POST', body: { text: ta.value } }); say(`Added ${r.added}, skipped ${r.skipped} duplicates.` + (r.errors.length ? ' Problems: ' + r.errors.join(' · ') : ''), r.errors.length && !r.added); if (r.added) setTimeout(() => adminHome('stations'), 1200); } catch (e) { say(e.message, 1); } } }, 'Import')),
      h('div', { class: 'sec' }, h('h2', null, 'Current stations')),
      g.constituencies.map(k => h('details', { class: 'card', style: 'margin-bottom:8px' }, h('summary', null, h('b', null, k.name), ` — ${k.wards.length} wards, ${k.wards.reduce((a, w) => a + w.stations.length, 0)} stations`),
        k.wards.map(w => h('p', null, h('b', null, w.name + ': '), w.stations.map(s => s.name).join(' · '))))));
  }
  mount(h('h1', { style: 'font-size:2rem' }, 'Admin'), tabs, msg, body);
  requestAnimationFrame(() => { const t = document.querySelector('.tabs'); if (t) t.scrollTop = keep; });
}


/* ---------------------------------------------------------------- GUIDE / REPORT (added) */
const ART = `<svg class="art" viewBox="0 0 360 250" role="img" aria-label="Voters queueing to vote"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9efe6"/><stop offset="1" stop-color="#f4faf7"/></linearGradient></defs><rect width="360" height="250" rx="22" fill="url(#g)"/><circle cx="290" cy="52" r="26" fill="#f2c94c" opacity=".85"/><rect y="196" width="360" height="54" fill="#0b5d46" opacity=".12"/><g transform="translate(60 0)"><circle cx="0" cy="116" r="15" fill="#8d5a3b"/><path d="M-20 198 v-52 a20 20 0 0 1 40 0 v52z" fill="#0b5d46"/></g><g transform="translate(112 0)"><circle cx="0" cy="106" r="15" fill="#c68c62"/><path d="M-20 198 v-52 a20 20 0 0 1 40 0 v52z" fill="#1f3a5f"/></g><g transform="translate(164 0)"><circle cx="0" cy="118" r="15" fill="#6b3f27"/><path d="M-20 198 v-52 a20 20 0 0 1 40 0 v52z" fill="#c8a24a"/></g><g transform="translate(216 0)"><circle cx="0" cy="108" r="15" fill="#a46b45"/><path d="M-20 198 v-52 a20 20 0 0 1 40 0 v52z" fill="#7a2e3a"/></g><g><rect x="262" y="150" width="70" height="48" rx="6" fill="#1f3a5f"/><rect x="278" y="142" width="38" height="8" rx="3" fill="#0b5d46"/><rect x="286" y="116" width="22" height="34" rx="3" fill="#fff" stroke="#9db2a8"/><path d="M291 134l4 4 8-9" stroke="#0b5d46" stroke-width="3" fill="none" stroke-linecap="round"/></g></svg>`;
function artEl() { const d = document.createElement('div'); d.innerHTML = ART; return d.firstChild; }
const IEBC = 'https://verify.iebc.or.ke';
async function pageGuide() {
  const extra = await api('/api/guides');
  const li = (...t) => h('li', null, ...t);
  mount(
    h('h1', null, 'Voter guide'),
    h('p', { class: 'muted' }, 'Everything you need before the election. Official dates and rules always come from the IEBC.'),
    h('div', { class: 'notice' }, 'This site never asks for your ID number. Check your registration only on the official IEBC portal.'),
    h('h2', null, '1. Am I registered?'),
    h('ol', { class: 'steps' },
      li('Open the official portal: ', h('a', { href: IEBC, target: '_blank', rel: 'noopener' }, 'verify.iebc.or.ke')),
      li('Enter your ID number there and confirm your name, county, constituency, ward and polling station.'),
      li('Wrong or missing details? Visit your IEBC constituency office or follow the IEBC notice on corrections and transfers.')),
    h('h2', null, '2. Key dates'),
    h('div', { class: 'card' }, h('p', null, 'Registration deadlines, campaign period and election day are set by the IEBC in its gazette notices. Check ', h('a', { href: 'https://www.iebc.or.ke', target: '_blank', rel: 'noopener' }, 'iebc.or.ke'), ' for the confirmed dates.')),
    h('h2', null, '3. On polling day'),
    h('ol', { class: 'steps' },
      li('Carry the ID you registered with (National ID or passport).'),
      li('Go to the polling station where you are registered, and join the queue.'),
      li('You will vote for six positions: President, Governor, Senator, Woman Rep, MP and MCA.'),
      li('Ink your finger, vote in secret and drop each ballot in the right box.'),
      li('Stay peaceful. If you see bribery or intimidation, ', h('a', { href: '#/report' }, 'report it'), '.')),
    h('h2', null, 'Your rights'),
    h('div', { class: 'card' }, h('p', null, 'Your vote is secret. No one can force you or pay you to vote. If you are in the queue before closing time, you can vote. Assistance is available for people with disabilities.')),
    ...extra.map(g => h('div', { class: 'card' }, h('h3', null, g.title), h('p', { style: 'white-space:pre-wrap' }, g.body))),
    h('p', null, h('a', { class: 'btn', href: '#/vote' }, 'Give your opinion in the poll →')));
}
async function pageReport() {
  const ws = await api('/api/wardlist').catch(() => []);
  const f = h('form', { class: 'frm card' },
    h('label', null, 'What are you reporting?'), h('select', { name: 'kind' }, ['Bribery', 'Intimidation', 'Hate speech', 'False rumour', 'Other'].map(k => h('option', null, k))),
    h('label', null, 'Ward (optional)'), h('select', { name: 'place' }, h('option', { value: '' }, 'Not sure / skip'), ws.map(w => h('option', { value: `${w.name}, ${w.kn}` }, `${w.name} (${w.kn})`))),
    h('label', null, 'What happened (do not include names of private people or ID numbers)'), h('textarea', { name: 'details', rows: 5, maxlength: 1000, required: true }),
    h('p'), h('button', { class: 'btn', type: 'submit' }, 'Send report'), h('div', { id: 'rmsg' }));
  f.addEventListener('submit', async e => {
    e.preventDefault();
    api('/api/report', { method: 'POST', body: Object.fromEntries(new FormData(f)) }).catch(() => {});
    f.reset(); $('#rmsg').replaceChildren(h('div', { class: 'ok' }, 'Done ✓ Your report has been sent to the admin. For urgent danger call 999 or 112.'));
  });
  mount(h('h1', null, 'Report an incident or rumour'), h('p', { class: 'muted' }, 'Reports are reviewed by an admin before anything is published.'), f);
}


/* ---------------------------------------------------------------- CANDIDATES, SLIDER, PROFILES (added) */
const ring = (a, b) => { const p = b ? a / b : 0, C = 2 * Math.PI * 26; const d = document.createElement('div');
  d.innerHTML = `<svg width="64" height="64" viewBox="0 0 64 64"><circle cx="32" cy="32" r="26" fill="none" stroke="#dcefe5" stroke-width="9"/><circle cx="32" cy="32" r="26" fill="none" stroke="#0b5d46" stroke-width="9" stroke-dasharray="${C * p} ${C}" transform="rotate(-90 32 32)"/></svg>`; return d.firstChild; };
const face = (c, cls = '') => c.photo ? h('img', { class: 'face ' + cls, src: c.photo, alt: c.name }) : h('div', { class: 'face ini ' + cls }, initials(c.name));
let CANDS = null;
const cands = async () => CANDS || (CANDS = await api('/api/candidates'));
async function slider() {
  const PR = { governor: 1, senator: 2, woman_rep: 3, mp: 4, mca: 5 };
  const list = (await cands()).filter(c => c.featured).sort((a, b) => (PR[a.position] || 9) - (PR[b.position] || 9) || a.name.localeCompare(b.name));
  if (!list.length) return h('div');
  const cards = list.map(c => h('a', { class: 'sq', href: '#/candidates?id=' + c.id }, c.photo ? h('img', { class: 'cover', src: c.photo, alt: c.name }) : h('div', { class: 'cover ini' }, initials(c.name)), h('div', { class: 'tag' }, h('b', null, c.name), h('small', null, `${c.label} · ${c.area}`), partyTag(c))));
  const stage = h('div', { class: 'stage' }, cards); let i = 0; const n = list.length;
  const place = () => cards.forEach((el, k) => { const d = ((k - i) % n + n) % n; el.className = 'sq ' + (d === 0 ? 'cur' : d === 1 ? 'next' : d === n - 1 ? 'prev' : 'gone'); });
  place(); const t = setInterval(() => { i = (i + 1) % n; place(); }, 3500); cleanup = () => clearInterval(t);
  return h('div', { class: 'sl' }, stage);
}
const partyTag = c => h('span', { class: 'ptag' }, c.party_logo ? h('img', { src: c.party_logo, alt: '' }) : null, c.party || '');
async function pageCandidates(q) {
  loading(); const all = await cands(); const id = +q.get('id');
  if (id) { const c = all.find(x => x.id === id); if (c) return mount(h('a', { href: '#/candidates' }, '← All candidates'),
    h('div', { class: 'card prof' }, face(c, 'big'), h('div', null, h('h1', null, c.name), h('p', { class: 'muted' }, `${c.label} · ${c.area}`), partyTag(c),
      h('h3', null, 'About'), h('p', null, c.bio || 'No biography yet.'), h('h3', null, 'Manifesto'),
      h('p', null, c.manifesto || 'Manifesto not yet submitted.')))); }
  const sel = h('select', null, h('option', { value: '' }, 'All positions'), ['governor', 'senator', 'woman_rep', 'mp', 'mca'].map(p => h('option', { value: p }, p.replace('_', ' '))));
  const grid = h('div');
  const ORDER = [['governor', 'Governor'], ['senator', 'Senator'], ['woman_rep', 'Woman Rep'], ['mp', 'Members of Parliament'], ['mca', 'MCAs']];
  const draw = () => grid.replaceChildren(...ORDER.filter(([k]) => !sel.value || sel.value === k).flatMap(([k, t]) => { const l = all.filter(c => c.position === k).sort((a, b) => a.name.localeCompare(b.name)); if (!l.length) return [];
    return [h('h2', { class: 'ghead' }, `${t} (${l.length})`), h('div', { class: 'cgrid' }, l.map(c => h('a', { class: 'card cc', href: '#/candidates?id=' + c.id }, face(c), h('b', null, c.name), h('small', null, c.area), partyTag(c))))]; }));
  sel.value = q.get('pos') || ''; sel.addEventListener('change', draw); draw();
  mount(h('h1', null, 'Candidates in Murang\'a'), h('p', { class: 'muted' }, 'Current office holders and reported aspirants. Candidacy is only final once cleared by the IEBC.'), sel, grid);
}
function profileForm(c, send) {
  const bio = h('textarea', { rows: 3, maxlength: 600 }, c.bio || ''), man = h('textarea', { rows: 7, maxlength: 4000 }, c.manifesto || ''), file = h('input', { type: 'file', accept: 'image/*' });
  let photo = c.photo || ''; const pv = h('div', null, face({ name: c.name, photo }, 'p300'));
  file.addEventListener('change', () => { const f = file.files[0]; if (f) photoEditor(f, d => { photo = d; pv.replaceChildren(face({ name: c.name, photo: d })); }); });
  const nm = h('input', { value: c.name }), pty = h('input', { value: c.party || '', maxlength: 60 }), lf = h('input', { type: 'file', accept: 'image/*' });
  let logo = c.party_logo || ''; const lv = h('div', null, logo ? h('img', { src: logo, style: 'height:44px' }) : null);
  lf.addEventListener('change', () => { const f = lf.files[0]; if (!f) return; const im = new Image(); im.onload = () => { const k = document.createElement('canvas'), r = Math.min(1, 160 / Math.max(im.width, im.height)); k.width = im.width * r; k.height = im.height * r;
    k.getContext('2d').drawImage(im, 0, 0, k.width, k.height); logo = k.toDataURL('image/png'); lv.replaceChildren(h('img', { src: logo, style: 'height:44px' })); }; im.src = URL.createObjectURL(f); });
  const msg = h('div');
  return h('div', { class: 'card frm' }, h('h3', null, c.name), h('label', null, 'Name'), nm, h('label', null, 'Party'), pty, h('label', null, 'Candidate photo (a picture of the person)'), pv, h('button', { class: 'btn ghost sm', type: 'button', onclick: () => photo ? photoEditor(photo, d => { photo = d; pv.replaceChildren(face({ name: c.name, photo: d })); }) : alert('Choose a photo first') }, '✎ Adjust photo'), file, h('label', null, 'Party logo'), lv, lf,  h('label', null, 'Short biography'), bio, h('label', null, 'Manifesto'), man,
    h('p'), h('button', { class: 'btn', onclick: async () => { try { await send({ name: nm.value, party: pty.value, party_logo: logo, bio: bio.value, manifesto: man.value, photo }); CANDS = null; msg.replaceChildren(h('div', { class: 'ok' }, 'Saved')); } catch (e) { msg.replaceChildren(errBox(e)); } } }, 'Save profile'), msg);
}
async function pageProfile() {
  const tok = sessionStorage.getItem('ctoken');
  if (!tok) return mount(h('div', { class: 'card' }, h('h2', null, 'Candidate sign in needed'), h('p', null, 'Sign in with your access code first.'), h('a', { class: 'btn', href: '#/candidate' }, 'Candidate login')));
  const me = (await api('/api/candidate/me', { token: tok })).candidate; const mine = (await cands()).find(x => x.id === me.id) || me;
  mount(candNav('#/profile'), h('h1', null, 'My public profile'), profileForm(mine, b => api('/api/candidate/profile', { method: 'POST', token: tok, body: b })));
}

const NEWS_ALL = 'https://www.bing.com/news/search?q=Murang%27a+election+2027';
const PIC = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 260"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#0b5d46"/><stop offset="1" stop-color="#111"/></linearGradient></defs><rect width="400" height="260" fill="url(#g)"/><g fill="#fff" opacity=".9"><rect x="140" y="110" width="120" height="90" rx="10"/><rect x="170" y="90" width="60" height="12" rx="5"/></g><path d="M178 150l16 16 30-34" stroke="#0b5d46" stroke-width="9" fill="none" stroke-linecap="round"/></svg>');
let dropBad = null;
const nimg = n => h('img', { src: n.image, alt: '', referrerpolicy: 'no-referrer', onerror: () => dropBad && dropBad(n) });
function newsBox() {
  const stage = h('div', { class: 'nflow' }, h('small', { class: 'muted' }, 'Loading headlines…')), list = h('div', { class: 'nl2' });
  let items = [], i = 0, cards = [], rows = [], tries = 0;
  dropBad = n => { const cur = items[i] && items[i].link; items = items.filter(x => x.link !== n.link); build(cur); };
  const place = () => { cards.forEach((el, k) => { const n = cards.length, d = ((k - i) % n + n) % n; el.className = 'nc ' + (d === 0 ? 'cur' : d === 1 ? 'next' : d === n - 1 ? 'prev' : 'gone'); });
    rows.forEach((r, k) => r.classList.toggle('on', k === i)); if (rows[i] && !list.matches(':hover')) list.scrollTo({ top: Math.max(0, rows[i].offsetTop - list.offsetTop - 10), behavior: 'smooth' }); };
  const build = keep => { i = Math.max(0, items.findIndex(x => x.link === keep));
    cards = items.map(n => h('a', { class: 'nc', href: n.link, target: '_blank', rel: 'noopener' }, nimg(n), h('span', { class: 'nsrc' }, n.source || 'News'), h('div', { class: 'ntt' }, h('h3', null, n.title), h('small', null, n.date))));
    rows = items.map((n, k) => h('a', { class: 'nr2', href: n.link, target: '_blank', rel: 'noopener', onmouseenter: () => { i = k; place(); } }, nimg(n), h('div', null, h('small', { class: 'cat' }, n.source || 'News'), h('h4', null, n.title), h('small', { class: 'dt' }, n.date))));
    stage.replaceChildren(...cards); list.replaceChildren(...rows); place(); };
  const load = () => api('/api/news').then(r => { if (!r.length) { if (!items.length) { stage.replaceChildren(h('small', { class: 'muted' }, 'Fetching the latest headlines…')); if ((tries = (tries || 0) + 1) < 15) setTimeout(load, 4000); } return; } const have = new Set(items.map(x => x.link)), fresh = r.filter(x => !have.has(x.link)); if (fresh.length || !items.length) { const cur = items[i] && items[i].link; items = [...fresh, ...items, ...[]].slice(0, 40); build(cur); } const u = document.getElementById('nupd'); if (u && r[0]) u.textContent = 'Updated ' + r[0].updated; }).catch(() => {});
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
  load(); const t = setInterval(load, 300000), m = setInterval(() => { if (!cards.length || stage.matches(':hover') || list.matches(':hover')) return; i = (i + 1) % cards.length; place(); }, 4000), old = cleanup;
  cleanup = () => { clearInterval(t); clearInterval(m); old && old(); };
  return h('div', null, h('div', { class: 'ngrid' }, stage, h('div', { class: 'nright' }, h('small', { class: 'nkick' }, 'From the newsroom'), h('h3', { class: 'nhead' }, 'Latest stories'), h('small', { class: 'nupd', id: 'nupd' }, ''), list)),
    h('p', null, h('a', { class: 'btn ghost sm', href: NEWS_ALL, target: '_blank', rel: 'noopener' }, 'View more news →')));
}
const AGECOL = ['#c62828', '#1f4fd8', '#e91e8c', '#1a237e', '#2e7d32', '#111111'];
function person(col) { const e = document.createElement('span'); e.className = 'pp';
  e.innerHTML = `<svg viewBox="0 0 24 40"><circle cx="12" cy="7" r="6" fill="${col}"/><path d="M3 38V20a9 9 0 0 1 18 0v18z" fill="${col}"/></svg>`; return e; }
function crowd(sum) {
  const tot = sum.respondents, ages = [...sum.age].sort((a, b) => b.n - a.n), live = tot > 0, max = Math.max(1, ...ages.map(a => a.n)), col = k => live ? AGECOL[k % 6] : '#cfd8d3';
  const pyr = h('div', { class: 'pyr' });                 // leading group on top as a triangle (1,2,3), then rows of 4,5,6,7,8 for the next groups
  ages.forEach((a, k) => (k === 0 ? [1, 2, 3] : [k + 3]).forEach(cnt => { const row = h('div', { class: 'prow' }); for (let j = 0; j < cnt; j++) row.append(person(col(k))); pyr.append(row); }));
  const bars = h('div', { class: 'vbars' }, ages.map((a, k) => h('div', { class: 'vb' }, h('b', null, String(a.n)), h('div', { class: 'col', style: `height:${Math.max(4, a.n * 150 / max)}px;background:${col(k)}` }), h('small', null, a.key))));
  return h('div', null, h('div', { class: 'cw' }, bars, pyr),
    h('div', { class: 'legend' }, ages.map((a, k) => h('span', { class: 'lg' }, h('i', { style: `background:${col(k)}` }), `${a.key}: ${a.n}`))),
    h('p', { class: 'muted' }, live ? `Leading age group: ${ages[0].key} · ${tot} opinions · ${sum.wards_covered} of 35 wards covered` : 'No opinions yet. The figures turn colour as people take part.'));
}
const LEGAL = { org: 'CivicVoice', email: 'your-email@example.com', phone: '+254 7XX XXX XXX', place: 'Murang\'a, Kenya' };
const sec = (t, ...p) => [h('h2', null, t), ...p.map(x => h('p', null, x))];
async function pageAbout() { Object.assign(LEGAL, await api('/api/settings')); mount(h('div', { class: 'legal' }, h('h1', null, 'About us'),
  ...sec('Who we are', LEGAL.about || `${LEGAL.org} is an independent civic technology project based in ${LEGAL.place}. We are not the IEBC, not a political party and not linked to any campaign.`),
  ...sec('What we do', 'We show who is vying for each seat, collect anonymous opinions through a short questionnaire, and publish results from county level down to polling station, with news and a voter guide.'),
  ...sec('Contact', `Email: ${LEGAL.email}. Phone: ${LEGAL.phone}.`), ...sec('Data controller', `${LEGAL.org} is the data controller for information collected on this site under the Data Protection Act, 2019.`))); }
async function pagePrivacy() { Object.assign(LEGAL, await api('/api/settings')); mount(h('div', { class: 'legal' }, h('h1', null, 'Privacy policy'),
  ...sec('What we collect', 'Age bracket, gender, constituency, ward, polling station and your poll choices. We do not ask for your name, ID number or phone number. A random cookie stops one device voting repeatedly, and a hashed network address limits repeat votes.'),
  ...sec('Why and our legal basis', 'To measure opinion. We rely on your consent, which you give before you start and can withdraw by stopping. You must be 18 or older.'),
  ...sec('Who sees it', 'Results are shown only as totals. Administrators can see individual anonymous responses. We do not sell data or share it with parties or campaigns.'),
  ...sec('How long we keep it', 'Until the election and results period have ended, then it is deleted or fully anonymised.'),
  ...sec('Your rights', `You can ask to access, correct or delete personal data, and object to its use. Contact ${LEGAL.email}. You may also complain to the Office of the Data Protection Commissioner (odpc.go.ke).`),
  ...sec('Security', 'Access to the admin area is password protected and data is stored on our server with limited access.'))); }
function pageTerms() { mount(h('div', { class: 'legal' }, h('h1', null, 'Terms of use'),
  ...sec('An unofficial poll', 'Results come from self-selected people. They are not scientific, not an IEBC result and not a prediction.'),
  ...sec('Fair use', 'Do not submit false responses, use automated tools, or post abusive content. We may remove entries and block abuse.'),
  ...sec('Candidates and content', 'Profiles list current office holders and reported aspirants. A listing is not an endorsement. News links go to third-party sites we do not control.'),
  ...sec('Liability', 'We take care to be accurate but provide the site as is. Always confirm official information with the IEBC.'))); }

function raceGrid(all) {
  const races = [['governor', 'Governor', 'County-wide'], ['senator', 'Senator', 'County-wide'], ['woman_rep', 'Woman Rep', 'County-wide'], ['mp', 'Member of Parliament', '7 constituencies'], ['mca', 'MCA', '35 wards']];
  return h('div', { class: 'races' }, races.map(([k, t, sub]) => { const l = all.filter(c => c.position === k);
    return h('a', { class: 'race', href: '#/candidates?pos=' + k }, h('div', { class: 'rt' }, h('b', null, t), h('small', null, sub)),
      h('div', { class: 'faces' }, l.slice(0, 6).map(c => face(c))), h('small', null, l.length ? l.slice(0, 3).map(c => c.name).join(', ') + (l.length > 3 ? ` +${l.length - 3} more` : '') : 'Profiles coming soon'),
      h('span', { class: 'go' }, l.length ? `${l.length} on the list →` : 'Be the first to know →')); }));
}

const io = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .08 });
new MutationObserver(() => document.querySelectorAll('#app .card:not(.rv),#app .race:not(.rv),#app .tile:not(.rv),#app .cc:not(.rv)').forEach(el => { el.classList.add('rv'); io.observe(el); })).observe(document.getElementById('app'), { childList: true, subtree: true });

/* ------------------------------------------------ ELECTION DAY: agents, candidate results, admin tools */
const POSN = [['governor', 'Governor'], ['senator', 'Senator'], ['woman_rep', 'Woman Rep'], ['mp', 'MP'], ['mca', 'MCA']];
async function pageAgent() {
  const tok = sessionStorage.getItem('agtoken');
  if (!tok) { const code = h('input', { placeholder: 'Agent code', autocomplete: 'off' }), msg = h('div');
    const go = async () => { try { const r = await api('/api/agent/login', { method: 'POST', body: { code: code.value } }); sessionStorage.setItem('agtoken', r.token); pageAgent(); } catch (e) { msg.replaceChildren(errBox(e)); } };
    return mount(h('div', { class: 'card frm', style: 'max-width:440px;margin:30px auto' }, h('h2', null, 'Polling agent login'), h('p', { class: 'muted' }, 'Enter the code the admin gave you for your polling station.'), code,
      h('p'), h('button', { class: 'btn', onclick: go }, 'Sign in'), msg, h('p', null, h('a', { href: '#/' }, '← Back to home')))); }
  let me; try { me = await api('/api/agent/me', { token: tok }); } catch (e) { sessionStorage.removeItem('agtoken'); return pageAgent(); }
  let pos = 'governor', note = null;
  const draw = () => { const p = me.positions.find(x => x.key === pos), inp = {}, reg = h('input', { type: 'number', inputmode: 'numeric', min: 0, value: p.registered || '' }), sp = h('input', { type: 'number', inputmode: 'numeric', min: 0, value: p.spoilt == null ? '' : p.spoilt });
    const sum = h('b', null, '0'), upd = () => { sum.textContent = String(Object.values(inp).reduce((t, i) => t + (+i.value || 0), 0)); };
    const rows = p.candidates.map(c => { const i = h('input', { type: 'number', inputmode: 'numeric', min: 0, value: c.votes == null ? '' : c.votes, oninput: upd }); inp[c.id] = i; return h('div', { class: 'arow' }, h('div', null, h('b', null, c.name), h('small', null, c.party || 'Independent')), i); });
    mount(h('div', { class: 'sec' }, h('h1', null, 'Polling agent'), h('button', { class: 'btn red sm', onclick: () => { sessionStorage.removeItem('agtoken'); pageAgent(); } }, 'Log out')),
      h('div', { class: 'card' }, h('small', { class: 'muted' }, 'Your polling station'), h('div', { class: 'agrid' }, [['Constituency', me.constituency], ['Ward', me.ward], ['Polling station', me.station]].map(([l, v]) => h('label', null, l, h('select', { disabled: true }, h('option', null, v)))))),
      h('div', { class: 'chips' }, POSN.map(([k, l]) => h('button', { class: 'chip' + (pos === k ? ' on' : ''), onclick: () => { pos = k; note = null; draw(); } }, l))),
      h('div', { class: 'card frm' }, h('h2', null, p.label + ' results'), p.status ? h('div', { class: p.status === 'verified' ? 'ok' : 'notice' }, p.status === 'verified' ? '✓ Verified by the admin (locked)' : 'Submitted, waiting for the admin to verify. You can still correct it.') : null,
        p.candidates.length ? [h('label', null, 'Registered voters at your station (optional)'), reg, ...rows, h('label', null, 'Spoilt / rejected ballots'), sp, h('p', null, 'Total valid votes entered: ', sum),
          h('button', { class: 'btn', disabled: p.status === 'verified', onclick: async () => { try { await api('/api/agent/submit', { method: 'POST', token: tok, body: { position: pos, registered: reg.value, spoilt: sp.value, votes: Object.fromEntries(Object.entries(inp).map(([k, i]) => [k, i.value || 0])) } });
              me = await api('/api/agent/me', { token: tok }); note = h('div', { class: 'ok' }, 'Done ✓ Results sent.'); draw(); } catch (e) { alert(e.message); } } }, 'Submit ' + p.label + ' results'), note] : h('p', { class: 'muted' }, 'No candidates are listed for this position at your station.')));
    upd(); };
  draw();
}
async function pageMyResults() {
  const tok = sessionStorage.getItem('ctoken');
  if (!tok) return mount(h('div', { class: 'card' }, h('h2', null, 'Candidate sign in needed'), h('a', { class: 'btn', href: '#/candidate' }, 'Candidate login')));
  const e = await api('/api/candidate/election', { token: tok }), pct = e.stations ? Math.round(e.reporting * 100 / e.stations) : 0;
  mount(candNav('#/myresults'), h('h1', null, 'Election results'), h('p', { class: 'muted' }, `${e.label} race · updates automatically as polling agents submit results`),
    h('div', { class: 'card' }, h('b', null, `${e.reporting} of ${e.stations} polling stations reporting (${pct}%)`), h('div', { class: 'meter' }, h('i', { style: `width:${pct}%` }))),
    h('div', { class: 'card' }, h('h2', null, 'Race standing'), e.candidates.map((c, k) => h('div', { class: 'rrow' + (c.id === e.me ? ' me' : '') }, h('b', null, `${k + 1}. ${c.name}`), h('small', null, c.party || ''), h('span', { class: 'bar' }, h('i', { style: `width:${c.pct}%` })), h('b', null, `${fmt(c.votes)} · ${c.pct.toFixed(1)}%`)))),
    e.by_ward.length ? h('div', { class: 'card' }, h('h2', null, 'By ward'), h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['Ward', 'Your votes', 'All votes', 'Your share'].map(x => h('th', null, x)))),
      h('tbody', null, e.by_ward.map(w => h('tr', null, h('td', null, w.ward), h('td', null, fmt(w.mine)), h('td', null, fmt(w.total)), h('td', null, (w.total ? w.mine * 100 / w.total : 0).toFixed(1) + '%'))))))) : h('div', { class: 'card muted' }, 'No results have been submitted yet.'),
    e.by_station.length ? h('details', { class: 'card' }, h('summary', null, h('b', null, 'By polling station')), h('div', { class: 'tw' }, h('table', null, h('thead', null, h('tr', null, ['Station', 'Ward', 'Your votes', 'All votes'].map(x => h('th', null, x)))),
      h('tbody', null, e.by_station.map(w => h('tr', null, h('td', null, w.station), h('td', null, w.ward), h('td', null, fmt(w.mine)), h('td', null, fmt(w.total)))))))) : null);
}
let lastPulse = null;
const liveCheck = () => { if (/INPUT|TEXTAREA|SELECT/.test((document.activeElement || {}).tagName || '')) return; const hsh = location.hash || '#/';
  if (/^(#\/?|#\/home|#\/candidate|#\/myresults)$/.test(hsh)) route(); else if (/^#\/admin/.test(hsh) && ['overview', 'election', 'reports', 'opinions'].includes(window.ADMTAB)) adminHome(window.ADMTAB); };
setInterval(async () => { if (document.hidden) return; try { const p = await api('/api/pulse'); if (lastPulse !== null && p.v !== lastPulse) liveCheck(); lastPulse = p.v; } catch (e) {} }, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) liveCheck(); });

/* ------------------------------------------------ photo adjuster + candidate side panel */
function photoEditor(src, done) {
  const im = new Image(); im.crossOrigin = 'anonymous';
  im.onload = () => {
    const S = 300, cv = h('canvas', { width: S, height: S, class: 'pcv' }), ctx = cv.getContext('2d'), cover = Math.max(S / im.width, S / im.height), contain = Math.min(S / im.width, S / im.height);
    let sc = cover, ox = (S - im.width * sc) / 2, oy = 0, drag = null;
    const draw = () => { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, S, S); ctx.drawImage(im, ox, oy, im.width * sc, im.height * sc); };
    const zoom = h('input', { type: 'range', min: 0, max: 100, value: 100 * Math.log(sc / contain) / Math.log(cover * 3 / contain || 1) || 0, oninput: e => { const cx = S / 2, px = (cx - ox) / sc, py = (cx - oy) / sc; sc = contain * Math.pow(cover * 3 / contain, e.target.value / 100); ox = cx - px * sc; oy = cx - py * sc; draw(); } });
    cv.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY]; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', e => { if (!drag) return; const k = S / cv.getBoundingClientRect().width; ox += (e.clientX - drag[0]) * k; oy += (e.clientY - drag[1]) * k; drag = [e.clientX, e.clientY]; draw(); });
    cv.addEventListener('pointerup', () => { drag = null; });
    const close = () => m.remove();
    const m = h('div', { class: 'pmodal' }, h('div', { class: 'pbox' }, h('h3', null, 'Adjust the photo'), h('p', { class: 'muted' }, 'Drag the picture to move it. Use the slider to zoom. Keep the face inside the frame.'), cv,
      h('label', null, 'Zoom'), zoom, h('div', { class: 'prow2' },
        h('button', { class: 'btn ghost sm', type: 'button', onclick: () => { sc = contain; ox = (S - im.width * sc) / 2; oy = (S - im.height * sc) / 2; zoom.value = 0; draw(); } }, 'Fit whole picture'),
        h('button', { class: 'btn ghost sm', type: 'button', onclick: close }, 'Cancel'), h('button', { class: 'btn sm', type: 'button', onclick: () => { done(cv.toDataURL('image/jpeg', .9)); close(); } }, 'Use this photo'))));
    document.body.append(m); draw();
  };
  im.onerror = () => alert('Could not open that picture'); im.src = typeof src === 'string' ? src : URL.createObjectURL(src);
}
function candNav(active) {
  return h('nav', { class: 'cnav' }, [['#/candidate', '🏠 Overview'], ['#/myresults', '🗳️ Election results'], ['#/profile', '👤 My profile']].map(([hr, l]) => h('a', { href: hr, class: hr === active ? 'on' : '' }, l)),
    h('button', { onclick: () => print() }, '🖨️ Print'), h('button', { class: 'out', onclick: () => { sessionStorage.removeItem('ctoken'); location.hash = '#/candidate'; location.reload(); } }, '⎋ Log out'));
}
