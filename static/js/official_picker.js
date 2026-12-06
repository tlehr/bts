'use strict';
/* global btsTimerUpdates, btsUI */

// The native select remains the form value and keeps the existing role swaps.
// eslint-disable-next-line no-unused-vars -- Shared by the classic browser scripts.
var btsOfficialPicker = (() => {
 const instances = new Set();
 const setAttribute = (node, name, value) => { if (node.getAttribute(name) !== String(value)) node.setAttribute(name, String(value)); };
 function effectiveNow(tournament, wall = Date.now()) {
  const clock = tournament?.test_clock;
  if (clock?.mode === 'fixed' && Number.isFinite(Number(clock.fixed_ts))) return Number(clock.fixed_ts);
  return wall + (clock?.mode === 'offset' && Number.isFinite(Number(clock.offset_ms)) ? Number(clock.offset_ms) : 0);
 }
 function statuses(tournament) {
  const result = new Map(), byId = new Map(), courts = new Map((tournament.courts || []).map(court => [String(court._id), court]));
  const locations = new Map((tournament.locations || []).map(location => [String(location._id), location]));
  const courtId = values => values.find(value => value != null && value !== false && value !== '');
  for (const official of tournament.umpires || []) {
   const pauseUntil = Math.max(0, ...[official.umpire_pause, official.service_judge_pause].map(Number).filter(Number.isFinite));
   const status = { courtId: courtId([official.umpire_on_court, official.service_judge_on_court]), pauseUntil };
   result.set(official.name, status);if (official._id) byId.set(official._id, status);
  }
  for (const match of tournament.matches || []) {
   const setup = match.setup || {};
   if (!setup.now_on_court || !setup.court_id || setup.state === 'finished' || match.end_ts || setup.end_ts || typeof match.team1_won === 'boolean' || match.btp_winner || /^(walkover|retired|disqualified|no_match)/.test(match.score_status || match.btp_score_status || '')) continue;
   for (const official of [setup.umpire, setup.service_judge].filter(Boolean)) {
    const status = byId.get(official._id) || result.get(official.name) || { pauseUntil: 0 };
    status.courtId ||= setup.court_id;if (official.name) result.set(official.name, status);
   }
  }
  for (const status of result.values()) {
   const court = courts.get(String(status.courtId));
   status.courtNumber = status.courtId == null ? null : String(court?.num ?? String(status.courtId).split('_').at(-1));
   status.location = locations.get(String(court?.location_id))?.name || '';
  }
  return result;
 }
 function statusDetails({getTournament, courtTitle, pauseTitle}) {
  let cancelTick;
  const stopTick = () => {cancelTick?.();cancelTick = null;};
  function init(row) {
   const node = row.node, document = node.ownerDocument;
   const court = btsUI.icons.court(node,null);court.hidden = true;court.setAttribute('role', 'img');
   const pause = document.createElement('span');pause.className = 'ls-official-pause';pause.hidden = true;pause.setAttribute('role', 'img');pause.append(btsUI.icons.create('clock', document));node.append(pause);
   const pauseValue = document.createElement('span'), pauseText = document.createTextNode('');pauseValue.append(pauseText);pause.append(pauseValue);
   Object.assign(row, {court, pause, pauseText});
  }
  function tick(visible, hidden) {
   stopTick();if (hidden) return;
   const now = effectiveNow(getTournament());let next = Infinity;
   for (const row of visible) {
    if (!row.pause) continue;
    const remaining = row.pauseUntil - now, seconds = Math.max(0, Math.ceil(remaining / 1000));
    const show = row.courtNumber == null && seconds > 0;
    if (row.pause.hidden === show) row.pause.hidden = !show;
    if (!show) continue;
    const text = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    if (row.pauseText.nodeValue !== text) row.pauseText.nodeValue = text;
    const title = pauseTitle(text);setAttribute(row.pause, 'aria-label', title);setAttribute(row.pause, 'title', title);
    next = Math.min(next, remaining % 1000 || 1000);
   }
   if (next !== Infinity) cancelTick = typeof btsTimerUpdates !== 'undefined' ? btsTimerUpdates.schedule(() => tick(visible, false), next) : (() => {const timer = setTimeout(() => tick(visible, false), next);return () => clearTimeout(timer);})();
  }
  function refresh(items) {
   const tournament = getTournament(), details = statuses(tournament), now = effectiveNow(tournament);
   for (const row of items) {
    const status = row.value ? details.get(row.value) : null;
    row.courtNumber = status?.courtNumber;row.pauseUntil = status?.pauseUntil || 0;
    const hidden = row.courtNumber == null;if (row.court.hidden !== hidden) row.court.hidden = hidden;
    if (row.courtNumber != null) {
     if (row.court.textContent !== row.courtNumber) row.court.textContent = row.courtNumber;
     const title = courtTitle(row.courtNumber) + (status.location ? ' · ' + status.location : '');
     setAttribute(row.court, 'title', title);setAttribute(row.court, 'aria-label', title);
    }
    if ((row.courtNumber != null || row.pauseUntil <= now) && !row.pause.hidden) row.pause.hidden = true;
   }
  }
  return {init, refresh, tick, stop:stopTick};
 }
 function create(select, options) {
  const picker = new btsUI.Dropdown(select, {
   ...options, label:select.closest('label')?.querySelector('.match_edit_field_label')?.textContent,
   viewport:select.closest('.edit_match_container'), onDestroy:instance => instances.delete(instance),
   searchable:true, details:options.courtTitle ? statusDetails(options) : null,
   optionIcon:option => ({umpire:'umpire', service_judge:'serviceJudge'})[option.dataset.officialRole],
  });
  instances.add(picker);return picker;
 }
 function closeAll() {for (const picker of instances) picker.close();}
 function destroyAll() {for (const picker of instances) picker.destroy();}
 function refreshDetails() {for (const picker of instances) picker.refreshDetails();}
 function refreshOpen() {for (const picker of instances) picker.refreshSource();}
 return { create, closeAll, destroyAll, refreshDetails, refreshOpen, statuses, effectiveNow };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = btsOfficialPicker;
