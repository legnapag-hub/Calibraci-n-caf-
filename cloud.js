// Afina · sincronización en la nube (Supabase)
// La app sigue funcionando sin internet: todo se guarda primero en el
// dispositivo y, con sesión iniciada y conexión, se sincroniza.
(() => {
  // ── Configuración ─────────────────────────────────────────────
  const SB_URL = 'https://ndvidhjzesnmkpkxdvlw.supabase.co';
  const SB_KEY = 'sb_publishable_x0tKxchc1jvgzzTknjgY3w_jcZ7FOR1'; // Clave pública (publishable). Nunca poner aquí la service_role.
  // ──────────────────────────────────────────────────────────────

  const K = { ids: 'cloud_ids', del: 'cloud_del', last: 'cloud_last' };
  const get = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch (e) { return d } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch (e) {} };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() :
    'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c == 'x' ? r : (r & 3 | 8)).toString(16) }));

  let sb = null, user = null, busy = false, quiet = false, msg = '', timer = null, email = '', sent = false;
  const nav = () => { const m = navigator.userAgent.match(/(HuaweiBrowser|SamsungBrowser|Chrome|Firefox|Version)\/([\d.]+)/); return m ? m[1] + ' ' + m[2].split('.')[0] : navigator.userAgent.slice(0, 60) };

  // Da id y fechas a las entradas que no las tienen y detecta las borradas
  function track() {
    const now = Date.now();
    LOG.forEach((e, i) => {
      if (!e.id) { e.id = uuid(); e.c = e.c || now - (LOG.length - i); e.u = now }
      if (!e.c) e.c = now; if (!e.u) e.u = e.c;
    });
    const cur = new Set(LOG.map(e => e.id)), prev = get(K.ids, []), del = get(K.del, []);
    prev.forEach(id => { if (!cur.has(id) && !del.includes(id)) del.push(id) });
    put(K.del, del); put(K.ids, [...cur]);
  }

  // Llamado por la app cada vez que guarda el registro
  window.onLogSave = () => {
    if (quiet) return;
    quiet = true; track(); sv('log', LOG); quiet = false;
    if (user) { clearTimeout(timer); timer = setTimeout(sync, 1500) }
  };

  const clean = e => { const d = Object.assign({}, e); delete d.ph; delete d.s; return d }; // las fotos se quedan en el dispositivo

  async function sync() {
    if (!sb || !user || busy || !navigator.onLine) return;
    busy = true; msg = 'Sincronizando…'; card();
    try {
      quiet = true; track(); quiet = false;
      // 1) Subir borrados
      const del = get(K.del, []);
      if (del.length) {
        const { error } = await sb.from('registros').upsert(
          del.map(id => ({ id, user_id: user.id, data: { id }, borrado: true })));
        if (error) throw error; put(K.del, []);
      }
      // 2) Subir lo nuevo o cambiado
      const pend = LOG.filter(e => !e.s || e.u > e.s);
      for (let i = 0; i < pend.length; i += 200) {
        const part = pend.slice(i, i + 200);
        const { error } = await sb.from('registros').upsert(part.map(e => ({
          id: e.id, user_id: user.id, data: clean(e),
          creado: new Date(e.c).toISOString(), borrado: false })));
        if (error) throw error;
        part.forEach(e => e.s = e.u);
      }
      // 3) Bajar lo que cambió en otros dispositivos
      // se pide con 2 min de solape: reprocesar una fila no cambia nada
      const last = get(K.last, null), since = last ? new Date(Date.parse(last) - 120000).toISOString() : '1970-01-01T00:00:00Z';
      let t0 = last;
      let rows = [], from = 0;
      for (;;) {
        const { data, error } = await sb.from('registros').select('id,data,actualizado,borrado')
          .eq('user_id', user.id).gt('actualizado', since).order('actualizado').range(from, from + 999);
        if (error) throw error; rows = rows.concat(data); if (data.length < 1000) break; from += 1000;
      }
      const byId = new Map(LOG.map(e => [e.id, e]));
      rows.forEach(r => {
        const loc = byId.get(r.id), ru = r.data.u || Date.parse(r.actualizado);
        if (!t0 || r.actualizado > t0) t0 = r.actualizado;
        if (r.borrado) { if (loc) byId.delete(r.id); return }
        if (!loc || ru > loc.u) byId.set(r.id, Object.assign({}, r.data, { ph: loc ? loc.ph : [], u: ru, s: ru }));
        else if (loc && !loc.s && ru == loc.u) loc.s = ru;
      });
      LOG = [...byId.values()].sort((a, b) => a.c - b.c);
      quiet = true; sv('log', LOG); put(K.ids, LOG.map(e => e.id)); quiet = false;
      if (t0) put(K.last, t0);
      msg = 'Sincronizado ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      if (!document.querySelector('#p-log').hidden) rlog(); else card();
    } catch (e) {
      quiet = false; msg = 'No se pudo sincronizar: ' + (e.message || e); card();
    } finally { busy = false }
  }

  // Tarjeta de cuenta dentro de Registro
  function card() {
    const p = document.querySelector('#p-log'); if (!p) return;
    let c = p.querySelector('#cloud'); if (!c) { c = document.createElement('div'); c.id = 'cloud'; p.querySelector('h2') ? p.querySelector('h2').after(c) : p.prepend(c) }
    c.style.cssText = 'border:1px solid var(--line);border-radius:12px;padding:12px;margin:0 0 12px';
    c.innerHTML = '';
    const h = document.createElement('b'); h.textContent = '☁️ Copia en la nube'; c.append(h);
    const note = t => { const x = document.createElement('p'); x.className = 'hint'; x.textContent = t; c.append(x); return x };
    const btn = (t, f, pri) => { const b = document.createElement('button'); b.textContent = t; b.onclick = f; if (pri) b.className = 'pri'; b.style.marginTop = '8px'; b.style.width = '100%'; c.append(b); return b };
    if (!SB_KEY) { note('La nube aún no está configurada.'); return }
    if (!sb) { note(navigator.onLine ? 'Cargando…' : 'Sin conexión: tus datos siguen guardados en este dispositivo.'); return }
    if (!user) {
      note('Inicia sesión para guardar tu registro en la nube y verlo en todos tus dispositivos.');
      const i = document.createElement('input'); i.type = 'email'; i.placeholder = 'tu@correo.com'; i.autocomplete = 'email'; i.style.width = '100%'; i.value = email; c.append(i);
      i.oninput = () => { email = i.value.trim() };
      btn(sent ? 'Reenviar correo de acceso' : 'Enviarme correo de acceso', async () => {
        email = i.value.trim(); if (!/^\S+@\S+\.\S+$/.test(email)) { toast('Escribe un correo válido'); return }
        msg = 'Enviando…'; card();
        const { error } = await sb.auth.signInWithOtp({ email: email, options: { emailRedirectTo: location.origin + location.pathname } });
        sent = !error;
        msg = error ? 'Error: ' + error.message : 'Te enviamos un correo. Abre el enlace en este mismo navegador, o escribe aquí el código que trae.'; card();
      }, !sent);
      if (sent) {
        const k = document.createElement('input'); k.inputMode = 'numeric'; k.autocomplete = 'one-time-code'; k.placeholder = 'Código del correo'; k.style.width = '100%'; k.style.marginTop = '8px'; c.append(k);
        btn('Entrar con el código', async () => {
          const t = k.value.replace(/\D/g, ''); if (t.length < 6) { toast('Escribe el código completo'); return }
          msg = 'Verificando…'; card();
          const { error } = await sb.auth.verifyOtp({ email: email, token: t, type: 'email' });
          msg = error ? 'Código no válido o vencido: ' + error.message : ''; if (!error) sent = false; card();
        }, true);
      }
    } else {
      note('Sesión: ' + user.email);
      btn('Sincronizar ahora', sync, true);
      btn('Cerrar sesión', async () => { await sb.auth.signOut(); user = null; msg = 'Sesión cerrada. Tus datos siguen en este dispositivo.'; card() });
    }
    if (msg) note(msg);
    if (/^(No se pudo|Error|Código)/.test(msg)) note('Navegador: ' + nav());
  }

  // Mostrar la tarjeta cada vez que se dibuja el Registro
  const _rlog = window.rlog;
  window.rlog = function () { _rlog.apply(this, arguments); card() };

  window.afinaSync = sync;
  addEventListener('online', () => { card(); sync() });
  addEventListener('offline', card);
  quiet = true; track(); sv('log', LOG); quiet = false;
  card();

  if (!SB_KEY) return;
  // Carga la librería como script clásico (compatible con navegadores antiguos)
  const SRC = ['https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.js',
               'https://unpkg.com/@supabase/supabase-js@2/dist/umd/supabase.js'];
  function load(n) {
    if (n >= SRC.length) { msg = 'No se pudo cargar la nube. Revisa la conexión y vuelve a abrir la app.'; card(); return }
    const t = document.createElement('script'); t.src = SRC[n]; t.async = true;
    t.onload = start; t.onerror = () => load(n + 1); document.head.appendChild(t);
  }
  function start() {
    try {
      sb = window.supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, detectSessionInUrl: true } });
    } catch (e) { msg = 'No se pudo iniciar la nube: ' + (e.message || e); card(); return }
    sb.auth.onAuthStateChange((ev, s) => {
      const was = user && user.id; user = s ? s.user : null;
      if (user && user.id !== was) { if (was) put(K.last, null); msg = ''; sent = false; sync() }
      card();
    });
    sb.auth.getSession().then(({ data }) => { user = data.session ? data.session.user : null; card(); if (user) sync() })
      .catch(e => { msg = 'Error de sesión: ' + (e.message || e); card() });
  }
  load(0);
})();
