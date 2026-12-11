importScripts('model.js', 'people.js');
// Runs the simulation off the screen thread.
onmessage = ({ data }) => {
  const { id, entries, settings, now } = data;
  const H = 3600000;
  const day0 = ms => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const used = entries.filter(e => e.time > now - 45 * 24 * H && e.time < now + 48 * H);
  const first = used.reduce((m, e) => Math.min(m, e.time), now);
  const start = day0(Math.min(first, now - 14 * 24 * H));
  const hours = (now - start) / H + 36;
  const events = used.flatMap(e => Model.entryEvents(e, start));
  const nowH = (now - start) / H;
  // every 6 min close to now, every hour further back
  const sample = s => { const h = s * Model.DT; return h > nowH - 48 ? s % 2 === 0 : s % 20 === 0; };
  const people = Model.scalePeople(PEOPLE[settings.speed], settings.weight);
  const res = Model.simulate(people, events, { hours, sample });
  postMessage({ id, start, times: res.times, series: res.series, sleepRef: Model.sleepReference(settings.weight) });
};
