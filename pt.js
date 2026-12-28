/* =====================================================================
   Sistema de Parecer Técnico Ambiental — camada online (Supabase)
   - Login (Supabase Auth, e-mail + senha)
   - Salvar / abrir / listar / excluir pareceres no banco
   - Fotos do Modelo I no Storage privado
   Nenhum dado de cadastro é guardado no navegador.
   ===================================================================== */
(function () {
  "use strict";

  const C = window.PT_CONFIG || {};
  const BUCKET = C.BUCKET || "parecer-fotos";
  const $ = (id) => document.getElementById(id);

  /* ---------- cliente Supabase ---------- */
  let sb = null;
  let initErr = "";
  if (!C.SUPABASE_URL || !C.SUPABASE_ANON_KEY || /SEU-PROJETO|SUA-CHAVE/i.test(C.SUPABASE_URL + C.SUPABASE_ANON_KEY)) {
    initErr = "O Supabase ainda não foi configurado. Edite o arquivo js/config.js com a URL e a chave pública (anon) do seu projeto.";
  } else if (!window.supabase || !window.supabase.createClient) {
    initErr = "Não foi possível carregar a biblioteca do Supabase.";
  } else {
    try {
      let store;
      if (C.SESSAO !== "memory") {
        try { store = window.sessionStorage; store.getItem("_"); } catch (e) { store = undefined; }
      }
      const mem = C.SESSAO === "memory" || !store;
      sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_ANON_KEY, {
        auth: {
          persistSession: !mem,
          storage: mem ? undefined : store,
          autoRefreshToken: true,
          detectSessionInUrl: false
        }
      });
    } catch (e) {
      initErr = "Configuração do Supabase inválida: " + (e && e.message ? e.message : e);
    }
  }

  /* ---------- estado ---------- */
  const AD = {};                                   // adaptadores dos formulários (1 e 2)
  const ST = { 1: blank(), 2: blank() };           // registro em edição de cada modelo
  const busy = {};
  function blank() { return { id: null, dirty: false, saved: null }; }

  const fmt = (iso) => iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "";
  const anyDirty = () => ST[1].dirty || ST[2].dirty;

  function errTxt(e) {
    const m = (e && (e.message || e.error_description)) || String(e || "");
    const c = e && e.code;
    if (/failed to fetch|networkerror|load failed|network request failed/i.test(m)) return "Sem conexão com o servidor. Verifique a internet e tente novamente.";
    if (/jwt expired|invalid jwt|not authenticated|refresh token|session/i.test(m) && !/row-level/i.test(m)) return "Sua sessão expirou. Entre novamente.";
    if (c === "PGRST205" || /schema cache|does not exist/i.test(m)) return "As tabelas ainda não existem no Supabase. Execute o arquivo supabase/setup.sql.";
    if (/bucket not found/i.test(m)) return "O bucket de fotos não existe. Execute o arquivo supabase/setup.sql.";
    if (c === "42501" || /row-level security|permission denied|not authorized/i.test(m)) return "Permissão negada pelo banco de dados. Entre novamente ou confira o setup.sql.";
    return m || "Erro desconhecido.";
  }

  /* ---------- avisos ---------- */
  let toastTimer;
  function toast(text, isErr) {
    let el = $("toast");
    if (!el) {
      el = document.createElement("div");
      el.id = "toast";
      el.setAttribute("role", "status");
      el.setAttribute("aria-live", "polite");
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.className = (isErr ? "e " : "") + "show";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), isErr ? 7000 : 4000);
  }

  function render(m) {
    const el = $("st" + m);
    if (!el) return;
    const s = ST[m];
    if (!s.id) { el.textContent = "Novo parecer — ainda não salvo"; el.className = "st dirty"; }
    else if (s.dirty) { el.textContent = "Salvo em " + fmt(s.saved) + " — há alterações não salvas"; el.className = "st dirty"; }
    else { el.textContent = "✔ Salvo no Supabase em " + fmt(s.saved); el.className = "st ok"; }
  }

  function setBtn(m, on) {
    const b = $("save" + m);
    if (!b) return;
    b.disabled = on;
    b.textContent = on ? "Salvando…" : "Salvar";
  }

  async function currentUserId() {
    const { data, error } = await sb.auth.getUser();      // valida o token no servidor
    if (error || !data || !data.user) throw new Error("Sua sessão expirou. Entre novamente.");
    return data.user.id;
  }

  /* ---------- fotos (Modelo I) ---------- */
  async function syncPhotos(m, parecerId, userId) {
    const A = AD[m];
    const P = A.photos();
    const { data: ex, error: e0 } = await sb.from("parecer_fotos").select("slot,path").eq("parecer_id", parecerId);
    if (e0) throw e0;
    const old = {};
    (ex || []).forEach((r) => { old[r.slot] = r; });

    const up = [], del = [], rm = [], errs = [];
    for (let i = 1; i <= 12; i++) {
      const p = P[i];
      const leg = A.legend(i);
      if (p) {
        if (!p.path) {
          const path = userId + "/" + parecerId + "/foto_" + i + ".jpg";
          const { error } = await sb.storage.from(BUCKET).upload(path, new Blob([p.buf], { type: "image/jpeg" }), {
            upsert: true, contentType: "image/jpeg", cacheControl: "3600"
          });
          if (error) { errs.push("foto " + i + ": " + errTxt(error)); continue; }
          p.path = path;
        }
        up.push({ parecer_id: parecerId, slot: i, path: p.path, legenda: leg, largura: p.w, altura: p.h });
      } else if (leg) {
        up.push({ parecer_id: parecerId, slot: i, path: null, legenda: leg, largura: null, altura: null });
        if (old[i] && old[i].path) rm.push(old[i].path);
      } else if (old[i]) {
        del.push(i);
        if (old[i].path) rm.push(old[i].path);
      }
    }
    if (up.length) {
      const { error } = await sb.from("parecer_fotos").upsert(up, { onConflict: "parecer_id,slot" });
      if (error) throw error;
    }
    if (del.length) {
      const { error } = await sb.from("parecer_fotos").delete().eq("parecer_id", parecerId).in("slot", del);
      if (error) throw error;
    }
    if (rm.length) { await sb.storage.from(BUCKET).remove(rm); }   // limpeza dos arquivos antigos
    if (errs.length) throw new Error("Os dados foram gravados, mas falhou o envio de " + errs.join("; "));
  }

  /* ---------- salvar ---------- */
  async function save(m, retried) {
    const A = AD[m];
    if (!A || busy[m]) return;
    if (!sb) { A.setMsg(initErr, 1); toast(initErr, 1); return; }

    const d = A.collect();
    const num = (d.numero_processo || "").trim();
    if (!num) {
      const el = $(A.idOf("numero_processo"));
      if (el) { el.classList.add("miss"); el.focus(); el.scrollIntoView({ block: "center" }); }
      const t = "Informe o Nº do processo para salvar.";
      A.setMsg(t, 1); toast(t, 1);
      return;
    }

    busy[m] = true; setBtn(m, true);
    A.setMsg("Salvando no Supabase…");
    const st = ST[m];
    try {
      const userId = await currentUserId();
      const nn = (k) => ((d[k] || "").trim() || null);
      const payload = {
        modelo: m, numero_processo: num,
        requerente_nome: nn("requerente_nome"), municipio: nn("municipio"), objeto_parecer: nn("objeto_parecer"),
        dados: d
      };
      const q = st.id
        ? sb.from("pareceres").update(payload).eq("id", st.id).select("id,updated_at").single()
        : sb.from("pareceres").insert(payload).select("id,updated_at").single();
      const { data: row, error } = await q;
      if (error) {
        if (st.id && error.code === "PGRST116" && !retried) {
          // o registro foi excluído em outro dispositivo: grava de novo como novo parecer
          st.id = null;
          if (A.photos) { const P = A.photos(); Object.keys(P).forEach((k) => { delete P[k].path; }); }
          busy[m] = false;
          return save(m, true);
        }
        throw error;
      }
      st.id = row.id; st.saved = row.updated_at;
      if (A.photos) await syncPhotos(m, row.id, userId);
      st.dirty = false;
      render(m);
      const ok = "✔ Parecer salvo com sucesso no Supabase (" + fmt(row.updated_at) + ").";
      A.setMsg(ok); toast(ok);
    } catch (e) {
      render(m);
      const t = "Não foi possível salvar: " + errTxt(e);
      A.setMsg(t, 1); toast(t, 1);
    } finally {
      busy[m] = false; setBtn(m, false);
    }
  }

  /* ---------- abrir ---------- */
  async function openRecord(m, id) {
    const A = AD[m];
    const { data: row, error } = await sb.from("pareceres").select("id,dados,updated_at").eq("id", id).single();
    if (error) throw error;
    const { data: fotos, error: ef } = await sb.from("parecer_fotos").select("slot,path,legenda,largura,altura").eq("parecer_id", id).order("slot");
    if (ef) throw ef;

    A.reset();
    A.fill(row.dados || {});
    let falhas = 0;
    if (A.photos) {
      await Promise.all((fotos || []).map(async (f) => {
        A.setLegend(f.slot, f.legenda || "");
        if (!f.path) return;
        try {
          const { data: blob, error: eb } = await sb.storage.from(BUCKET).download(f.path);
          if (eb) throw eb;
          const buf = await blob.arrayBuffer();
          let w = f.largura, h = f.altura;
          if (!w || !h) { const bm = await createImageBitmap(blob); w = bm.width; h = bm.height; }
          A.setPhoto(f.slot, { buf, w, h, url: URL.createObjectURL(blob), path: f.path });
        } catch (e) { falhas++; }
      }));
    }
    ST[m] = { id: row.id, dirty: false, saved: row.updated_at };
    render(m);
    return falhas;
  }

  /* ---------- excluir ---------- */
  async function removeRecord(m, id) {
    const { data: f } = await sb.from("parecer_fotos").select("path").eq("parecer_id", id);
    const paths = (f || []).map((x) => x.path).filter(Boolean);
    const { data: gone, error } = await sb.from("pareceres").delete().eq("id", id).select("id");
    if (error) throw error;
    if (!gone || !gone.length) throw new Error("O parecer não foi encontrado (talvez já tenha sido excluído).");
    if (paths.length) { try { await sb.storage.from(BUCKET).remove(paths); } catch (e) { /* órfãos não afetam o uso */ } }
    if (ST[m].id === id) {
      // o formulário continua na tela, mas agora é um parecer novo e não salvo
      ST[m] = { id: null, dirty: true, saved: null };
      const A = AD[m];
      if (A.photos) { const P = A.photos(); Object.keys(P).forEach((k) => { delete P[k].path; }); }
      render(m);
    }
  }

  /* ---------- lista de pareceres salvos ---------- */
  let dlgModel = 1, qTimer;
  function ensureDialog() {
    let d = $("ptDlg");
    if (d) return d;
    d = document.createElement("dialog");
    d.id = "ptDlg";
    d.innerHTML =
      '<div class="in"><div class="dh"><h2 id="ptDlgT"></h2><button class="s" type="button" id="ptClose">Fechar</button></div>' +
      '<input type="search" id="ptQ" placeholder="Buscar por nº do processo, requerente ou município" autocomplete="off">' +
      '<p class="hint" id="ptInfo"></p><ul id="ptList"></ul></div>';
    document.body.appendChild(d);
    $("ptClose").onclick = () => d.close();
    $("ptQ").addEventListener("input", () => { clearTimeout(qTimer); qTimer = setTimeout(() => loadList(), 300); });
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
    return d;
  }

  async function loadList() {
    const m = dlgModel, ul = $("ptList"), info = $("ptInfo");
    ul.textContent = "";
    info.textContent = "Carregando…";
    try {
      let q = sb.from("pareceres")
        .select("id,numero_processo,requerente_nome,municipio,objeto_parecer,updated_at")
        .eq("modelo", m).order("updated_at", { ascending: false }).limit(100);
      const t = ($("ptQ").value || "").replace(/[%,()*\\"'.:]/g, " ").trim();
      if (t) q = q.or("numero_processo.ilike.%" + t + "%,requerente_nome.ilike.%" + t + "%,municipio.ilike.%" + t + "%");
      const { data, error } = await q;
      if (error) throw error;
      info.textContent = data.length
        ? data.length + (data.length === 100 ? "+ " : " ") + "parecer(es) — mais recentes primeiro."
        : (t ? "Nenhum parecer encontrado para essa busca." : "Nenhum parecer salvo ainda neste modelo.");
      data.forEach((r) => {
        const li = document.createElement("li");
        const it = document.createElement("div"); it.className = "it";
        const b = document.createElement("b"); b.textContent = "Processo " + r.numero_processo;
        const s = document.createElement("span"); s.textContent = [r.requerente_nome, r.municipio].filter(Boolean).join(" · ") || "—";
        const sm = document.createElement("small"); sm.textContent = "Atualizado em " + fmt(r.updated_at);
        it.append(b, s, sm);
        const ia = document.createElement("div"); ia.className = "ia";
        const bo = document.createElement("button"); bo.type = "button"; bo.className = "s"; bo.textContent = "Abrir";
        const bd = document.createElement("button"); bd.type = "button"; bd.className = "s del"; bd.textContent = "Excluir";
        bo.onclick = async () => {
          if (ST[m].dirty && !confirm("Há alterações não salvas neste formulário. Abrir outro parecer e descartá-las?")) return;
          bo.disabled = true; bo.textContent = "Abrindo…";
          try {
            const falhas = await openRecord(m, r.id);
            $("ptDlg").close();
            const t2 = falhas ? "Parecer aberto, mas " + falhas + " foto(s) não puderam ser carregadas." : "Parecer aberto. Você pode editar e salvar de novo.";
            AD[m].setMsg(t2, !!falhas); toast(t2, !!falhas);
            window.scrollTo(0, 0);
          } catch (e) { bo.disabled = false; bo.textContent = "Abrir"; info.textContent = "Erro ao abrir: " + errTxt(e); }
        };
        bd.onclick = async () => {
          if (!confirm("Excluir DEFINITIVAMENTE o parecer do processo " + r.numero_processo + "? Essa ação não pode ser desfeita.")) return;
          bd.disabled = true; bd.textContent = "Excluindo…";
          try { await removeRecord(m, r.id); toast("Parecer excluído."); loadList(); }
          catch (e) { bd.disabled = false; bd.textContent = "Excluir"; info.textContent = "Erro ao excluir: " + errTxt(e); }
        };
        ia.append(bo, bd);
        li.append(it, ia);
        ul.appendChild(li);
      });
    } catch (e) {
      info.textContent = "Não foi possível carregar a lista: " + errTxt(e);
    }
  }

  function showList(m) {
    if (!sb) { toast(initErr, 1); return; }
    dlgModel = m;
    const d = ensureDialog();
    $("ptDlgT").textContent = "Pareceres salvos — Modelo " + (m === 1 ? "I" : "II");
    $("ptQ").value = "";
    if (!d.open) d.showModal();
    loadList();
  }

  /* ---------- API usada pelos formulários ---------- */
  window.PT = {
    register(m, adapter) { AD[m] = adapter; render(m); },
    dirty(m) { ST[m].dirty = true; render(m); },
    isDirty(m) { return ST[m].dirty; },
    detach(m) { ST[m] = blank(); render(m); }
  };

  /* ---------- botões Salvar / Pareceres salvos ---------- */
  [1, 2].forEach((m) => {
    const s = $("save" + m), l = $("lst" + m);
    if (s) s.onclick = () => save(m);
    if (l) l.onclick = () => showList(m);
  });
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "s" && !$("app").hidden) {
      e.preventDefault();
      save($("panel2").hidden ? 1 : 2);
    }
  });
  window.addEventListener("beforeunload", (e) => {
    if (anyDirty()) { e.preventDefault(); e.returnValue = ""; }
  });

  /* ---------- login (Supabase Auth) ---------- */
  const SCR = ["scrWelcome", "scrLogin"];
  let activeUid = null;
  function go(id, focusId) {
    SCR.forEach((s) => { $(s).hidden = s !== id; });
    $("gate").scrollTop = 0;
    if (id === "scrLogin" && initErr) $("lgErr").textContent = initErr;
    if (focusId) setTimeout(() => $(focusId).focus(), 50);
  }
  function enter(user) {
    activeUid = user.id;
    $("gate").hidden = true;
    $("app").hidden = false;
    $("userChip").textContent = user.email || "";
    window.scrollTo(0, 0);
  }
  async function leave() {
    if (anyDirty() && !confirm("Há alterações não salvas. Sair mesmo assim?")) return;
    anyDirtyOff();
    try { if (sb) await sb.auth.signOut(); } catch (e) { /* ignora */ }
    location.reload();                         // limpa toda a memória da página
  }
  function anyDirtyOff() { ST[1].dirty = false; ST[2].dirty = false; }

  $("btnContinue").onclick = () => go("scrLogin", "lgUser");
  $("lnkBack").onclick = () => go("scrWelcome");
  $("btnEye").onclick = () => {
    const i = $("lgPass"), on = i.type === "password";
    i.type = on ? "text" : "password";
    $("btnEye").classList.toggle("on", on);
    $("btnEye").setAttribute("aria-pressed", on);
    $("btnEye").setAttribute("aria-label", on ? "Ocultar senha" : "Mostrar senha");
  };
  $("btnLogout").onclick = leave;

  $("fLogin").onsubmit = async (e) => {
    e.preventDefault();
    const err = $("lgErr"), btn = $("btnEnter");
    const email = $("lgUser").value.trim(), pass = $("lgPass").value;
    if (!sb) { err.textContent = initErr; return; }
    if (!email || !pass) { err.textContent = "Informe e-mail e senha."; return; }
    btn.disabled = true; btn.textContent = "Entrando…"; err.textContent = "";
    try {
      const { data, error } = await sb.auth.signInWithPassword({ email, password: pass });
      if (error) {
        err.textContent = (error.status === 400 || /invalid login|credentials/i.test(error.message))
          ? "E-mail ou senha incorretos." : errTxt(error);
        $("lgPass").value = ""; $("lgPass").focus();
        return;
      }
      $("lgPass").value = "";
      if (activeUid && activeUid !== data.user.id) { location.reload(); return; }   // outro usuário: começa limpo
      enter(data.user);
    } catch (x) {
      err.textContent = errTxt(x);
    } finally {
      btn.disabled = false; btn.textContent = "Entrar";
    }
  };

  if (sb) {
    sb.auth.getSession().then(({ data }) => { if (data && data.session) enter(data.session.user); });
    sb.auth.onAuthStateChange((ev) => {
      if (ev === "SIGNED_OUT" && !$("app").hidden) {
        $("app").hidden = true; $("gate").hidden = false;
        go("scrLogin", "lgPass");
        $("lgErr").textContent = "Sua sessão terminou. Entre novamente para continuar (o que você digitou foi mantido na tela).";
      }
    });
  }
})();
