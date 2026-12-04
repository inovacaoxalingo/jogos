/* =====================================================================
   Voz dos jogos Xalingo — falas gravadas com a Cleo (Google AI Studio)
   ---------------------------------------------------------------------
   Cada jogo chama XVoz.falar(texto, opções) no lugar da voz do aparelho.
   1. O texto inteiro tem áudio gravado?  -> toca esse áudio.
   2. Senão, quebra em partes (marcador ⁣ e depois frases) e toca
      as partes em sequência, se todas tiverem áudio.
   3. Se faltar alguma parte, chama opções.fallback() (a voz do aparelho)
      e anota a falta em window.__vozFaltas (aparece no console com ?debug=1).
   Áudios: voz/a/<arquivo>.mp3 · lista: voz/falas.json { chave: arquivo }
   ===================================================================== */
(function () {
  'use strict';
  const BASE = (() => { const s = document.currentScript && document.currentScript.src; return s ? s.replace(/voz\.js(\?.*)?$/, '') : '../voz/'; })();
  const DEBUG = /[?&]debug=1/.test(location.search);
  const SEP = '⁣';
  let MAPA = null, ctxProprio = null, fila = null, tok = 0;
  const cache = new Map();          // arquivo -> Promise<AudioBuffer>
  const brutos = new Map();         // arquivo -> Promise<ArrayBuffer>
  window.__vozFaltas = window.__vozFaltas || [];
  window.__vozTocadas = window.__vozTocadas || [];

  const pronto = fetch(BASE + 'falas.json', { cache: 'no-cache' }).then((r) => r.ok ? r.json() : {}).then((m) => { MAPA = m; return m; }).catch(() => { MAPA = {}; return MAPA; });

  const chave = (t) => String(t).normalize('NFC').toLowerCase().replace(/⁣/g, ' ').replace(/\s+/g, ' ').trim().replace(/[.!?…,:;]+$/u, '').trim();
  function partes(texto) {
    const t = String(texto).trim(); if (!t) return [];
    if (MAPA[chave(t)]) return [t];
    const out = [];
    for (const bloco of t.split(SEP)) {
      const b = bloco.trim(); if (!b) continue;
      if (MAPA[chave(b)]) { out.push(b); continue; }
      // frases: corta depois de . ! ? … seguidos de espaço; junta frases vizinhas
      // quando foram gravadas juntas (pega sempre o trecho gravado mais longo)
      const fr = (b.match(/[^.!?…]+[.!?…]+(?=\s|$)|[^.!?…]+$/gu) || [b]).map((f) => f.trim()).filter(Boolean);
      let i = 0;
      while (i < fr.length) {
        let j = fr.length;
        while (j > i + 1 && !MAPA[chave(fr.slice(i, j).join(' '))]) j--;
        out.push(fr.slice(i, j).join(' ')); i = j;
      }
    }
    return out;
  }
  function ctxDe(o) {
    let c = o && (typeof o.ctx === 'function' ? o.ctx() : o.ctx);
    if (!c) { if (!ctxProprio) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null; ctxProprio = new AC(); } c = ctxProprio; }
    if (c.state === 'suspended') { try { c.resume(); } catch (e) {} }
    return c;
  }
  function bruto(arq) {
    if (!brutos.has(arq)) brutos.set(arq, fetch(BASE + 'a/' + arq).then((r) => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }));
    return brutos.get(arq);
  }
  function buffer(c, arq) {
    if (!cache.has(arq)) cache.set(arq, bruto(arq).then((ab) => new Promise((ok, err) => c.decodeAudioData(ab.slice(0), ok, err))));
    return cache.get(arq);
  }
  function parar() {
    tok++;
    if (fila) { fila.forEach((s) => { try { s.stop(); } catch (e) {} }); fila = null; }
  }
  async function falar(texto, o) {
    o = o || {};
    parar(); const meu = tok;
    if (!MAPA) await pronto;
    if (meu !== tok) return true;
    const ps = partes(texto), arqs = ps.map((p) => MAPA[chave(p)]);
    if (!ps.length) return true;
    if (arqs.some((a) => !a)) {
      const falta = ps.filter((p, i) => !arqs[i]);
      window.__vozFaltas.push({ texto: String(texto).replace(/⁣/g, ''), falta });
      if (DEBUG) console.warn('[voz] sem áudio:', falta.join(' | '), '— texto:', texto);
      if (o.fallback) o.fallback(String(texto).replace(/⁣/g, ''));
      return false;
    }
    const c = ctxDe(o); if (!c) { if (o.fallback) o.fallback(texto); return false; }
    let bufs;
    try { bufs = await Promise.all(arqs.map((a) => buffer(c, a))); }
    catch (e) { if (DEBUG) console.warn('[voz] erro ao carregar', e); if (meu === tok && o.fallback) o.fallback(String(texto).replace(/⁣/g, '')); return false; }
    if (meu !== tok) return true;
    const vol = typeof o.vol === 'function' ? o.vol() : (o.vol == null ? 1 : o.vol);
    const g = c.createGain(); g.gain.value = Math.max(0, Math.min(1.2, vol)); g.connect(c.destination);
    let t = c.currentTime + 0.03; const fontes = [];
    bufs.forEach((b, i) => { const s = c.createBufferSource(); s.buffer = b; s.connect(g); s.start(t); t += b.duration + (i < bufs.length - 1 ? 0.06 : 0); fontes.push(s); });
    fila = fontes;
    window.__vozTocadas.push(arqs.join(' + '));
    if (o.onFim) fontes[fontes.length - 1].onended = () => { if (meu === tok) o.onFim(); };
    if (o.duck) { try { o.duck(t - c.currentTime); } catch (e) {} }
    return true;
  }
  /* baixa aos poucos os áudios de um jogo (lista voz/<jogo>.json), depois do primeiro toque */
  function preparar(jogo) {
    fetch(BASE + jogo + '.json').then((r) => r.ok ? r.json() : []).then((l) => {
      let i = 0; const prox = () => { if (i >= l.length) return; bruto(l[i++]).catch(() => {}).finally(() => setTimeout(prox, 30)); };
      prox(); prox();
    }).catch(() => {});
  }
  window.XVoz = { falar, parar, preparar, pronto, chave, partes: (t) => partes(t), get mapa() { return MAPA; }, SEP };
})();
