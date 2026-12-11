// Same equations as model/caffeine_model.py, plus theophylline.
(function (root) {
  const MW_CAF = 194.19, MW_DMX = 180.16, S = MW_DMX / MW_CAF, DT = 0.05;
  const F_PX = 0.80, F_TB = 0.11, F_TP = 0.037;
  const SCALE = 67 / 10.7;                      // in-vivo scaling (Elmenhorst 2012)
  const KI = { caf: 10.7, px: 10.7, tb: 105, tp: 6.77 };   // human A1 Ki, uM (tb: rat)
  const KI2 = { caf: 9.56, px: 9.56, tb: 250, tp: 1.71 };  // human A2A Ki, uM (tb: rat, '>250')
  const AVG = { CLc: .124, Vc: .70, CLp: .132, Vp: .59, CLt: .072, Vt: .75,
                kaC: 2, kaT: 1, kaD: 4, dose: 1, CLtp: .0558, Vtp: .44 };
  const PER_KG = ['CLc', 'Vc', 'CLp', 'Vp', 'CLt', 'Vt', 'CLtp', 'Vtp'];
  const KEYS = ['caf', 'px', 'tb', 'tp', 'gutCaf', 'gutTb', 'cafL', 'pxL', 'tbL', 'tpL', 'a1', 'a2a', 'ado', 'tol', 'net'];

  function scalePeople(raw, weight) {
    const p = {};
    for (const k in raw) p[k] = Float64Array.from(raw[k], v => PER_KG.includes(k) ? v * weight : v);
    return p;
  }
  function averagePerson(weight) {
    const raw = {};
    for (const k in AVG) raw[k] = [AVG[k]];
    return scalePeople(raw, weight);
  }
  function quantiles(a, tmp) {
    tmp.set(a); tmp.sort();
    const n = tmp.length;
    const q = f => { const i = f * (n - 1), l = Math.floor(i), h = Math.ceil(i); return tmp[l] + (tmp[h] - tmp[l]) * (i - l); };
    return [q(.05), q(.5), q(.95)];
  }

  // events: [{t: hours from start, kind: 'c'|'t'|'d'|'k', mg}]
  //   c = caffeine from cocoa, t = theobromine, k = caffeine drink (dose spread between people),
  //   d = caffeine from decaf (not spread)
  // opts: {hours, sample(h) -> bool, tauDays, opts.legacyPx, opts.theophylline}
  function simulate(p, events, opts) {
    const n = p.CLc.length, tau = (opts.tauDays || 2.5) * 24;
    const pxS = opts.legacyPx ? 1 : S;                  // legacyPx reproduces the old Python formula
    const fTp = opts.theophylline === false ? 0 : F_TP;
    const ev = events.slice().sort((a, b) => a.t - b.t);
    const z = () => new Float64Array(n);
    const gC = z(), gD = z(), gT = z(), ac = z(), ap = z(), at = z(), ax = z(), ad = z();
    const cur = {}; for (const k of KEYS) cur[k] = z();
    const tmp = z(), times = [], series = {};
    for (const k of KEYS) series[k] = { lo: [], mid: [], hi: [] };
    const steps = Math.round(opts.hours / DT);
    let i = 0;
    for (let s = 0; s <= steps; s++) {
      const h = s * DT;
      while (i < ev.length && ev[i].t < h + DT / 2) {
        const { kind, mg } = ev[i++];
        for (let j = 0; j < n; j++) {
          if (kind === 'c') gC[j] += mg * p.dose[j];
          else if (kind === 't') gT[j] += mg * p.dose[j];
          else if (kind === 'k') gD[j] += mg * p.dose[j];
          else gD[j] += mg;
        }
      }
      const take = !opts.sample || opts.sample(s);
      for (let j = 0; j < n; j++) {
        const C = ac[j] / p.Vc[j], P = ap[j] / p.Vp[j], T = at[j] / p.Vt[j], X = ax[j] / p.Vtp[j];
        const x = C / MW_CAF * 1000 / (KI.caf * SCALE) + P / MW_DMX * 1000 / (KI.px * SCALE)
                + T / MW_DMX * 1000 / (KI.tb * SCALE) + X / MW_DMX * 1000 / (KI.tp * SCALE);
        const a1 = x / (1 + x);
        const y = C / MW_CAF * 1000 / (KI2.caf * SCALE) + P / MW_DMX * 1000 / (KI2.px * SCALE)
                + T / MW_DMX * 1000 / (KI2.tb * SCALE) + X / MW_DMX * 1000 / (KI2.tp * SCALE);
        if (take) {
          cur.caf[j] = ac[j]; cur.px[j] = ap[j]; cur.tb[j] = at[j]; cur.tp[j] = ax[j];
          cur.gutCaf[j] = gC[j] + gD[j]; cur.gutTb[j] = gT[j];
          cur.cafL[j] = C; cur.pxL[j] = P; cur.tbL[j] = T; cur.tpL[j] = X;
          cur.a1[j] = a1 * 100; cur.a2a[j] = y / (1 + y) * 100; cur.ado[j] = (cur.a1[j] + cur.a2a[j]) / 2;  // combined: A1 and A2A, equal weight
          cur.tol[j] = ad[j] * 100;
          cur.net[j] = cur.a1[j] - cur.tol[j];   // net effect = A1 block - tolerance (as net_pct in caffeine_model.py)
        }
        const inC = p.kaC[j] * gC[j] + p.kaD[j] * gD[j];
        const el = p.CLc[j] / p.Vc[j] * ac[j];
        const inT = p.kaT[j] * gT[j];
        gC[j] -= p.kaC[j] * gC[j] * DT; gD[j] -= p.kaD[j] * gD[j] * DT; gT[j] -= inT * DT;
        ac[j] += (inC - el) * DT;
        ap[j] += (F_PX * pxS * el - p.CLp[j] / p.Vp[j] * ap[j]) * DT;
        at[j] += (inT + F_TB * S * el - p.CLt[j] / p.Vt[j] * at[j]) * DT;
        ax[j] += (fTp * S * el - p.CLtp[j] / p.Vtp[j] * ax[j]) * DT;
        ad[j] += (a1 - ad[j]) / tau * DT;
      }
      if (take) {
        times.push(h);
        for (const k of KEYS) {
          const [lo, mid, hi] = quantiles(cur[k], tmp);
          series[k].lo.push(lo); series[k].mid.push(mid); series[k].hi.push(hi);
        }
      }
    }
    return { times, series };
  }

  // Sleep reference: A1 block of an average person 4 h after 100 mg caffeine.
  function sleepReference(weight) {
    const r = simulate(averagePerson(weight), [{ t: 0, kind: 'd', mg: 100 }], { hours: 4, sample: s => s === 80 });
    return { a1: r.series.a1.mid[0], a2a: r.series.a2a.mid[0], ado: r.series.ado.mid[0] };
  }

  // One log entry -> dose events, sipped evenly (one sip every 5 min) over its duration.
  function entryEvents(e, startMs) {
    const t0 = (e.time - startMs) / 3600000, dur = Math.max(0, e.minutes || 0) / 60;
    const n = Math.max(1, Math.round(dur * 12)), out = [];
    for (let k = 0; k < n; k++) {
      const t = t0 + dur * k / n;
      if (e.caf > 0) out.push({ t, kind: e.type === 'cocoa' ? 'c' : e.type === 'decaf' ? 'd' : 'k', mg: e.caf / n });
      if (e.tb > 0) out.push({ t, kind: 't', mg: e.tb / n });
    }
    return out;
  }

  const api = { DT, simulate, scalePeople, averagePerson, sleepReference, entryEvents };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Model = api;
})(typeof self !== 'undefined' ? self : this);
