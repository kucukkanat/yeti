const $ = (id) => document.getElementById(id);
let state;

let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($('toast').textContent = ''), 5000);
}
function show(id) {
  $('login').hidden = id !== 'login';
  $('admin').hidden = id !== 'admin';
}
async function call(path, body) {
  const r = await fetch(`/admin/${path}`, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const v = await r.json();
  if (r.status === 401) show('login');
  if (!r.ok) throw Object.assign(new Error(v.error), { status: r.status });
  return v;
}

/** Names and notes come from strangers: always text, never markup. */
function el(tag, props = {}, ...children) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children);
  return e;
}
const td = (...c) => el('td', {}, ...c);
const fill = (id, rows, empty, columns) => $(id).replaceChildren(...(rows.length ? rows : [el('tr', {}, el('td', { className: 'empty', colSpan: columns }, empty))]));
const units = [[86400, 'd'], [3600, 'h'], [60, 'min']];
const span = (s) => {
  for (const [n, u] of units) if (s >= n) return `${Math.floor(s / n)} ${u}`;
  return `${Math.max(0, Math.floor(s))} s`;
};
const ago = (at) => (at ? `${span(Date.now() / 1000 - at)} ago` : 'never');
const person = (d) => td(d.name, el('small', { title: d.npub }, `${d.npub.slice(0, 12)}…${d.npub.slice(-4)}`));

/** Runs an action from a button, which waits meanwhile. */
const button = (label, className, run) =>
  el('button', {
    type: 'button',
    className,
    onclick: async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try {
        await run();
        await refresh();
      } catch (x) {
        toast(x.message);
      }
      b.disabled = false;
    },
  }, label);

function render() {
  const s = state;
  const up = s.relays.filter((r) => r.state === 'open').length;
  $('status').textContent = s.settings.paused ? 'Paused' : 'Running';
  $('status').className = `tag ${s.settings.paused ? 'bad' : 'good'}`;
  $('pause').textContent = s.settings.paused ? 'Resume' : 'Pause';
  const stats = [['People', s.people], ['Devices', s.deviceCount], ['Sent in 24 h', s.sent], ['Failed in 24 h', s.failed], ['Relays', `${up}/${s.relays.length}`], ['Running for', span(s.uptime)], ['Memory', `${s.memory} MB`]];
  $('stats').replaceChildren(...stats.map(([k, v]) => el('div', {}, el('dt', {}, k), el('dd', {}, String(v)))));
  fill('devices', s.devices.map((d) => el('tr', {},
    person(d),
    td(d.service),
    td(Object.keys(d.prefs).filter((k) => d.prefs[k]).join(', ') || 'nothing'),
    td(ago(d.created)),
    td(ago(d.lastSent)),
    el('td', { className: 'actions' },
      button('Test', 'soft', async () => {
        const r = await call('test', { id: d.id });
        toast(r.ok ? 'Test sent' : `The push service answered ${r.status || 'nothing'}`);
      }),
      button('Remove', 'danger', async () => {
        if (confirm(`Stop notifications for ${d.name} on this device?`)) await call('remove', { id: d.id });
      })),
  )), 'Nobody has turned on notifications yet.', 6);
  fill('relays', s.relays.map((r) => el('tr', {},
    td(r.url),
    el('td', { className: r.state === 'open' ? 'good' : 'bad' }, { open: 'Connected', connecting: 'Connecting', waiting: 'Not reachable' }[r.state], ...(r.error ? [el('small', {}, r.error)] : [])),
    td(String(r.people)),
    r.messages && r.dmError ? el('td', { className: 'bad' }, 'Refused', el('small', {}, r.dmError)) : td(String(r.messages)),
  )), 'None.', 4);
  fill('log', s.log.map((l) => {
    const ok = l.status >= 200 && l.status < 300;
    return el('tr', {}, td(ago(l.at)), person(l), td(l.what), el('td', { className: ok ? 'good' : 'bad' }, ok ? 'Accepted' : l.status ? `Failed (${l.status})` : 'No answer'));
  }), 'Nothing sent yet.', 4);
}
const form = $('settings');
const showList = () => ($('allowed').hidden = form.registration.value !== 'list');
function fillSettings() {
  const s = state.settings;
  form.registration.value = s.registration;
  form.allowed.value = s.allowed.join('\n');
  form.relays.value = s.relays.join('\n');
  form.maxRelays.value = s.maxRelays;
  form.hourly.value = s.hourly;
  showList();
}
async function refresh(all = false) {
  state = await call('state');
  render();
  // Never over something being typed.
  if (all) fillSettings();
  show('admin');
}
const submit = (f, run) =>
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const b = f.querySelector('button');
    b.disabled = true;
    try {
      await run();
    } catch (x) {
      toast(x.message);
    }
    b.disabled = false;
  });

submit($('login-form'), async () => {
  const f = $('login-form');
  await call('login', { password: f.password.value });
  f.reset();
  await refresh(true);
});
form.registration.addEventListener('change', showList);
const lines = (v) => v.split('\n').map((x) => x.trim()).filter(Boolean);
submit(form, async () => {
  await call('settings', {
    paused: state.settings.paused,
    registration: form.registration.value,
    allowed: lines(form.allowed.value),
    relays: lines(form.relays.value),
    maxRelays: Number(form.maxRelays.value),
    hourly: Number(form.hourly.value),
  });
  await refresh(true);
  toast('Saved');
});
submit($('broadcast'), async () => {
  const f = $('broadcast');
  if (!confirm(`Send this to all ${state.deviceCount} devices?`)) return;
  const r = await call('broadcast', { title: f.title.value, body: f.body.value });
  f.reset();
  await refresh();
  toast(`Sent to ${r.sent}, failed for ${r.failed}`);
});
submit($('password'), async () => {
  const f = $('password');
  if (f.next.value !== f.again.value) throw new Error('The two new passwords are not the same.');
  await call('password', { current: f.current.value, next: f.next.value });
  f.reset();
  toast('Password changed. Other devices are signed out.');
});
$('pause').onclick = async () => {
  try {
    await call('settings', { ...state.settings, paused: !state.settings.paused });
    await refresh();
  } catch (x) {
    toast(x.message);
  }
};
$('logout').onclick = async () => {
  await call('logout', {}).catch(() => undefined);
  show('login');
};
refresh(true).catch((e) => e.status !== 401 && toast(e.message));
setInterval(() => {
  if (!$('admin').hidden && document.visibilityState === 'visible') refresh().catch((e) => toast(e.message));
}, 10000);
