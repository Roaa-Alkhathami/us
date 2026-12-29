import { supabase as db } from './supabase.js';
import './style.css';

const app = document.getElementById('app');
window.addEventListener('error', (e) => {
  if (app) app.innerHTML = `<pre style="padding:16px;color:#b91c1c;white-space:pre-wrap">${e.message}</pre>`;
});
const QUICK = { upset: "I'm upset", talk: 'Can we talk?', made_up: 'We made up', miss_you: 'I miss you today' };
const MOODS = ['😊', '🥰', '😌', '😴', '😔', '😤'];
let me, selected = null, tab = 'today', run = 0;

// Text is always added as text nodes, never as HTML.
function h(tag, props = {}, ...kids) {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.flat().filter((k) => k != null && k !== false));
  return el;
}
const button = (label, onclick, cls = '') => h('button', { type: 'button', textContent: label, onclick, className: cls });
const notice = h('p', { className: 'notice', role: 'status' });
const check = ({ data, error }) => { if (error) throw error; return data; };
async function act(fn) {
  notice.textContent = '';
  try { await fn(); await refresh(); } catch (e) { notice.textContent = e.message; }
}

function authView() {
  let signup = false;
  const username = h('input', { placeholder: 'Username (a-z, 0-9, _)', pattern: '[a-z0-9_]{3,20}', hidden: true });
  const email = h('input', { type: 'email', placeholder: 'Email', required: true });
  const password = h('input', { type: 'password', placeholder: 'Password', minLength: 8, required: true });
  const submit = h('button', { textContent: 'Sign in' });
  const toggle = button('Create an account', () => {
    signup = !signup;
    username.hidden = !signup;
    username.required = signup;
    submit.textContent = signup ? 'Sign up' : 'Sign in';
    toggle.textContent = signup ? 'I already have an account' : 'Create an account';
  }, 'link');
  const onsubmit = async (e) => {
    e.preventDefault();
    submit.disabled = true;
    const creds = { email: email.value, password: password.value };
    const { data, error } = signup
      ? await db.auth.signUp({ ...creds, options: { data: { username: username.value }, emailRedirectTo: location.origin } })
      : await db.auth.signInWithPassword(creds);
    submit.disabled = false;
    notice.textContent = error ? error.message : signup && !data.session ? 'Check your email to confirm your account.' : '';
  };
  app.replaceChildren(h('h1', { textContent: 'us' }),
    h('form', { className: 'card', onsubmit }, username, email, password, submit, toggle), notice);
}

// The shell is built once, so refreshes never wipe what you are typing.
const who = h('p'), people = h('ul'), space = h('section', { className: 'card' });
const title = h('h2'), today = h('div'), board = h('div'), log = h('ul', { className: 'log' });
const tabs = { today: button('Today', () => setTab('today')), board: button('Board', () => setTab('board')) };
function setTab(name) {
  tab = name;
  today.hidden = tab !== 'today';
  board.hidden = tab !== 'board';
  for (const k in tabs) tabs[k].setAttribute('aria-pressed', k === tab);
}

function appView() {
  const add = h('input', { placeholder: 'Invite code, username or email', required: true });
  const addForm = h('form', { className: 'row', onsubmit: (e) => {
    e.preventDefault();
    act(async () => {
      check(await db.rpc('send_request', { target: add.value }));
      add.value = '';
      setTimeout(() => (notice.textContent = 'If that account exists, it is now in your list.'), 500);
    });
  } }, add, h('button', { textContent: 'Add' }));
  const body = h('input', { placeholder: 'A short message', maxLength: 500, required: true, dir: 'auto' });
  board.replaceChildren(log, h('form', { className: 'row', onsubmit: (e) => {
    e.preventDefault();
    const id = selected;
    act(async () => {
      check(await db.from('messages').insert({ connection_id: id, body: body.value.trim() }));
      body.value = '';
    });
  } }, body, h('button', { textContent: 'Send' })));
  space.replaceChildren(title, h('nav', {}, tabs.today, tabs.board), today, board);
  space.hidden = true;
  setTab(tab);
  app.replaceChildren(
    h('header', {}, h('h1', { textContent: 'us' }), button('Sign out', () => db.auth.signOut(), 'link')),
    notice, h('section', { className: 'card' }, h('h2', { textContent: 'People' }), who, people, addForm), space);
}

async function refresh() {
  if (!me) return;
  const ticket = ++run;
  const [links, profiles, codes, day] = (await Promise.all([
    db.from('connections').select('*'),
    db.from('profiles').select('*'),
    db.from('invite_codes').select('code'),
    db.rpc('app_day'),
  ])).map(check);
  if (ticket !== run) return;
  const name = (id) => profiles.find((p) => p.id === id)?.username ?? '…';
  const other = (c) => (c.requester === me ? c.addressee : c.requester);
  who.textContent = `You are ${name(me)}. Your invite code: ${codes[0]?.code ?? ''}`;

  people.replaceChildren(...links.map((c) => h('li', {},
    c.status === 'accepted'
      ? button(name(other(c)), () => { selected = c.id; act(async () => {}); }, c.id === selected ? 'person on' : 'person')
      : h('span', { textContent: `${name(other(c))} (pending)` }),
    c.status === 'pending' && c.addressee === me && button('Accept', () =>
      act(async () => check(await db.from('connections').update({ status: 'accepted' }).eq('id', c.id)))),
    button('Remove', () => {
      if (confirm('Remove this person and your shared messages?'))
        act(async () => check(await db.from('connections').delete().eq('id', c.id)));
    }, 'link'))));
  if (!links.length) people.append(h('li', { textContent: 'No one yet. Share your invite code or add someone below.' }));

  const link = links.find((c) => c.id === selected && c.status === 'accepted');
  if (!link) { selected = null; space.hidden = true; log.replaceChildren(); today.replaceChildren(); return; }
  const them = other(link);
  const [moods, hearts, quick, messages] = (await Promise.all([
    db.from('moods').select('*').eq('day', day).in('user_id', [me, them]),
    db.from('hearts').select('*').eq('day', day).in('user_id', [me, them]),
    db.from('quick_statuses').select('*').eq('connection_id', link.id).order('created_at', { ascending: false }).limit(5),
    db.from('messages').select('*').eq('connection_id', link.id).order('created_at', { ascending: false }).limit(50),
  ])).map(check);
  if (ticket !== run) return;

  const mine = (rows) => rows.find((r) => r.user_id === me);
  const theirs = (rows) => rows.find((r) => r.user_id === them);
  const sent = mine(hearts)?.count;
  const time = (t) => new Date(t).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });
  const line = (sender, text, at) => h('li', { className: sender === me ? 'mine' : '' },
    h('span', { textContent: text, dir: 'auto' }),
    h('small', { textContent: `${sender === me ? 'You' : name(sender)}, ${time(at)}` }));

  title.textContent = name(them);
  today.replaceChildren(
    h('p', { className: 'their', textContent: `${theirs(moods)?.mood ?? 'No mood yet'}  ${'♥'.repeat(theirs(hearts)?.count ?? 0)}` }),
    h('h3', { textContent: 'Your mood' }),
    h('div', { className: 'row wrap' }, MOODS.map((m) => button(m, () => act(async () => {
      const res = mine(moods)
        ? await db.from('moods').update({ mood: m }).eq('user_id', me).eq('day', day)
        : await db.from('moods').insert({ mood: m });
      check(res);
    }), mine(moods)?.mood === m ? 'on' : ''))),
    h('h3', { textContent: sent ? 'Hearts sent today' : 'Send hearts (once a day)' }),
    h('div', { className: 'row' }, [1, 2, 3, 4, 5].map((n) => {
      const b = button('♥', () => act(async () => check(await db.from('hearts').insert({ count: n }))), n <= sent ? 'heart on' : 'heart');
      b.disabled = Boolean(sent);
      b.ariaLabel = `${n} hearts`;
      return b;
    })),
    h('h3', { textContent: 'Say it quickly' }),
    h('div', { className: 'row wrap' }, Object.entries(QUICK).map(([kind, label]) => button(label, () =>
      act(async () => check(await db.from('quick_statuses').insert({ connection_id: link.id, kind })))))),
    h('ul', { className: 'log' }, quick.map((q) => line(q.sender_id, QUICK[q.kind], q.created_at))));
  log.replaceChildren(...messages.reverse().map((m) => line(m.sender_id, m.body, m.created_at)));
  space.hidden = false;
}

function start(userId) {
  me = userId;
  appView();
  const quiet = () => refresh().catch((e) => (notice.textContent = e.message));
  let timer;
  const soon = () => { clearTimeout(timer); timer = setTimeout(quiet, 200); };
  const channel = db.channel('us');
  for (const table of ['connections', 'moods', 'hearts', 'quick_statuses', 'messages'])
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, soon);
  channel.subscribe();
  setInterval(() => document.hidden || quiet(), 10000); // polling fallback
  quiet();
}

if (!db) {
  app.textContent = 'Missing Supabase settings. Copy .env.example to .env and fill it in.';
} else {
  let current;
  db.auth.onAuthStateChange((_event, session) => {
    const id = session?.user.id ?? null;
    if (id === current) return;
    // A different account or sign-out: reload so nothing stays in memory or on screen.
    if (current) { app.replaceChildren(); me = null; return location.reload(); }
    current = id;
    setTimeout(() => (id ? start(id) : authView()), 0);
  });
}
