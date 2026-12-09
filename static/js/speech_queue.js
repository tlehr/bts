/* global btsUI */
/* exported createSpeechQueue */
/* global createSpeechInventory */
'use strict';

function describeSpeechFailures(item, now = Date.now()) {
    const info = item.diagnostics;
    if (!info || !info.failure_count && !info.transport_count) return null;
    const reasons = {
        long_internal_pause: 'Pause innerhalb der Aufnahme zu lang', silent_audio: 'Aufnahme enthält keine hörbare Sprache',
        word_anchor_missing: 'Wortgrenze für den Schnitt nicht zuverlässig erkannt',
        word_times_inconsistent: 'Erkannte Wortzeiten passen nicht zur Schnittgrenze',
        cut_inside_speech: 'Kein sicherer Schnitt außerhalb der gesprochenen Silbe',
        cut_inside_word: 'Schnitt würde ein Wort abschneiden', empty_excerpt: 'Der Ausschnitt wäre leer',
        silent_excerpt: 'Der ausgeschnittene Teil enthält keine hörbare Sprache', source_text_mismatch: 'Text passt nicht zur Quellaufnahme',
        team_anchors_missing: 'Die Kontextwörter „spielt jetzt gegen“ wurden nicht sicher erkannt',
        discipline_prefix_unconfirmed: 'Der Anfang nach „Im“ wurde nicht sicher erkannt',
        engine_timeout: 'Sprachmodell hat die Zeitgrenze überschritten', worker_exited: 'Sprachmodell wurde unerwartet beendet',
        invalid_audio: 'Das Sprachmodell hat ungültige Audiodaten geliefert', file_access_failed: 'Datei konnte nicht gelesen oder gespeichert werden',
        sentence_boundary_unconfirmed: 'Satzgrenze für die Pausenbearbeitung nicht sicher erkannt',
        connection_failed: 'Sprachserver nicht erreichbar oder Verbindung abgebrochen',
        recognition_disagrees: 'Zwei Erkennungsläufe widersprechen sich an der Schnittstelle',
        connector_unconfirmed: 'Das Verbindungswort an der Schnittgrenze wurde nicht sicher erkannt',
        context_suffix_unconfirmed: 'Die Wörter hinter dem gewünschten Ausschnitt wurden nicht sicher erkannt',
        age_class_unconfirmed: 'Die Altersklasse wurde vor dem Kontextende nicht vollständig erkannt',
        no_quiet_cut: 'Keine ausreichend ruhige Stelle für einen sicheren Schnitt gefunden',
    };
    const codes = { alignment_failed: 'Keine zuverlässige Schnittgrenze gefunden', generation_failed: 'Spracherzeugung fehlgeschlagen',
        source_quality_failed: 'Aufnahme hat die Qualitätsprüfung nicht bestanden',
        playback_processing_failed: 'Aufbereitung für die Wiedergabe fehlgeschlagen', cache_full: 'Sprachserver-Cache ist voll',
        configuration_changed: 'Sprachserver-Einstellungen haben sich geändert', audio_unavailable: 'Quellaufnahme nicht mehr verfügbar',
        unauthorized: 'API-Schlüssel wurde vom Sprachserver abgewiesen', speech_unavailable: 'Sprachserver derzeit nicht erreichbar',
        audio_failed: 'Audiodatei konnte nicht geladen oder gespeichert werden' };
    const stage = { source_quality: 'Qualitätsprüfung', synthesis: 'Sprachaufnahme', excerpt: 'Ausschneiden', processing: 'Aufbereitung', transport: 'Verbindung' };
    const events = info.recent_failures || [], last = events.at(-1);
    const explain = event => reasons[event.reason] || codes[event.code] || 'Verarbeitung fehlgeschlagen';
    const summary = [info.failure_count ? info.failure_count + (info.failure_count === 1 ? ' Fehlversuch' : ' Fehlversuche · wiederholt') : '',
        info.transport_count ? info.transport_count + (info.transport_count === 1 ? ' Verbindungs-/Abruffehler' : ' Verbindungs-/Abruffehler · wiederholt') : '']
        .filter(Boolean).join(' · ') + (item.status === 'completed' ? ' · inzwischen fertig' : '');
    let next = item.status === 'completed' ? 'Erfolgreich abgeschlossen.' : item.terminal_failure ? 'Keine weiteren automatischen Versuche.' :
        item.fallback_stage === 'name' ? 'Nächster Schritt: vollständigen Namen einzeln aufnehmen.' :
        item.fallback_stage === 'context' ? 'Nächster Schritt: neue Kontextaufnahme mit anderem Zufallswert.' :
        item.retry_at > now ? 'Erneuter Versuch ab ' + new Date(item.retry_at).toLocaleTimeString('de-DE') + '.' :
        'BTS führt den Auftrag in der Warteschlange weiter.';
    const details = [...events].reverse().map(event => {
        const pauses = (event.pauses || []).map(p => 'Pause ' + Math.round(p.duration_ms) + ' ms bei ' +
            (p.start_ms / 1000).toLocaleString('de-DE', { maximumFractionDigits: 2 }) + ' s (Grenze ' + Math.round(p.limit_ms) + ' ms)').join('; ');
        return new Date(event.created_at * 1000).toLocaleString('de-DE') + ' · ' + (stage[event.stage] || 'Verarbeitung') + ': ' + explain(event) +
            (event.seed != null ? ' · Seed ' + event.seed : '') + (pauses ? ' · ' + pauses : '') +
            (event.legacy ? ' · älterer Eintrag ohne genauere Messwerte' : '') + ' [' + event.code + ']';
    });
    return { summary, reason: last ? explain(last) : 'Fehlerdetails werden vom Sprachserver nachgeladen.', next, details };
}

function createSpeechQueue({ root, service, onSnapshot = () => {} }) {
    const document = root.ownerDocument;
    const window = document.defaultView;
    const rows = new Map();
    const recordings = new Map();
    const coverage_rows = new Map();
    const bar_segments = new WeakMap();
    const coverage_states = [
        ['stock', 'Übriger Vorrat im Cache'], ['tournament_stock', 'Vorrat im Cache · dieses Turnier'],
        ['prepared', 'Vorsorglich erzeugt · diese Sitzung'],
        ['cached', 'Benötigt · aus Cache'], ['generated', 'Benötigt · neu erzeugt'],
        ['ordered', 'Beauftragt'], ['potential', 'Noch ohne Auftrag'],
    ];
    const filter_storage_key = 'bts_speech_inventory_hidden_states';
    const hidden_states = new Set();
    try {
        const saved = JSON.parse(window.localStorage.getItem(filter_storage_key));
        if (Array.isArray(saved)) for (const [state] of coverage_states) if (saved.includes(state)) hidden_states.add(state);
    } catch (_) { /* Display filters also work without browser storage. */ }
    const visibleStates = () => coverage_states.map(([state]) => state).filter(state => !hidden_states.has(state));
    let coverage_snapshot = null;
    let next_recording = 1;
    const priorities = { high: 'Hoch · aktueller Aufruf', normal: 'Normal · benötigt', low: 'Niedrig · angeforderter Text',
        idle: 'Nur bei Leerlauf · mögliche spätere Ansage', spare: 'Andere Stimme · letzter Vorrat' };
    const operation = item => item.operation || (['source', 'text'].includes(item.kind || 'text') ? 'synthesis' :
        item.kind === 'game' ? 'processing' : 'excerpt');
    const operation_labels = { synthesis: 'Sprachaufnahme erzeugen', excerpt: 'Aus Aufnahme ausschneiden', processing: 'Aufnahme aufbereiten' };
    const partLabel = item => ({ field_start: 'Feldanfang', field_end: 'Feldende', game: 'Spielblock', team: 'Team',
        prep_prefix: 'Vorbereitungspräfix', board_long: 'Klapptafel-Aufruf', hall: 'Hallenzusatz' })[item.kind] ||
        (item.excerpt_position === 'start' ? 'Anfang' : item.excerpt_position === 'end' ? 'Ende' : 'Ausschnitt');
    function recordingLabel(key) {
        if (!recordings.has(key)) recordings.set(key, 'Aufnahme A' + next_recording++);
        return recordings.get(key);
    }
    let running = null, stopped = false, playing = false, available = false, version;
    let refresh_timer = null, refresh_again = false, last_refresh = -Infinity;
    function element(parent, tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text) node.textContent = text;
        parent.appendChild(node);
        return node;
    }
    const explanation = btsUI.disclosure(root,'','panel');
    element(explanation, 'summary', '', 'Wie werden Aufnahmen vorbereitet?');
    element(explanation, 'p', 'speech_queue_help',
        'Vollständige Sprachaufnahmen werden einmal erzeugt und wiederverwendet. Ausschnitte und Aufbereitung verwenden diese Aufnahmen. ' +
        'BTS setzt die fertigen Bausteine beim Aufruf zusammen. ' +
        'Fehlerhinweise und Fehlversuche werden nur seit dem letzten BTS-Start angezeigt.');
    element(explanation, 'p', 'speech_queue_help',
        'Laufende und in Vorbereitung gerufene Spiele werden beim Aufruf mit allen möglichen Ansagen als benötigt aufgenommen. ' +
        'Laufende Spiele folgen ihrer Aufrufzeit, vorbereitete Spiele der Zeit ihres Vorbereitungsaufrufs – jeweils älteste zuerst. ' +
        'Die Liste zeigt diesen Bedarf und begonnene Leerlauf-Vorbereitung dieses Turniers. ' +
        'Zusätzliche mögliche Ansagen werden nur vorbereitet, wenn alle regulären Aufträge erledigt sind. ' +
        'Nicht mehr benötigte Aufträge entfallen; fertige Aufnahmen bleiben gespeichert. ' +
        'Laufender Auftrag zuerst; fertige stehen unten. Nummern links zeigen die Reihenfolge. A-Nummern verknüpfen Bausteine mit ihrer Aufnahme.');
    const summary = element(root, 'p', 'speech_queue_summary', 'Warteschlange wird geladen …');
    summary.setAttribute('aria-live', 'polite');
    const breakdown = element(root, 'div', 'speech_queue_breakdown');
    breakdown.hidden = true;
    const synthesis_counts = element(breakdown, 'p', 'speech_queue_synthesis_counts');
    const processing_counts = element(breakdown, 'p', 'speech_queue_processing_counts');
    const progress_container = element(root, 'div', 'speech_queue_progress_container');
    progress_container.hidden = true;
    element(progress_container, 'strong', 'speech_coverage_title');
    const progress = element(progress_container, 'div', 'speech_queue_progress speech_coverage_bar');
    const progress_counts = element(progress_container, 'div', 'speech_coverage_counts');
    const progress_failure = element(progress_container, 'div', 'speech_coverage_failure');
    const progress_label = element(progress_container, 'div', 'speech_queue_progress_label');
    const coverage_legend = element(progress_container, 'div', 'speech_coverage_legend');
    coverage_legend.setAttribute('role', 'group');
    coverage_legend.setAttribute('aria-label', 'Sichtbare Statuskategorien in Balken und Listen');
    for (const [state, label] of coverage_states) {
        const checkbox = btsUI.native.checkbox(coverage_legend, {label, checked:!hidden_states.has(state)});
        const item = checkbox.parentElement;
        checkbox.value = state;
        item.dataset.disabled = String(!checkbox.checked);
        checkbox.addEventListener('change', () => {
            if (checkbox.checked) hidden_states.delete(state); else hidden_states.add(state);
            item.dataset.disabled = String(!checkbox.checked);
            try { window.localStorage.setItem(filter_storage_key, JSON.stringify([...hidden_states])); }
            catch (_) { /* Keep the current selection when storage is unavailable. */ }
            inventoryView?.filtersChanged();
            if (coverage_snapshot) paintCoverage(...coverage_snapshot);
        });
        const swatch = element(item, 'span', 'speech_coverage_swatch');
        swatch.dataset.coverageState = state;
        swatch.setAttribute('aria-hidden', 'true');
        checkbox.after(swatch);
    }
    const cache_status = element(root, 'p', 'speech_queue_cache_status speech_queue_help');
    cache_status.hidden = true;
    const coverage_details = element(root, 'div', 'speech_coverage_details');
    coverage_details.hidden = true;
    element(coverage_details, 'h3', '', 'Bausteine und vollständige Durchsagen');
    element(coverage_details, 'p', 'speech_queue_help', 'Bausteine werden wiederverwendet; Durchsagen zeigen die vollständige Zusammensetzung. ' +
        'Ein Klick auf einen Balkenabschnitt filtert die gemeinsame Liste nach Kategorie und Status. Die Überschrift zeigt alle Einträge der Kategorie.');
    element(coverage_details, 'p', 'speech_queue_help', 'Über die Häkchen in der Farblegende lassen sich Statuskategorien für alle Balken und Listen ausblenden.');
    element(coverage_details, 'p', 'speech_queue_help', 'Der Vorrat für dieses Turnier umfasst passende Bausteine aller Turnierspiele, auch bereits gespielter.');
    const coverage_list = element(coverage_details, 'div', 'speech_coverage_list');
    const jobs = btsUI.disclosure(root,'speech_queue_jobs');
    element(jobs, 'summary', '', 'Aufträge an den Sprachserver · Erzeugung und Verarbeitung');
    const list = element(jobs, 'ol', 'speech_queue_list');
    list.dataset.btsUi = 'scroll-list';list.dataset.variant = 'ordered';
    list.setAttribute('aria-label', 'Sprachaufnahmen und Verarbeitung in Abarbeitungsreihenfolge');
    const feedback = element(root, 'p', 'speech_queue_feedback');
    feedback.setAttribute('aria-live', 'polite');

    function paintBar(bar, counts, label, caption, failure) {
        counts = { tournament_stock: 0, prepared: 0, ...counts };
        const visible = coverage_states.filter(([state]) => !hidden_states.has(state));
        const visible_total = visible.reduce((sum, [state]) => sum + counts[state], 0);
        const signature = JSON.stringify({ ...counts, hidden_states: [...hidden_states] });
        if (bar.dataset.signature === signature) return;
        bar.dataset.signature = signature;
        let segments = bar_segments.get(bar);
        if (!segments) {
            segments = new Map();
            for (const [state] of coverage_states) {
                const segment = element(bar, 'span', 'speech_coverage_segment');
                segment.dataset.coverageState = state;
                segment.setAttribute('aria-hidden', 'true');
                segments.set(state, segment);
            }
            bar_segments.set(bar, segments);
        }
        const detail = visible.map(([state, text]) => text + ': ' + counts[state]).join(' · ');
        bar.setAttribute('role', bar.dataset.inventoryKind ? 'group' : 'img');
        bar.setAttribute('aria-label', label + ' · ' + detail);
        bar.dataset.ready = counts.cached + counts.generated;
        bar.dataset.needed = counts.cached + counts.generated + counts.ordered;
        for (const [state, text] of coverage_states) {
            const segment = segments.get(state);
            segment.hidden = hidden_states.has(state) || !counts[state];
            segment.style.width = (segment.hidden ? 0 : counts[state] * 100 / (visible_total || 1)) + '%';
            segment.title = text + ': ' + counts[state];
        }
        caption.textContent = !visible.length ? 'Keine Statuskategorie ausgewählt.' : counts.total ? detail : 'Noch keine Bausteine oder Personen bekannt.';
        failure.hidden = !counts.failed;
        failure.textContent = counts.failed ? counts.failed + ' beauftragte Bausteine fehlgeschlagen' : '';
    }

    let inventoryView;
    let previousItems = new Map();
    function paintCoverage(coverage, fallback, items) {
        coverage_snapshot = [coverage, fallback, items];
        const total = coverage?.components?.total || coverage?.total || fallback;
        const progress_title = progress_container.querySelector('.speech_coverage_title');
        progress_title.textContent = coverage?.components ? 'Gesamt · Bausteine' : coverage ? 'Gesamt · eindeutige Bausteine und Potenzial' : 'Aktuelle Aufträge';
        paintBar(progress, total, progress_title.textContent, progress_counts, progress_failure);
        const ready = total.cached + total.generated, needed = ready + total.ordered;
        progress_label.textContent = coverage?.verifying ? 'Gespeicherter Bestand wird geprüft …' :
            'Aktuell benötigt: ' + ready + ' von ' + needed + ' Bausteinen bereit' + (needed ? ' · ' + Math.floor(ready * 100 / needed) + ' %' : '');
        progress_container.hidden = !total.total;
        coverage_details.hidden = !coverage;
        if (!coverage) return;
        if (coverage?.components && coverage?.announcements) {
            if (!inventoryView) inventoryView = createSpeechInventory({ root: coverage_list, service, progress: progress_container,
                paintBar, describeFailures: describeSpeechFailures, getStates: visibleStates, filterLabels: Object.fromEntries(coverage_states) });
            const changed = new Set();
            const next = new Map(items.map(item => [item.key, JSON.stringify([item.status, item.retry_at,
                item.diagnostics?.failure_count, item.diagnostics?.transport_count, item.fallback_stage])]));
            for (const [key, value] of next) if (previousItems.get(key) !== value) changed.add(key);
            for (const key of previousItems.keys()) if (!next.has(key)) changed.add(key);
            previousItems = next;
            inventoryView.render(coverage, version, changed);
            for (const row of coverage_rows.values()) row.node.hidden = true;
            return;
        }
        inventoryView?.hide();
        root.insertBefore(progress_container, cache_status);
        const used = new Set();
        for (const group of coverage.groups) {
            used.add(group.id);
            let row = coverage_rows.get(group.id);
            if (!row) {
                const node = element(coverage_list, 'div', 'speech_coverage_row');
                node.dataset.coverageGroup = group.id;
                const title = element(node, 'strong', 'speech_coverage_title');
                const bar = element(node, 'div', 'speech_coverage_bar');
                const counts = element(node, 'div', 'speech_coverage_counts');
                const failure = element(node, 'div', 'speech_coverage_failure');
                row = { node, title, bar, counts, failure };
                coverage_rows.set(group.id, row);
            }
            row.node.hidden = false;
            row.title.textContent = group.id === 'other' ? group.label : group.id + ' · ' + group.label;
            paintBar(row.bar, group, row.title.textContent, row.counts, row.failure);
        }
        for (const [id, row] of coverage_rows) if (!used.has(id)) { row.node.remove(); coverage_rows.delete(id); }
    }

    function buttons() {
        for (const row of rows.values()) {
            row.button.disabled = !available || playing || row.item.status !== 'completed' || !row.item.audio_url;
        }
    }

    function status(item, source) {
        const type = operation(item);
        if (item.current) return item.status === 'processing' ? {
            synthesis: 'Sprachaufnahme wird erzeugt', excerpt: 'Wird ausgeschnitten', processing: 'Wird aufbereitet',
        }[type] :
            item.status === 'queued' ? 'Beim Sprachserver' : 'Wird übermittelt / geprüft';
        if (item.status === 'completed') return 'Fertig';
        if (item.status === 'failed') return item.terminal_failure ? 'Automatische Versuche beendet' :
            type === 'synthesis' ? 'Sprachaufnahme fehlgeschlagen' : 'Verarbeitung fehlgeschlagen';
        if (source && source.status !== 'completed') return 'Wartet auf ' + recordingLabel(source.key) +
            (source.status === 'failed' ? ' (fehlgeschlagen)' : '');
        if (item.retry_at > Date.now()) return 'Wartet auf erneuten Versuch';
        return 'Im BTS vorgemerkt';
    }

    function rowFor(item) {
        let row = rows.get(item.key);
        if (row) return row;
        const node = element(list, 'li', 'speech_queue_row');
        node.id = 'speech-queue-' + item.key;
        node.tabIndex = -1;
        const order = element(node, 'span', 'speech_queue_order');
        const content = element(node, 'div', 'speech_queue_content');
        const action = btsUI.badge(content,'',{className:'speech_queue_action'});
        const purpose = element(content, 'strong', 'speech_queue_purpose');
        const explanation = element(content, 'div', 'speech_queue_explanation');
        const text = element(content, 'div', 'speech_queue_text');
        const source_info = element(content, 'div', 'speech_queue_source');
        const source_link = btsUI.link(source_info,{className:'speech_queue_source_link',label:'',href:'#'});
        const source_details = btsUI.disclosure(source_info,'speech_queue_source_details');
        element(source_details, 'summary', '', 'Schnitt im Originaltext anzeigen');
        const source_text = element(source_details, 'p', 'speech_queue_source_text');
        const before = element(source_text, 'span');
        const selected = element(source_text, 'mark');
        const after = element(source_text, 'span');
        const results = btsUI.disclosure(content,'speech_queue_results');
        const results_summary = element(results, 'summary');
        const results_list = element(results, 'ul');
        const failure = element(content, 'div', 'speech_queue_failure');
        const failure_summary = element(failure, 'strong');
        const failure_reason = element(failure, 'p');
        const failure_next = element(failure, 'p');
        const failure_details = btsUI.disclosure(failure);
        element(failure_details, 'summary', '', 'Letzte Fehler anzeigen');
        const failure_list = element(failure_details, 'ul');
        const meta = element(content, 'div', 'speech_queue_meta');
        const button = btsUI.button.append(node, {label:'Probehören',icon:'speaker',iconOnly:true});
        button.classList.add('speech_queue_preview');
        row = { node, order, action, purpose, explanation, text, source_info, source_link, source_details,
            before, selected, after, results, results_summary, results_list, failure, failure_summary, failure_reason, failure_next,
            failure_details, failure_list, meta, button, item };
        rows.set(item.key, row);
        source_link.addEventListener('click', event => {
            event.preventDefault();
            const source = rows.get(row.item.source_key);
            if (!source) return;
            source.node.scrollIntoView({ block: 'nearest' });
            source.node.focus({ preventScroll: true });
        });
        button.addEventListener('click', async () => {
            if (button.disabled) return;
            playing = true;
            buttons();
            feedback.textContent = 'Lokale Aufnahme wird abgespielt …';
            const result = await service.preview(row.item, version);
            if (stopped) return;
            playing = false;
            feedback.textContent = result.status === 'ok' ? 'Aufnahme abgespielt.' :
                result.status === 'busy' ? 'Gerade läuft eine Durchsage. Danach erneut probehören.' :
                result.status === 'cancelled' ? 'Probehören beendet.' :
                result.reason === 'audio_blocked' ? 'Browser-Audio gesperrt. Bitte einmal im BTS klicken oder eine Taste drücken.' :
                'Lokale Aufnahme nicht verfügbar. Cache-Status aktualisieren und erneut versuchen.';
            buttons();
        });
        return row;
    }

    async function load() {
        const response = await service.queue();
        if (stopped || !root.isConnected) { stop(); return; }
        available = !!response?.queue && !response.speech_error && response.speech?.enabled !== false;
        if (!available) {
            progress_container.hidden = true;
            breakdown.hidden = true;
            coverage_details.hidden = true;
            cache_status.hidden = true;
            summary.textContent = response?.speech?.enabled === false ? 'Lokale Sprache ist nicht eingerichtet.' :
                'Warteschlange derzeit nicht verfügbar. Cache-Status aktualisieren oder kurz warten.';
            onSnapshot(response, null);
            buttons();
            return;
        }
        version = response.speech.cache_version;
        const items = response.queue.items;
        const by_key = new Map(items.map(item => [item.key, item]));
        const children = new Map();
        for (const item of items) {
            if (operation(item) === 'synthesis') recordingLabel(item.key);
            if (item.source_key) {
                if (!children.has(item.source_key)) children.set(item.source_key, []);
                children.get(item.source_key).push(item);
            }
        }
        const needed = items.filter(item => !item.idle), idle = items.filter(item => item.idle && !item.spare);
        const spare = items.filter(item => item.spare);
        const ready = needed.filter(item => item.status === 'completed').length;
        const failed = needed.filter(item => item.status === 'failed').length;
        const fields = needed.filter(item => item.source_usage?.type === 'field').length;
        const games = needed.filter(item => item.source_usage?.type === 'game').length;
        const counts = { total: needed.length, ready, failed, preparing: needed.length - ready - failed,
            saved: needed.filter(item => item.status === 'completed' && item.local).length };
        const summary_text = (needed.length ? 'Aktuell benötigt: ' + needed.length + ' Aufträge · ' + ready + ' bereit · ' +
            counts.preparing + ' offen' + (failed ? ' · ' + failed + ' fehlgeschlagen' : '') +
            (fields || games ? ' · ' + fields + ' Feldreferenzen · ' + games + ' Spielblöcke' : '') : 'Aktuell keine Aufträge benötigt.') +
            (idle.length ? ' · Leerlauf-Vorrat: ' + idle.filter(item => item.status === 'completed').length + ' bereit, ' +
                idle.filter(item => item.status !== 'completed').length + ' offen' : '') +
            (spare.length ? ' · Andere Stimme: ' + spare.filter(item => item.status === 'completed').length + ' bereit, ' +
                spare.filter(item => item.status !== 'completed').length + ' offen' : '') +
            (response.queue.busy_elsewhere ?
                ' · Ein bereits laufender anderer Auftrag wird noch abgeschlossen.' : '');
        if (summary.textContent !== summary_text) summary.textContent = summary_text;
        breakdown.hidden = !items.length;
        const countLabel = values => values.length + ' gesamt · ' + values.filter(item => item.status === 'completed').length + ' fertig';
        synthesis_counts.textContent = 'Sprachaufnahmen: ' + countLabel(items.filter(item => operation(item) === 'synthesis'));
        processing_counts.textContent = 'Ausschneiden / Aufbereiten: ' + countLabel(items.filter(item => operation(item) !== 'synthesis'));
        paintCoverage(response.queue.coverage, { total: items.length, stock: idle.filter(item => item.status === 'completed').length,
            prepared: 0, cached: ready, generated: 0,
            ordered: needed.length - ready + idle.filter(item => item.status !== 'completed').length, potential: 0, failed }, items);
        const persistent = response.speech.persistent_cache;
        cache_status.hidden = !persistent?.enabled;
        cache_status.textContent = persistent?.error ? 'Dauerhaft gespeicherter Bestand derzeit nicht verfügbar.' :
            Number.isInteger(persistent?.stored) ? 'Dauerhaft im BTS-Cache: ' + persistent.stored.toLocaleString('de-DE') +
                (persistent.stored === 1 ? ' Aufnahme oder Baustein' : ' Aufnahmen und Bausteine') +
                ' (alle Turniere und Stimmen).' : 'Dauerhaft gespeicherter Bestand wird geprüft …';
        if (persistent?.diagnostics_error) cache_status.textContent += ' Fehlerverlauf konnte nicht dauerhaft gespeichert werden.';
        onSnapshot(response, counts);
        const used = new Set(items.map(item => item.key));
        for (const [key, row] of rows) {
            if (!used.has(key)) { row.node.remove(); rows.delete(key); }
        }
        items.forEach((item, index) => {
            const row = rowFor(item);
            row.item = item;
            row.node.dataset.key = item.key;
            row.node.dataset.status = item.status;
            row.node.dataset.priority = item.priority;
            const type = operation(item);
            row.node.dataset.operation = type;
            row.action.textContent = operation_labels[type];
            row.node.classList.toggle('speech_queue_current', item.current);
            row.node.setAttribute('aria-current', String(!!item.current));
            row.order.textContent = item.current ? '▶' : item.position === null ?
                (item.status === 'completed' ? '✓' : '–') : String(item.position);
            row.order.title = item.current ? 'Laufender Auftrag' : item.position === null ? '' : 'Platz in der Warteschlange';
            row.text.textContent = item.text;
            const usage = item.source_usage?.type;
            row.purpose.hidden = false;
            row.explanation.hidden = !item.fallback_stage && !['field', 'game'].includes(usage);
            row.purpose.textContent = type === 'synthesis' ? recordingLabel(item.key) + ' · ' +
                (usage === 'field' ? 'Feldreferenz: ' + item.source_usage.text : usage === 'game' ? 'Spielblock · einmal pro Spiel' :
                    usage === 'shared' ? 'Referenz für mehrere Bausteine' : 'Einzeltext') : partLabel(item);
            row.explanation.textContent = item.fallback_stage === 'context' ?
                'Schnitt fehlgeschlagen: neue Aufnahme mit vollständigem Kontext und anderem Zufallswert.' :
                item.fallback_stage === 'name' ? 'Letzter Fallback: vollständigen Namen einzeln erzeugen und aufbereiten.' : usage === 'field' ?
                'Feste Beispielansage zum Ausschneiden von Anfang und Ende. Diese Feldbausteine werden für alle Spiele wiederverwendet.' :
                usage === 'game' ? 'Wird mit den vorbereiteten Feldbausteinen zusammengesetzt.' : '';
            const source = by_key.get(item.source_key);
            row.source_info.hidden = !source;
            if (source) {
                row.source_link.textContent = 'Aus ' + recordingLabel(source.key);
                row.source_link.href = '#speech-queue-' + source.key;
                const range = item.source_range;
                const valid_range = range && Number.isInteger(range.start) && Number.isInteger(range.end) && range.start >= 0 &&
                    range.end > range.start && range.end <= source.text.length && source.text.slice(range.start, range.end) === item.text;
                row.source_details.hidden = type !== 'excerpt' || !valid_range;
                if (valid_range) {
                    row.before.textContent = source.text.slice(0, range.start);
                    row.selected.textContent = source.text.slice(range.start, range.end);
                    row.after.textContent = source.text.slice(range.end);
                }
            }
            const derived = children.get(item.key) || [];
            row.results.hidden = !derived.length;
            row.results_summary.textContent = 'Liefert ' + derived.length + (derived.length === 1 ? ' Baustein' : ' Bausteine');
            const result_signature = derived.map(child => child.key).join(',');
            if (row.result_signature !== result_signature) {
                row.results_list.textContent = '';
                for (const child of derived) element(row.results_list, 'li', '', partLabel(child) + ': ' + child.text);
                row.result_signature = result_signature;
            }
            const diagnostic = describeSpeechFailures(item);
            row.failure.hidden = !diagnostic;
            if (diagnostic) {
                row.failure_summary.textContent = diagnostic.summary;
                row.failure_reason.textContent = diagnostic.reason;
                row.failure_next.textContent = diagnostic.next;
                const signature = JSON.stringify(diagnostic.details);
                if (signature !== row.failure_signature) {
                    row.failure_list.textContent = '';
                    for (const detail of diagnostic.details) element(row.failure_list, 'li', '', detail);
                    row.failure_signature = signature;
                }
            }
            const voice = item.voice === 'hallensprecher' ? 'Hallensprecher' : 'Hallensprecherin';
            const stage = item.kind === 'source' ? 'Kontextaufnahme' : item.kind === 'field_start' ? 'Feldanfang · Ausschnitt' :
                item.kind === 'field_end' ? 'Feldende · Ausschnitt' : item.kind === 'game' ? 'Spielblock · Audiobearbeitung' :
                item.excerpt_position === 'start' ? 'Anfang · Ausschnitt' : item.excerpt_position === 'end' ? 'Ende · Ausschnitt' : '';
            row.meta.textContent = voice + ' · ' + priorities[item.spare ? 'spare' : item.idle ? 'idle' : item.priority] + ' · ' +
                (stage ? stage + ' · ' : '') + status(item, source);
            row.button.setAttribute('aria-label', 'Probehören: ' + voice + (stage ? ' (' + stage + ')' : '') + ' – ' + item.text);
            row.button.title = item.status === 'completed' ? 'Lokale Aufnahme probehören (' + voice + ')' :
                'Probehören ist nach der Generierung verfügbar.';
            // Keep existing nodes and focus when only status or signed URLs change.
            if (list.children[index] !== row.node) list.insertBefore(row.node, list.children[index] || null);
        });
        buttons();
    }

    function refresh() {
        if (stopped) return Promise.resolve();
        if (!root.isConnected) { stop(); return Promise.resolve(); }
        if (running) { refresh_again = true; return running; }
        clearTimeout(refresh_timer);
        refresh_timer = null;
        last_refresh = Date.now();
        running = load().finally(() => {
            running = null;
            if (refresh_again) { refresh_again = false; scheduleRefresh(); }
        });
        return running;
    }

    function scheduleRefresh() {
        if (stopped || document.hidden) return;
        if (!root.isConnected) { stop(); return; }
        if (refresh_timer !== null) return;
        // Coalesce fast cache hits and never overlap an existing status request.
        refresh_timer = setTimeout(() => { refresh_timer = null; void refresh(); }, Math.max(0, 1000 - (Date.now() - last_refresh)));
    }
    function stop() {
        if (stopped) return;
        stopped = true;
        clearInterval(timer);
        clearTimeout(refresh_timer);
        window.removeEventListener('bts-speech-cache-changed', scheduleRefresh);
        document.removeEventListener('visibilitychange', scheduleRefresh);
        observer.disconnect();
        inventoryView?.stop();
        if (playing) service.cancelPreview();
    }
    const observer = new MutationObserver(() => { if (!root.isConnected) stop(); });
    observer.observe(root.closest('.main') || document.body, { childList: true, subtree: true });
    window.addEventListener('bts-speech-cache-changed', scheduleRefresh);
    document.addEventListener('visibilitychange', scheduleRefresh);
    const timer = setInterval(() => {
        if (!root.isConnected) stop();
        else if (!document.hidden) void refresh();
    }, 3000);
    void refresh();
    return { refresh, stop };
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = createSpeechQueue;
    module.exports.describeFailures = describeSpeechFailures;
}
