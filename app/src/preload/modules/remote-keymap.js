// Native VacuumTube Mod preload module: Kodi & Remote Keymap + Keymap Editor
// Controlled by config.remote_keymap (enabled by default under Controls & Devices -> Input)

const { ipcRenderer } = require('electron');
const configManager = require('../config');

module.exports = () => {
    if (process.platform !== 'linux') return;
    if (window.__VTMOD_KODI_REMAPPABLE_KEYMAP__) return;
    window.__VTMOD_KODI_REMAPPABLE_KEYMAP__ = true;

    const isEnabled = () => configManager.get().remote_keymap !== false;

    // same size as the settings window (Settings -> General -> Behavior -> UI scale; automatic follows the screen width)
    const uiScale = () => {
        let v = 0;
        try { v = Number(configManager.get().settings_ui_scale) || 0; } catch {}
        if (!v) return Math.min(3, Math.max(1, Math.round((window.innerWidth / 1920) * 4) / 4));
        return v / 100;
    };


    const syncEditorMarker = () => {
        try {
            if (isEnabled()) {
                window.__VTMOD_KODI_STANDARD_KEYMAP__ = true;
                document.documentElement.setAttribute('data-vtmod-keymap-editor', '1.0.0');
            } else {
                document.documentElement.removeAttribute('data-vtmod-keymap-editor');
                if (editorState) closeKeymapEditor();
                if (pickerState) closePicker();
            }
        } catch {}
    };
    syncEditorMarker();

    const CONFIG = {
        seekStepSec: 10,
        smallStepBackSec: 7,
        bigStepSec: 60,
        volumeStep: 5,
        enableVolumeKeys: true,
        enableMediaSessionChapters: true,
        toastDurationMs: 3000,
        remapperApiUrl: 'http://127.0.0.1:18998',
        learnTimeoutSec: 8
    };

    // -------------------------------------------------------------------------
    // User-Editable Keyboard Defaults
    // -------------------------------------------------------------------------
    // Format:
    //   - Single keys: 'x', 'space', 'pageup', 'f8', '[', '+', '#'
    //   - Modifiers:   'ctrl+a', 'alt+right' (or 'alt+arrowright'), 'shift+t'
    //   - Multiple keys per action are supported; set an action to [] to disable it.
    //   - Avoid binding bare 'up'/'down'/'left'/'right'/'enter'/'escape'/'backspace'
    //     in playback, as YouTube TV uses them to navigate its on-screen controls.
    const KEYMAP = {
        global: {
            vtSettings: ['alt+s'],
            keymapEditor: ['alt+k'],
            screenshot: ['f12']
        },
        home: {
            vtSettings: ['m'],
            keymapEditor: ['k']
        },
        playback: {
            stop: ['x', 'mediastop'],
            play: ['p'],
            playPause: ['space', 'mediaplaypause'],
            stepForward: ['f', 'mediafastforward', '.'],
            stepBack: ['r', 'mediarewind', ','],
            smallStepBack: ["'"],
            bigStepForward: ['['],
            bigStepBack: [']'],
            nextChapter: ['pageup', 'mediatracknext'],
            prevChapter: ['pagedown', 'mediatrackprevious'],
            toggleSubtitles: ['t'],
            subtitlePicker: ['l'],
            audioPicker: ['ctrl+a'],
            speedUp: ['alt+arrowright'],
            speedDown: ['alt+arrowleft'],
            statsForNerds: ['o'],
            playerSettings: ['m'],
            volumeUp: ['+', '='],
            volumeDown: ['-'],
            mute: ['f8']
        }
    };

    let toastTimer = null;
    const cachedChaptersByVideoId = new Map();
    const MAX_CHAPTER_CACHE_ENTRIES = 200;
    let lastChapterJumpAt = 0;
    const lastMediaTrackHandledAt = {
        mediatracknext: -Infinity,
        mediatrackprevious: -Infinity
    };
    let pickerState = null;
    let editorState = null;
    let swallowKeyupUntil = 0;
    let settingsPollRaf = null;

    const DYNAMIC_HOME_MAP = new Map([['j', 'vtSettingsHome']]);
    const DYNAMIC_PLAYBACK_MAP = new Map([['j', 'playerSettings']]);

    // -------------------------------------------------------------------------
    // Keymap Normalization & Compilation
    // -------------------------------------------------------------------------

    const KEY_ALIASES = {
        ' ': 'space',
        spacebar: 'space',
        esc: 'escape',
        return: 'enter',
        up: 'arrowup',
        down: 'arrowdown',
        left: 'arrowleft',
        right: 'arrowright',
        pgup: 'pageup',
        pgdn: 'pagedown',
        pgdown: 'pagedown',
        del: 'delete',
        ins: 'insert',
        plus: '+',
        minus: '-',
        equals: '=',
        period: '.',
        comma: ',',
        quote: "'",
        apostrophe: "'",
        opensquarebracket: '[',
        closesquarebracket: ']',
        playpause: 'mediaplaypause',
        fastforward: 'mediafastforward',
        rewind: 'mediarewind',
        nexttrack: 'mediatracknext',
        prevtrack: 'mediatrackprevious',
        previoustrack: 'mediatrackprevious',
        volumeup: 'audiovolumeup',
        volumedown: 'audiovolumedown',
        volumemute: 'audiovolumemute',
        back: 'browserback',
        search: 'browsersearch',
        homepage: 'browserhome',
        favorites: 'browserfavorites',
        mail: 'launchmail'
    };

    const MOD_NAMES = new Set(['ctrl', 'control', 'alt', 'option', 'shift', 'meta', 'super', 'cmd', 'win']);
    const MOD_ORDER = ['ctrl', 'alt', 'shift', 'meta'];
    const VOLUME_ACTIONS = new Set(['volumeUp', 'volumeDown', 'mute']);

    function normalizeKeyToken(token) {
        if (token === ' ') return 'space';
        const lower = String(token ?? '').trim().toLowerCase();
        if (!lower) return '';
        return KEY_ALIASES[lower] || lower;
    }

    function normalizeComboSpec(spec) {
        if (spec === ' ') return 'space';
        let rest = String(spec ?? '').trim().toLowerCase();
        if (!rest) return '';

        const mods = new Set();
        while (true) {
            const m = rest.match(/^(ctrl|control|alt|option|shift|meta|super|cmd|win)\s*\+\s*([\s\S]+)$/);
            if (!m) break;
            const mod = m[1];
            if (mod === 'ctrl' || mod === 'control') mods.add('ctrl');
            else if (mod === 'alt' || mod === 'option') mods.add('alt');
            else if (mod === 'shift') mods.add('shift');
            else mods.add('meta');
            rest = m[2] === ' ' ? 'space' : m[2].trim();
        }

        const key = normalizeKeyToken(rest);
        if (!key || MOD_NAMES.has(key)) return '';
        if (key.length > 1 && /[\s+]/.test(key)) return '';

        const orderedMods = MOD_ORDER.filter((m) => mods.has(m));
        return [...orderedMods, key].join('+');
    }

    function isNonAlphaSymbol(key) {
        return key.length === 1 && key.toLowerCase() === key.toUpperCase();
    }

    function eventToCandidateCombos(event) {
        const rawKey = String(event.key || '');
        const key = normalizeKeyToken(rawKey === ' ' ? 'space' : rawKey);
        if (!key) return [];

        const mods = [];
        if (event.ctrlKey) mods.push('ctrl');
        if (event.altKey) mods.push('alt');
        if (event.shiftKey) mods.push('shift');
        if (event.metaKey) mods.push('meta');

        const candidates = [[...mods, key].join('+')];
        const pushUnique = (combo) => {
            if (!candidates.includes(combo)) candidates.push(combo);
        };

        if (isNonAlphaSymbol(key)) {
            if (event.shiftKey) {
                pushUnique([...mods.filter((m) => m !== 'shift'), key].join('+'));
            }
            const isAltGraph = typeof event.getModifierState === 'function' && event.getModifierState('AltGraph');
            if (isAltGraph && (event.ctrlKey || event.altKey)) {
                const withoutAltGr = mods.filter((m) => m !== 'ctrl' && m !== 'alt');
                pushUnique([...withoutAltGr, key].join('+'));
                if (event.shiftKey) {
                    pushUnique([...withoutAltGr.filter((m) => m !== 'shift'), key].join('+'));
                }
            }
        }

        return candidates;
    }

    function resolveAction(compiledMap, event) {
        for (const combo of eventToCandidateCombos(event)) {
            const action = compiledMap.get(combo);
            if (action) return action;
        }
        return null;
    }

    // -------------------------------------------------------------------------
    // UI Helpers & Guards
    // -------------------------------------------------------------------------

    function showToast(text) {
        let el = document.getElementById('vtmod-kodi-keymap-toast');
        if (!el) {
            el = document.createElement('div');
            el.id = 'vtmod-kodi-keymap-toast';
            el.style.cssText = [
                'position:fixed',
                'top:24px',
                'right:24px',
                'z-index:2147483647',
                'padding:8px 14px',
                'background:rgba(15,15,15,0.88)',
                'color:#fff',
                'font:600 18px/1.3 Roboto,Arial,sans-serif',
                'border-radius:8px',
                'border:1px solid rgba(255,255,255,0.18)',
                'pointer-events:none',
                'transition:opacity 0.15s ease'
            ].join(';');
            (document.body || document.documentElement).appendChild(el);
        }
        el.textContent = text;
        el.style.opacity = '1';
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            el.style.opacity = '0';
        }, CONFIG.toastDurationMs);
    }

    function isSettingsOverlayOpen() {
        const root = document.getElementById('vt-settings-overlay-root');
        return !!root && !root.classList.contains('vt-settings-hidden');
    }

    function isTypingTarget(target) {
        const el = target || document.activeElement;
        if (!el) return false;
        const tag = el.tagName;
        return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
    }

    function isActuallyVisible(el) {
        if (!el || !el.getBoundingClientRect) return false;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return false;
        if (rect.bottom <= 0 || rect.top >= window.innerHeight || rect.right <= 0 || rect.left >= window.innerWidth) {
            return false;
        }
        let node = el;
        for (let depth = 0; depth < 8 && node && node !== document.documentElement; depth++) {
            const st = getComputedStyle(node);
            if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) {
                return false;
            }
            node = node.parentElement;
        }
        return true;
    }

    function isSearchOrKeyboardActive() {
        if (document.body?.classList?.contains('WEB_PAGE_TYPE_SEARCH')) return true;
        try {
            const hash = location.hash.substring(1);
            if (hash.startsWith('/search')) return true;
        } catch {}
        const nodes = document.querySelectorAll('ytlr-keyboard, ytlr-search-keyboard');
        for (const el of nodes) {
            if (el.closest('[aria-hidden="true"], [hidden]')) continue;
            if (!isActuallyVisible(el)) continue;
            const rect = el.getBoundingClientRect();
            const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
            if (hit && (hit === el || el.contains(hit))) return true;
        }
        return false;
    }

    function isPlaybackActive() {
        if (document.body?.classList?.contains('WEB_PAGE_TYPE_WATCH')) return true;
        if (document.body?.classList?.contains('WEB_PAGE_TYPE_SHORTS')) return true;
        try {
            const hash = location.hash.substring(1);
            if (hash.startsWith('/watch') || hash.startsWith('/shorts')) return true;
        } catch {}
        return false;
    }

    function getPlayer() {
        return document.querySelector('.html5-video-player') || document.getElementById('movie_player');
    }

    function getVideo(player) {
        return player?.querySelector('video') || document.querySelector('video');
    }

    function sendEscape() {
        const target = document.activeElement || document.body || window;
        for (const type of ['keydown', 'keyup']) {
            target.dispatchEvent(new KeyboardEvent(type, {
                key: 'Escape',
                code: 'Escape',
                keyCode: 27,
                which: 27,
                bubbles: true,
                cancelable: true
            }));
        }
    }

    // -------------------------------------------------------------------------
    // Playback, Seeking, Volume & Speed
    // -------------------------------------------------------------------------

    function seekBy(player, video, deltaSec) {
        if (player && typeof player.getCurrentTime === 'function' && typeof player.seekTo === 'function') {
            const cur = Number(player.getCurrentTime()) || 0;
            const dur = Number(player.getDuration?.()) || Infinity;
            const next = Math.max(0, Math.min(dur, cur + deltaSec));
            player.seekTo(next, true);
            return true;
        }
        if (video && Number.isFinite(video.currentTime)) {
            const dur = Number.isFinite(video.duration) ? video.duration : Infinity;
            video.currentTime = Math.max(0, Math.min(dur, video.currentTime + deltaSec));
            return true;
        }
        return false;
    }

    function seekToSec(player, video, targetSec) {
        if (player && typeof player.seekTo === 'function') {
            const dur = Number(player.getDuration?.()) || Infinity;
            const next = Math.max(0, Math.min(dur, targetSec));
            player.seekTo(next, true);
            return true;
        }
        if (video && Number.isFinite(video.currentTime)) {
            const dur = Number.isFinite(video.duration) ? video.duration : Infinity;
            video.currentTime = Math.max(0, Math.min(dur, targetSec));
            return true;
        }
        return false;
    }

    function adjustVolume(player, video, delta) {
        if (player && typeof player.getVolume === 'function' && typeof player.setVolume === 'function') {
            const cur = Number(player.getVolume()) || 0;
            const next = Math.max(0, Math.min(100, Math.round(cur + delta)));
            if (typeof player.isMuted === 'function' && player.isMuted() && next > 0 && typeof player.unMute === 'function') {
                player.unMute();
            }
            player.setVolume(next);
            showToast(`Volume: ${next}%`);
            return;
        }
        if (video && Number.isFinite(video.volume)) {
            const next = Math.max(0, Math.min(1, video.volume + delta / 100));
            if (video.muted && next > 0) video.muted = false;
            video.volume = next;
            showToast(`Volume: ${Math.round(next * 100)}%`);
        }
    }

    function toggleMute(player, video) {
        if (player && typeof player.isMuted === 'function' && typeof player.mute === 'function' && typeof player.unMute === 'function') {
            if (player.isMuted()) {
                player.unMute();
                const vol = typeof player.getVolume === 'function' ? Math.round(Number(player.getVolume()) || 0) : null;
                showToast(vol !== null ? `Unmuted (${vol}%)` : 'Unmuted');
            } else {
                player.mute();
                showToast('Muted');
            }
            return;
        }
        if (video) {
            video.muted = !video.muted;
            showToast(video.muted ? 'Muted' : `Unmuted (${Math.round((video.volume || 0) * 100)}%)`);
        }
    }

    function stepPlaybackRate(player, video, direction) {
        const defaultRates = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
        const available = (typeof player?.getAvailablePlaybackRates === 'function' && player.getAvailablePlaybackRates()) || defaultRates;
        const rates = Array.isArray(available) && available.length > 0 ? available : defaultRates;
        const current = Number(player?.getPlaybackRate?.() ?? video?.playbackRate) || 1;

        let idx = rates.findIndex((r) => Math.abs(r - current) < 0.01);
        if (idx === -1) {
            idx = rates.reduce((best, r, i) => (Math.abs(r - current) < Math.abs(rates[best] - current) ? i : best), 0);
        }
        const targetIdx = Math.max(0, Math.min(rates.length - 1, idx + direction));
        const nextRate = rates[targetIdx];

        if (player && typeof player.setPlaybackRate === 'function') {
            player.setPlaybackRate(nextRate);
        } else if (video) {
            video.playbackRate = nextRate;
        } else {
            return;
        }
        showToast(`Speed: ${nextRate}x`);
    }

    // -------------------------------------------------------------------------
    // Chapters (WatchNextResponse -> PlayerResponse -> Description -> DOM)
    // -------------------------------------------------------------------------

    function parseTimestampToSec(str) {
        const m = String(str || '').trim().match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/);
        if (!m) return null;
        const hrs = m[1] ? Number(m[1]) : 0;
        const mins = Number(m[2]);
        const secs = Number(m[3]);
        if (mins >= 60 || secs >= 60) return null;
        return hrs * 3600 + mins * 60 + secs;
    }

    function extractTextFromObj(obj) {
        if (!obj) return '';
        if (typeof obj === 'string') return obj;
        if (typeof obj.simpleText === 'string') return obj.simpleText;
        if (typeof obj.content === 'string') return obj.content;
        if (Array.isArray(obj.runs)) return obj.runs.map((r) => r?.text || '').join('');
        return '';
    }

    function parseChapterEntry(entry) {
        if (!entry || typeof entry !== 'object') return null;
        const cr =
            entry.chapterRenderer ||
            entry.macroMarkersListItemRenderer ||
            entry.macroMarkersItemRenderer ||
            entry;

        let startSec = null;
        const msCandidates = [
            cr.timeRangeStartMillis,
            cr.startMillis,
            cr.onTap?.seekToVideoTimeCommand?.timeMillis,
            cr.onSelectCommand?.seekToVideoTimeCommand?.timeMillis
        ];
        for (const rawMs of msCandidates) {
            if (rawMs !== undefined && rawMs !== null && rawMs !== '') {
                const ms = Number(rawMs);
                if (Number.isFinite(ms) && ms >= 0) {
                    startSec = ms / 1000;
                    break;
                }
            }
        }
        if (startSec === null) {
            const secCandidates = [
                cr.onTap?.watchEndpoint?.startTimeSeconds,
                cr.onSelectCommand?.watchEndpoint?.startTimeSeconds,
                cr.navigationEndpoint?.watchEndpoint?.startTimeSeconds,
                cr.startTimeSeconds
            ];
            for (const rawSec of secCandidates) {
                if (rawSec !== undefined && rawSec !== null && rawSec !== '') {
                    const sec = Number(rawSec);
                    if (Number.isFinite(sec) && sec >= 0) {
                        startSec = sec;
                        break;
                    }
                }
            }
        }
        if (startSec === null) {
            startSec = parseTimestampToSec(extractTextFromObj(cr.timeDescription));
        }
        if (startSec === null || startSec < 0) return null;

        const title = extractTextFromObj(cr.title || cr.titleText || cr.headline).trim();
        return { startSec, title };
    }

    function extractChaptersFromPayload(data) {
        if (!data || typeof data !== 'object') return [];
        const found = [];
        const seen = new WeakSet();

        function walk(node, depth) {
            if (!node || typeof node !== 'object' || seen.has(node) || depth > 24 || found.length > 0) return;
            seen.add(node);

            if (Array.isArray(node.markersMap)) {
                const preferred =
                    node.markersMap.find((m) => m?.key === 'DESCRIPTION_CHAPTERS' && Array.isArray(m?.value?.chapters)) ||
                    node.markersMap.find((m) => m?.key === 'AUTO_GENERATED_CHAPTERS' && Array.isArray(m?.value?.chapters)) ||
                    node.markersMap.find((m) => Array.isArray(m?.value?.chapters) && m.value.chapters.length > 0);
                if (preferred) {
                    const parsed = preferred.value.chapters.map(parseChapterEntry).filter(Boolean);
                    if (parsed.length > 0) {
                        found.push(...parsed);
                        return;
                    }
                }
            }

            if (Array.isArray(node.markers) && node.markers.length >= 2) {
                const markerType = String(node.markerType || '');
                if (!markerType || /CHAPTER/i.test(markerType)) {
                    const parsed = node.markers.map(parseChapterEntry).filter(Boolean);
                    if (parsed.length >= 2) {
                        found.push(...parsed);
                        return;
                    }
                }
            }

            if (Array.isArray(node.chapters) && node.chapters.length >= 2) {
                const parsed = node.chapters.map(parseChapterEntry).filter(Boolean);
                if (parsed.length >= 2) {
                    found.push(...parsed);
                    return;
                }
            }

            if (Array.isArray(node.contents)) {
                const macroItems = node.contents.filter(
                    (item) => item && (item.macroMarkersListItemRenderer || item.macroMarkersItemRenderer || item.chapterRenderer)
                );
                if (macroItems.length >= 2) {
                    const parsed = macroItems.map(parseChapterEntry).filter(Boolean);
                    if (parsed.length >= 2) {
                        found.push(...parsed);
                        return;
                    }
                }
            }

            if (Array.isArray(node)) {
                for (let i = 0; i < node.length; i++) {
                    walk(node[i], depth + 1);
                    if (found.length > 0) return;
                }
            } else {
                for (const key of Object.keys(node)) {
                    if (key === 'responseContext' || key === 'trackingParams' || key === 'clickTrackingParams') continue;
                    walk(node[key], depth + 1);
                    if (found.length > 0) return;
                }
            }
        }

        walk(data, 0);
        if (!found.length) return [];
        found.sort((a, b) => a.startSec - b.startSec);
        return found.filter((ch, idx) => idx === 0 || ch.startSec > found[idx - 1].startSec);
    }

    function getCurrentWatchVideoId(player) {
        const fromResp = player?.getPlayerResponse?.()?.videoDetails?.videoId;
        if (fromResp) return String(fromResp);
        const fromData = player?.getVideoData?.()?.video_id;
        if (fromData) return String(fromData);
        try {
            const url = new URL(location.hash.substring(1), location.href);
            const v = url.searchParams.get('v');
            if (v) return v;
        } catch {}
        return '';
    }

    function cacheChapters(vid, chapters) {
        if (!vid) return;
        if (!cachedChaptersByVideoId.has(vid) && cachedChaptersByVideoId.size >= MAX_CHAPTER_CACHE_ENTRIES) {
            const oldestKey = cachedChaptersByVideoId.keys().next().value;
            if (oldestKey !== undefined) cachedChaptersByVideoId.delete(oldestKey);
        }
        cachedChaptersByVideoId.set(vid, chapters);
    }

    function getVideoChapters(player) {
        const vid = getCurrentWatchVideoId(player);
        if (vid && cachedChaptersByVideoId.has(vid)) {
            return cachedChaptersByVideoId.get(vid);
        }

        const watchNext = typeof player?.getWatchNextResponse === 'function'
            ? player.getWatchNextResponse()
            : null;
        const fromWatchNext = extractChaptersFromPayload(watchNext);
        if (fromWatchNext.length > 0) {
            cacheChapters(vid, fromWatchNext);
            return fromWatchNext;
        }

        const resp = player?.getPlayerResponse?.();
        const fromResp = extractChaptersFromPayload(resp);
        if (fromResp.length > 0) {
            cacheChapters(vid, fromResp);
            return fromResp;
        }

        const desc = String(resp?.videoDetails?.shortDescription || '');
        if (desc) {
            const chapters = [];
            for (const line of desc.split(/\r?\n/)) {
                const m = line.match(/(?:^|\s|[\[\(])(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:[\]\)]|\s*[-–—:|]?\s*(.+))?$/);
                if (!m) continue;
                const hrs = m[1] ? Number(m[1]) : 0;
                const mins = Number(m[2]);
                const secs = Number(m[3]);
                if (mins >= 60 || secs >= 60) continue;
                const startSec = hrs * 3600 + mins * 60 + secs;
                const title = String(m[4] || '').replace(/^[\]\)-–—:|\s]+/, '').trim();
                chapters.push({ startSec, title });
            }
            if (chapters.length >= 2) {
                chapters.sort((a, b) => a.startSec - b.startSec);
                const deduped = chapters.filter((ch, idx) => idx === 0 || ch.startSec > chapters[idx - 1].startSec);
                if (deduped.length >= 2) {
                    cacheChapters(vid, deduped);
                    return deduped;
                }
            }
        }

        const domNodes = document.querySelectorAll(
            'ytlr-macro-markers-list-item-renderer, ytlr-chapter-marker-renderer, [data-start-time-ms], [data-time-range-start-millis]'
        );
        if (domNodes.length >= 2) {
            const domChapters = [];
            for (const el of domNodes) {
                const d = el.data || el.__data || el.__dataHost?.data;
                const ms = Number(
                    el.getAttribute('data-start-time-ms') ??
                    el.getAttribute('data-time-range-start-millis') ??
                    d?.timeRangeStartMillis
                );
                if (Number.isFinite(ms) && ms >= 0) {
                    domChapters.push({
                        startSec: ms / 1000,
                        title: extractTextFromObj(d?.title).trim() || (el.textContent || '').trim()
                    });
                }
            }
            if (domChapters.length >= 2) {
                domChapters.sort((a, b) => a.startSec - b.startSec);
                return domChapters.filter((ch, idx) => idx === 0 || ch.startSec > domChapters[idx - 1].startSec);
            }
        }

        return [];
    }

    function jumpChapter(player, video, direction) {
        const now = performance.now();
        if (now - lastChapterJumpAt < 180) return;
        lastChapterJumpAt = now;

        const chapters = getVideoChapters(player);
        if (!chapters.length) {
            showToast('No chapters');
            return;
        }
        const cur = Number(player?.getCurrentTime?.() ?? video?.currentTime) || 0;
        let curIdx = 0;
        for (let i = 0; i < chapters.length; i++) {
            if (cur + 0.25 >= chapters[i].startSec) {
                curIdx = i;
            } else {
                break;
            }
        }

        let targetIdx = curIdx;
        if (direction > 0) {
            if (curIdx + 1 >= chapters.length) {
                showToast('Last chapter');
                return;
            }
            targetIdx = curIdx + 1;
        } else {
            const elapsedInChapter = cur - chapters[curIdx].startSec;
            if (elapsedInChapter > 3.0) {
                targetIdx = curIdx;
            } else if (curIdx > 0) {
                targetIdx = curIdx - 1;
            } else {
                targetIdx = 0;
            }
        }

        const target = chapters[targetIdx];
        if (seekToSec(player, video, target.startSec)) {
            const label = target.title
                ? `${targetIdx + 1}/${chapters.length}: ${target.title}`
                : `Chapter ${targetIdx + 1}/${chapters.length}`;
            showToast(label);
        }
    }

    // -------------------------------------------------------------------------
    // Stats for Nerds & Subtitles Toggle
    // -------------------------------------------------------------------------

    function toggleStatsForNerds(player) {
        if (!player) {
            showToast('Stats: no player');
            return;
        }
        const panel = document.querySelector('.html5-video-info-panel');
        const visibleByDom = !!(panel && getComputedStyle(panel).display !== 'none');
        const visible = typeof player.isVideoInfoVisible === 'function'
            ? !!player.isVideoInfoVisible()
            : visibleByDom;

        if (visible && typeof player.hideVideoInfo === 'function') {
            player.hideVideoInfo();
            showToast('Stats for Nerds: OFF');
            return;
        }
        if (!visible && typeof player.showVideoInfo === 'function') {
            player.showVideoInfo();
            showToast('Stats for Nerds: ON');
            return;
        }
        showToast('Stats API unavailable');
    }

    function getSubtitleTrackLabel(track, index) {
        if (!track) return `Track ${index + 1}`;
        return (
            track.displayName ||
            track.languageName ||
            extractTextFromObj(track.name) ||
            track.languageCode ||
            `Track ${index + 1}`
        );
    }

    function toggleSubtitles(player) {
        if (!player) {
            showToast('Subtitles: no player');
            return;
        }

        if (typeof player.getOption === 'function' && typeof player.setOption === 'function') {
            try {
                const current = player.getOption('captions', 'track');
                const isOn = !!(current && (current.languageCode || current.vss_id || current.name));
                if (isOn) {
                    player.setOption('captions', 'track', {});
                    showToast('Subtitles: OFF');
                    return;
                }

                if (typeof player.loadModule === 'function') {
                    player.loadModule('captions');
                }
                const list = player.getOption('captions', 'tracklist');
                if (Array.isArray(list) && list.length > 0) {
                    const track = list[0];
                    player.setOption('captions', 'track', track);
                    showToast(`Subtitles: ${getSubtitleTrackLabel(track, 0)}`);
                    return;
                }
            } catch (err) {
                console.warn('[KodiRemappableKeymap] Captions getOption/setOption failed:', err);
            }
        }

        if (typeof player.toggleSubtitles === 'function') {
            player.toggleSubtitles();
            showToast('Subtitles toggled');
            return;
        }
        if (typeof player.toggleSubtitlesOn === 'function') {
            player.toggleSubtitlesOn();
            showToast('Subtitles toggled');
            return;
        }

        showToast('Subtitles: none available');
    }

    // -------------------------------------------------------------------------
    // Shared Track Picker Overlay (Audio & Subtitles)
    // -------------------------------------------------------------------------

    function isPickerOpen() {
        return !!pickerState;
    }

    function closePicker() {
        if (!pickerState) return;
        try {
            pickerState.backdrop.remove();
        } catch {}
        pickerState = null;
    }

    function renderPickerFocus() {
        if (!pickerState) return;
        const { rows, focusIdx, activeIdx } = pickerState;
        rows.forEach((row, i) => {
            const focused = i === focusIdx;
            const active = i === activeIdx;
            row.style.background = focused ? '#f1f1f1' : 'transparent';
            row.style.color = focused ? '#0f0f0f' : '#f1f1f1';
            row.style.fontWeight = (focused || active) ? '700' : '500';
            const badge = row.querySelector('[data-active-badge]');
            if (badge) {
                badge.style.color = focused ? '#0f0f0f' : '#3ea6ff';
            }
        });
        rows[focusIdx]?.scrollIntoView?.({ block: 'nearest' });
    }

    function openTrackPicker({ kind, title, labels, activeIdx, onSelect }) {
        if (!Array.isArray(labels) || labels.length === 0) return;

        if (isPickerOpen()) {
            const sameKind = pickerState.kind === kind;
            closePicker();
            if (sameKind) return;
        }

        const focusIdx = activeIdx >= 0 && activeIdx < labels.length ? activeIdx : 0;

        const backdrop = document.createElement('div');
        backdrop.id = 'vtmod-track-picker';
        backdrop.style.cssText = [
            'position:fixed',
            'inset:0',
            'z-index:2147483646',
            'display:flex',
            'align-items:center',
            'justify-content:flex-end',
            'padding:48px',
            'background:rgba(0,0,0,0.45)',
            'box-sizing:border-box'
        ].join(';');

        const scale = uiScale();
        const panel = document.createElement('div');
        panel.style.cssText = [
            'zoom:' + scale,
            'min-width:340px',
            'max-width:520px',
            'max-height:calc(75vh / ' + scale + ')',
            'display:flex',
            'flex-direction:column',
            'background:rgba(24,24,24,0.96)',
            'color:#f1f1f1',
            'border:1px solid rgba(255,255,255,0.16)',
            'border-radius:14px',
            'box-shadow:0 16px 48px rgba(0,0,0,0.65)',
            'padding:20px 16px',
            'font-family:Roboto,Arial,sans-serif',
            'box-sizing:border-box'
        ].join(';');

        const header = document.createElement('div');
        header.textContent = title;
        header.style.cssText = [
            'font-size:22px',
            'font-weight:700',
            'padding:4px 12px 14px',
            'border-bottom:1px solid rgba(255,255,255,0.12)',
            'margin-bottom:10px'
        ].join(';');

        const list = document.createElement('div');
        list.style.cssText = [
            'overflow-y:auto',
            'display:flex',
            'flex-direction:column',
            'gap:6px'
        ].join(';');

        const rows = labels.map((label, idx) => {
            const row = document.createElement('div');
            row.style.cssText = [
                'display:flex',
                'align-items:center',
                'justify-content:space-between',
                'gap:16px',
                'padding:12px 14px',
                'border-radius:10px',
                'font-size:19px',
                'line-height:1.3',
                'cursor:pointer',
                'transition:background 0.08s ease, color 0.08s ease'
            ].join(';');

            const labelSpan = document.createElement('span');
            labelSpan.textContent = label;
            row.appendChild(labelSpan);

            if (idx === activeIdx) {
                const badge = document.createElement('span');
                badge.setAttribute('data-active-badge', '1');
                badge.textContent = '●';
                badge.style.cssText = 'font-size:14px;flex-shrink:0;';
                row.appendChild(badge);
            }

            row.addEventListener('click', (ev) => {
                ev.stopPropagation();
                closePicker();
                onSelect(idx);
            });
            list.appendChild(row);
            return row;
        });

        backdrop.addEventListener('click', (ev) => {
            if (ev.target === backdrop) closePicker();
        });

        panel.appendChild(header);
        panel.appendChild(list);
        backdrop.appendChild(panel);
        (document.body || document.documentElement).appendChild(backdrop);

        pickerState = { kind, rows, focusIdx, activeIdx, backdrop, onSelect };
        renderPickerFocus();
    }

    window.addEventListener('hashchange', closePicker);

    function getAudioTrackLabel(track, index) {
        if (!track) return `Track ${index + 1}`;
        for (const key of Object.keys(track)) {
            const val = track[key];
            if (val && typeof val === 'object' && typeof val.name === 'string' && val.name) {
                return val.name;
            }
        }
        if (typeof track.name === 'string' && track.name) return track.name;
        if (typeof track.languageName === 'string' && track.languageName) return track.languageName;
        if (typeof track.id === 'string' && track.id) return track.id;
        return `Track ${index + 1}`;
    }

    function openAudioPicker(player) {
        if (!player || typeof player.getAvailableAudioTracks !== 'function' || typeof player.setAudioTrack !== 'function') {
            showToast('Audio API unavailable');
            return;
        }
        try {
            const tracks = player.getAvailableAudioTracks() || [];
            if (tracks.length === 0) {
                showToast('Audio: no tracks reported');
                return;
            }
            if (tracks.length === 1) {
                showToast(`Audio: ${getAudioTrackLabel(tracks[0], 0)} (only track)`);
                return;
            }

            const current = player.getAudioTrack?.();
            const currentLabel = current ? getAudioTrackLabel(current, -1) : null;
            let activeIdx = tracks.findIndex((t) => t === current || (t.id && current?.id && t.id === current.id));
            if (activeIdx === -1 && currentLabel) {
                activeIdx = tracks.findIndex((t, i) => getAudioTrackLabel(t, i) === currentLabel);
            }

            openTrackPicker({
                kind: 'audio',
                title: 'Audio track',
                labels: tracks.map((t, i) => getAudioTrackLabel(t, i)),
                activeIdx,
                onSelect: (idx) => {
                    const track = tracks[idx];
                    if (!track) return;
                    try {
                        player.setAudioTrack(track);
                        showToast(`Audio: ${getAudioTrackLabel(track, idx)}`);
                    } catch (err) {
                        console.warn('[KodiRemappableKeymap] Audio track select failed:', err);
                        showToast('Audio switch failed');
                    }
                }
            });
        } catch (err) {
            console.warn('[KodiRemappableKeymap] Audio picker open failed:', err);
            showToast('Audio switch failed');
        }
    }

    function openSubtitlePicker(player) {
        if (!player || typeof player.getOption !== 'function' || typeof player.setOption !== 'function') {
            showToast('Subtitles API unavailable');
            return;
        }
        try {
            if (typeof player.loadModule === 'function') {
                player.loadModule('captions');
            }
            const tracks = player.getOption('captions', 'tracklist') || [];
            if (!Array.isArray(tracks) || tracks.length === 0) {
                showToast('Subtitles: none available');
                return;
            }

            const current = player.getOption('captions', 'track');
            const isOn = !!(current && (current.languageCode || current.vss_id || current.name));
            let activeIdx = 0; // 0 = Off
            if (isOn) {
                const matchIdx = tracks.findIndex((t) =>
                    (t.vss_id && current.vss_id && t.vss_id === current.vss_id) ||
                    (t.languageCode && current.languageCode && t.languageCode === current.languageCode && t.kind === current.kind)
                );
                if (matchIdx >= 0) activeIdx = matchIdx + 1;
            }

            const labels = ['Off', ...tracks.map((t, i) => getSubtitleTrackLabel(t, i))];
            openTrackPicker({
                kind: 'subtitle',
                title: 'Subtitles',
                labels,
                activeIdx,
                onSelect: (idx) => {
                    try {
                        if (idx === 0) {
                            player.setOption('captions', 'track', {});
                            showToast('Subtitles: OFF');
                            return;
                        }
                        const track = tracks[idx - 1];
                        if (!track) return;
                        player.setOption('captions', 'track', track);
                        showToast(`Subtitles: ${getSubtitleTrackLabel(track, idx - 1)}`);
                    } catch (err) {
                        console.warn('[KodiRemappableKeymap] Subtitle select failed:', err);
                        showToast('Subtitle switch failed');
                    }
                }
            });
        } catch (err) {
            console.warn('[KodiRemappableKeymap] Subtitle picker open failed:', err);
            showToast('Subtitle switch failed');
        }
    }

    // -------------------------------------------------------------------------
    // YouTube TV Player Settings Menu (OSD)
    // -------------------------------------------------------------------------

    function getButtonLabel(el) {
        return (
            el.getAttribute('aria-label') ||
            el.getAttribute('title') ||
            el.querySelector?.('[aria-label]')?.getAttribute('aria-label') ||
            el.textContent ||
            ''
        ).replace(/\s+/g, ' ').trim();
    }

    function findPlayerSettingsButton() {
        const nodes = document.querySelectorAll(
            'ytlr-button, ytlr-button-renderer, ytlr-toggle-button-renderer, ytlr-icon-button, [role="button"], button, [aria-label]'
        );
        const seen = new Set();
        const visibleButtons = [];

        for (const el of nodes) {
            if (seen.has(el)) continue;
            if (el.closest('ytlr-guide-response, ytlr-guide-entry-renderer, #vt-settings-overlay-root, #vtmod-kodi-keymap-toast, #vtmod-track-picker, #vtmod-keymap-editor')) continue;
            if (!isActuallyVisible(el)) continue;
            seen.add(el);
            visibleButtons.push(el);
        }

        const labelRegex = /\b(settings|more|more options|options|impostazioni|altro|opzioni)\b/i;
        const rawMatch = visibleButtons.find((el) => labelRegex.test(getButtonLabel(el)));
        const match = rawMatch
            ? (rawMatch.closest('ytlr-button, ytlr-button-renderer, ytlr-toggle-button-renderer, [role="button"], button') || rawMatch)
            : null;

        return { match, buttons: visibleButtons };
    }

    function dispatchPointerClick(el) {
        const rect = el.getBoundingClientRect();
        const clientX = rect.left + rect.width / 2;
        const clientY = rect.top + rect.height / 2;
        const hitEl = document.elementFromPoint(clientX, clientY);
        const target = (hitEl && el.contains(hitEl)) ? hitEl : el;
        const opts = {
            bubbles: true,
            cancelable: true,
            composed: true,
            view: window,
            clientX,
            clientY,
            button: 0,
            buttons: 1
        };
        try {
            target.dispatchEvent(new PointerEvent('pointerdown', { ...opts, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
        } catch {}
        try {
            target.dispatchEvent(new MouseEvent('mousedown', opts));
        } catch {}
        try {
            target.dispatchEvent(new PointerEvent('pointerup', { ...opts, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true }));
        } catch {}
        try {
            target.dispatchEvent(new MouseEvent('mouseup', { ...opts, buttons: 0 }));
        } catch {}
        try {
            target.dispatchEvent(new MouseEvent('click', { ...opts, buttons: 0 }));
        } catch {}
        try {
            el.click();
        } catch {}
    }

    function wakePlayerControls() {
        const target = document.activeElement || document.body || window;
        for (const type of ['keydown', 'keyup']) {
            target.dispatchEvent(new KeyboardEvent(type, {
                key: 'ArrowDown',
                code: 'ArrowDown',
                keyCode: 40,
                which: 40,
                bubbles: true,
                cancelable: true
            }));
        }
    }

    function openPlayerSettings() {
        if (settingsPollRaf) {
            cancelAnimationFrame(settingsPollRaf);
            settingsPollRaf = null;
        }

        const startTime = performance.now();
        const immediate = findPlayerSettingsButton();
        if (immediate.match) {
            dispatchPointerClick(immediate.match);
            return;
        }

        wakePlayerControls();
        const deadline = startTime + 600;

        const poll = () => {
            const { match } = findPlayerSettingsButton();
            if (match) {
                const rect = match.getBoundingClientRect();
                const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
                if (hit && (match === hit || match.contains(hit))) {
                    settingsPollRaf = null;
                    dispatchPointerClick(match);
                    return;
                }
            }
            if (performance.now() < deadline) {
                settingsPollRaf = requestAnimationFrame(poll);
                return;
            }
            settingsPollRaf = null;
            showToast('Settings menu unavailable');
        };

        settingsPollRaf = requestAnimationFrame(poll);
    }

    // -------------------------------------------------------------------------
    // In-App Remote Keymap Editor (LibreELEC Localhost Remapper Client)
    // -------------------------------------------------------------------------

    const DAEMON_SINGLE_KEYS = {
        global: {
            vtSettings: ['insert'],
            keymapEditor: ['scrolllock'],
            screenshot: ['f12']
        },
        home: {
            vtSettingsHome: ['pause']
        },
        playback: {
            stop: ['x'],
            play: ['p'],
            playPause: ['space'],
            stepForward: ['f'],
            stepBack: ['r'],
            smallStepBack: ['b'],
            bigStepForward: ['g'],
            bigStepBack: ['h'],
            nextChapter: ['pageup'],
            prevChapter: ['pagedown'],
            toggleSubtitles: ['t'],
            subtitlePicker: ['l'],
            audioPicker: ['u'],
            speedUp: ['e'],
            speedDown: ['v'],
            statsForNerds: ['o'],
            playerSettings: ['c'],
            volumeUp: ['+'],
            volumeDown: ['-'],
            mute: ['n']
        }
    };

    const EDITOR_SECTIONS = [
        {
            title: 'Playback Controls',
            actions: [
                { id: 'playPause', label: 'Play / Pause', defaults: KEYMAP.playback.playPause },
                { id: 'stop', label: 'Stop / Exit Playback', defaults: KEYMAP.playback.stop },
                { id: 'play', label: 'Play', defaults: KEYMAP.playback.play },
                { id: 'stepForward', label: `Seek Forward (+${CONFIG.seekStepSec}s)`, defaults: KEYMAP.playback.stepForward },
                { id: 'stepBack', label: `Seek Back (-${CONFIG.seekStepSec}s)`, defaults: KEYMAP.playback.stepBack },
                { id: 'smallStepBack', label: `Small Step Back (-${CONFIG.smallStepBackSec}s)`, defaults: KEYMAP.playback.smallStepBack },
                { id: 'bigStepForward', label: `Big Seek Forward (+${CONFIG.bigStepSec}s)`, defaults: KEYMAP.playback.bigStepForward },
                { id: 'bigStepBack', label: `Big Seek Back (-${CONFIG.bigStepSec}s)`, defaults: KEYMAP.playback.bigStepBack },
                { id: 'nextChapter', label: 'Next Chapter', defaults: KEYMAP.playback.nextChapter },
                { id: 'prevChapter', label: 'Previous Chapter', defaults: KEYMAP.playback.prevChapter },
                { id: 'toggleSubtitles', label: 'Toggle Subtitles', defaults: KEYMAP.playback.toggleSubtitles },
                { id: 'subtitlePicker', label: 'Subtitle Track Picker', defaults: KEYMAP.playback.subtitlePicker },
                { id: 'audioPicker', label: 'Audio Track Picker', defaults: KEYMAP.playback.audioPicker },
                { id: 'speedUp', label: 'Playback Speed Up', defaults: KEYMAP.playback.speedUp },
                { id: 'speedDown', label: 'Playback Speed Down', defaults: KEYMAP.playback.speedDown },
                { id: 'statsForNerds', label: 'Stats for Nerds', defaults: KEYMAP.playback.statsForNerds },
                { id: 'playerSettings', label: 'Player Settings (OSD)', defaults: KEYMAP.playback.playerSettings },
                { id: 'volumeUp', label: 'Volume Up', defaults: KEYMAP.playback.volumeUp },
                { id: 'volumeDown', label: 'Volume Down', defaults: KEYMAP.playback.volumeDown },
                { id: 'mute', label: 'Mute', defaults: KEYMAP.playback.mute }
            ]
        },
        {
            title: 'App & Menus',
            actions: [
                { id: 'vtSettingsHome', label: 'VacuumTube Settings (Home screen only)', defaults: KEYMAP.home.vtSettings },
                { id: 'vtSettings', label: 'VacuumTube Settings (Global)', defaults: KEYMAP.global.vtSettings },
                { id: 'keymapEditor', label: 'Open Remote Keymap Editor', defaults: ['k (Home)', 'alt+k'] },
                { id: 'screenshot', label: 'Screenshot', defaults: KEYMAP.global.screenshot }
            ]
        }
    ];

    function applyDaemonDualSlots(dualSlots) {
        if (!Array.isArray(dualSlots)) return;
        DYNAMIC_HOME_MAP.clear();
        DYNAMIC_PLAYBACK_MAP.clear();
        for (const slot of dualSlots) {
            if (!slot || typeof slot !== 'object') continue;
            const combo = normalizeComboSpec(slot.key);
            if (!combo) continue;
            if (slot.appAction) {
                DYNAMIC_HOME_MAP.set(combo, String(slot.appAction));
            }
            if (slot.playbackAction) {
                DYNAMIC_PLAYBACK_MAP.set(combo, String(slot.playbackAction));
            }
        }
    }

    function armKeyupSwallow(ms = 380) {
        swallowKeyupUntil = Math.max(swallowKeyupUntil, performance.now() + ms);
    }

    function isBackCloseKey(key) {
        return key === 'Escape' || key === 'Backspace' || key === 'BrowserBack' || key === 'GoBack';
    }

    function isEditorOpen() {
        return !!editorState;
    }

    async function remapperApi(path, method = 'GET', bodyObj = null) {
        const base = String(CONFIG.remapperApiUrl || 'http://127.0.0.1:18998').replace(/\/+$/, '');
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2200);
        try {
            const opts = {
                method,
                cache: 'no-store',
                signal: controller.signal
            };
            if (bodyObj !== null) {
                opts.headers = { 'Content-Type': 'application/json' };
                opts.body = JSON.stringify(bodyObj);
            }
            const resp = await fetch(`${base}${path}`, opts);
            const json = await resp.json().catch(() => null);
            if (!resp.ok || !json || json.ok === false) {
                const errCode = (json && json.error) ? String(json.error) : `http_${resp.status}`;
                return { ok: false, error: errCode };
            }
            if (Array.isArray(json.dualSlots)) {
                applyDaemonDualSlots(json.dualSlots);
            }
            return json;
        } catch (err) {
            return { ok: false, error: err?.name === 'AbortError' ? 'timeout' : 'unreachable' };
        } finally {
            clearTimeout(timer);
        }
    }

    async function syncDaemonStatusOnStartup() {
        if (!isEnabled()) return;
        const res = await remapperApi('/status', 'GET');
        if (!res.ok) {
            setTimeout(() => {
                remapperApi('/status', 'GET').catch(() => {});
            }, 700);
        }
    }

    syncDaemonStatusOnStartup();

    function clearEditorTimers(st) {
        if (!st) return;
        if (st.pollTimer) {
            clearTimeout(st.pollTimer);
            st.pollTimer = null;
        }
        if (st.armLearnTimer) {
            clearTimeout(st.armLearnTimer);
            st.armLearnTimer = null;
        }
    }

    function closeKeymapEditor() {
        if (!editorState) return;
        const st = editorState;
        editorState = null;
        clearEditorTimers(st);
        if (st.mode === 'learning' || st.mode === 'arming') {
            remapperApi('/learn/cancel', 'POST', {}).catch(() => {});
        }
        try {
            st.backdrop.remove();
        } catch {}
    }

    function collectBindingsByAction(configObj) {
        const byAction = new Map();
        const devs = configObj?.devices;
        if (!devs || typeof devs !== 'object') return byAction;

        const pushBinding = (actionId, entry) => {
            if (!actionId) return;
            const list = byAction.get(actionId) || [];
            list.push(entry);
            byAction.set(actionId, list);
        };

        for (const [deviceId, dObj] of Object.entries(devs)) {
            if (!dObj || typeof dObj !== 'object') continue;
            const devName = String(dObj.name || deviceId.split(':').pop() || 'Remote');
            const bindings = dObj.bindings;
            if (!bindings || typeof bindings !== 'object') continue;

            for (const [codeStr, bObj] of Object.entries(bindings)) {
                if (!bObj || typeof bObj !== 'object') continue;
                const code = Number(codeStr);
                const keyName = String(bObj.keyName || `KEY_${codeStr}`);

                let handledV2 = false;
                for (const pressType of ['short', 'long']) {
                    const slot = bObj[pressType];
                    if (slot && typeof slot === 'object') {
                        for (const actionId of Object.values(slot)) {
                            if (typeof actionId === 'string' && actionId) {
                                handledV2 = true;
                                pushBinding(actionId, { deviceId, deviceName: devName, code, keyName, pressType });
                            }
                        }
                    }
                }
                if (!handledV2 && typeof bObj.action === 'string' && bObj.action) {
                    pushBinding(bObj.action, { deviceId, deviceName: devName, code, keyName, pressType: 'short' });
                }
            }
        }
        return byAction;
    }

    function formatLearnRejection(reason, captured) {
        const kLabel = captured?.keyName ? `${captured.keyName} (${captured.code})` : 'That button';
        if (reason === 'protected_nav_key') {
            return `${kLabel} is a core navigation button (D-pad, OK/Select, Back) and cannot be remapped.`;
        }
        if (reason === 'dual_slots_full') {
            return 'Maximum number of shared App + Playback button combinations reached.';
        }
        if (reason === 'timeout') {
            return 'Timed out waiting for a button press.';
        }
        if (reason === 'cancelled_by_back_or_esc' || reason === 'cancelled_by_api') {
            return 'Button capture cancelled.';
        }
        return `${kLabel} capture rejected (${reason || 'unknown'}).`;
    }

    function buildEditorRows(st) {
        const list = st.listEl;
        while (list.firstChild) list.removeChild(list.firstChild);

        const prevItem = st.items[st.focusIdx] || null;
        const prevKey = prevItem ? `${prevItem.kind}:${prevItem.id || ''}` : '';

        const items = [];
        const byAction = collectBindingsByAction(st.daemonStatus?.config);

        const addSectionHeader = (text) => {
            const h = document.createElement('div');
            h.textContent = text;
            h.style.cssText = [
                'font-size:14px',
                'font-weight:700',
                'letter-spacing:0.06em',
                'text-transform:uppercase',
                'color:#8ab4f8',
                'padding:14px 12px 6px'
            ].join(';');
            list.appendChild(h);
        };

        if (!st.daemonOnline) {
            const offlineBox = document.createElement('div');
            offlineBox.style.cssText = [
                'padding:18px 16px',
                'margin:8px 6px 14px',
                'border-radius:10px',
                'background:rgba(180,40,40,0.22)',
                'border:1px solid rgba(255,120,120,0.35)',
                'color:#ffd7d7',
                'font-size:17px',
                'line-height:1.45'
            ].join(';');
            offlineBox.textContent =
                'LibreELEC Remote Remapper daemon is not reachable on 127.0.0.1:18998. ' +
                'Keyboard defaults in KEYMAP remain active.';
            list.appendChild(offlineBox);
        } else {
            for (const sec of EDITOR_SECTIONS) {
                addSectionHeader(sec.title);
                for (const act of sec.actions) {
                    const boundList = byAction.get(act.id) || [];
                    const hasBindings = boundList.length > 0;

                    const row = document.createElement('div');
                    row.style.cssText = [
                        'display:flex',
                        'align-items:center',
                        'justify-content:space-between',
                        'gap:16px',
                        'padding:11px 14px',
                        'border-radius:10px',
                        'cursor:pointer',
                        'transition:background 0.08s ease, color 0.08s ease'
                    ].join(';');

                    const leftCol = document.createElement('div');
                    leftCol.style.cssText = 'display:flex;flex-direction:column;gap:2px;min-width:0;flex:1;';

                    const titleSpan = document.createElement('div');
                    titleSpan.textContent = act.label;
                    titleSpan.style.cssText = 'font-size:18px;font-weight:600;line-height:1.25;';
                    leftCol.appendChild(titleSpan);

                    const defArr = Array.isArray(act.defaults) ? act.defaults : [];
                    const subSpan = document.createElement('div');
                    subSpan.textContent = defArr.length ? `Keyboard default: ${defArr.join(', ')}` : 'Keyboard default: none';
                    subSpan.style.cssText = 'font-size:13px;opacity:0.68;line-height:1.2;';
                    leftCol.appendChild(subSpan);

                    const rightCol = document.createElement('div');
                    rightCol.style.cssText = 'display:flex;align-items:center;gap:8px;flex-shrink:0;';

                    const badgesWrap = document.createElement('div');
                    badgesWrap.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;max-width:410px;';

                    const badgeEls = [];
                    if (hasBindings) {
                        for (const b of boundList) {
                            const isLong = b.pressType === 'long';
                            const badge = document.createElement('span');
                            badge.textContent = `${isLong ? 'Long' : 'Short'}: ${b.keyName} (${b.code}) · ${b.deviceName}`;
                            badge.style.cssText = [
                                'padding:4px 9px',
                                'border-radius:6px',
                                'font-size:13px',
                                'font-weight:600',
                                'max-width:340px',
                                'overflow:hidden',
                                'text-overflow:ellipsis',
                                'white-space:nowrap'
                            ].join(';');
                            badgesWrap.appendChild(badge);
                            badgeEls.push({ el: badge, isLong });
                        }
                    } else {
                        const emptySpan = document.createElement('span');
                        emptySpan.textContent = 'Default only';
                        emptySpan.style.cssText = 'font-size:14px;opacity:0.55;padding:4px 6px;';
                        badgesWrap.appendChild(emptySpan);
                    }
                    rightCol.appendChild(badgesWrap);

                    const mapShortBtn = document.createElement('span');
                    mapShortBtn.textContent = 'Map Short';
                    mapShortBtn.style.cssText = [
                        'padding:5px 11px',
                        'border-radius:7px',
                        'font-size:14px',
                        'font-weight:700',
                        'border:1px solid rgba(255,255,255,0.22)'
                    ].join(';');
                    rightCol.appendChild(mapShortBtn);

                    const mapLongBtn = document.createElement('span');
                    mapLongBtn.textContent = 'Map Long';
                    mapLongBtn.style.cssText = [
                        'padding:5px 11px',
                        'border-radius:7px',
                        'font-size:14px',
                        'font-weight:700',
                        'border:1px solid rgba(255,255,255,0.22)'
                    ].join(';');
                    rightCol.appendChild(mapLongBtn);

                    let clearBtn = null;
                    if (hasBindings) {
                        clearBtn = document.createElement('span');
                        clearBtn.textContent = 'Clear';
                        clearBtn.style.cssText = [
                            'padding:5px 11px',
                            'border-radius:7px',
                            'font-size:14px',
                            'font-weight:700',
                            'border:1px solid rgba(255,120,120,0.35)'
                        ].join(';');
                        rightCol.appendChild(clearBtn);
                    }

                    const itemIdx = items.length;
                    mapShortBtn.addEventListener('click', (ev) => {
                        ev.stopPropagation();
                        if (st.mode !== 'list') return;
                        st.focusIdx = itemIdx;
                        st.subCol = 0;
                        renderEditorState();
                        beginArmingLearn(act.id, act.label, 'short');
                    });
                    mapLongBtn.addEventListener('click', (ev) => {
                        ev.stopPropagation();
                        if (st.mode !== 'list') return;
                        st.focusIdx = itemIdx;
                        st.subCol = 1;
                        renderEditorState();
                        beginArmingLearn(act.id, act.label, 'long');
                    });
                    if (clearBtn) {
                        clearBtn.addEventListener('click', (ev) => {
                            ev.stopPropagation();
                            if (st.mode !== 'list') return;
                            st.focusIdx = itemIdx;
                            st.subCol = 2;
                            renderEditorState();
                            clearActionBindings(act.id, act.label);
                        });
                    }
                    row.addEventListener('click', (ev) => {
                        ev.stopPropagation();
                        if (st.mode !== 'list') return;
                        st.focusIdx = itemIdx;
                        st.subCol = 0;
                        renderEditorState();
                        beginArmingLearn(act.id, act.label, 'short');
                    });

                    row.appendChild(leftCol);
                    row.appendChild(rightCol);
                    list.appendChild(row);

                    items.push({
                        kind: 'action',
                        id: act.id,
                        label: act.label,
                        hasBindings,
                        colCount: hasBindings ? 3 : 2,
                        row,
                        badgeEls,
                        mapShortBtn,
                        mapLongBtn,
                        clearBtn
                    });
                }
            }
        }

        addSectionHeader('Session & Maintenance');

        if (st.daemonOnline) {
            const resetRow = document.createElement('div');
            resetRow.style.cssText = [
                'display:flex',
                'align-items:center',
                'justify-content:space-between',
                'padding:12px 14px',
                'border-radius:10px',
                'font-size:18px',
                'font-weight:700',
                'cursor:pointer'
            ].join(';');
            const resetLabel = document.createElement('span');
            resetLabel.textContent = st.resetArmed
                ? 'Confirm Reset: Press OK / Enter again to erase all remote bindings'
                : 'Reset All Custom Remote Bindings';
            resetRow.appendChild(resetLabel);
            const rIdx = items.length;
            resetRow.addEventListener('click', (ev) => {
                ev.stopPropagation();
                if (st.mode !== 'list') return;
                st.focusIdx = rIdx;
                activateFocusedEditorItem();
            });
            list.appendChild(resetRow);
            items.push({ kind: 'resetAll', id: 'resetAll', colCount: 1, row: resetRow, labelEl: resetLabel });
        }

        const closeRow = document.createElement('div');
        closeRow.style.cssText = [
            'display:flex',
            'align-items:center',
            'justify-content:space-between',
            'padding:12px 14px',
            'border-radius:10px',
            'font-size:18px',
            'font-weight:700',
            'cursor:pointer'
        ].join(';');
        const closeLabel = document.createElement('span');
        closeLabel.textContent = 'Close Keymap Editor';
        closeRow.appendChild(closeLabel);
        closeRow.addEventListener('click', (ev) => {
            ev.stopPropagation();
            closeKeymapEditor();
        });
        list.appendChild(closeRow);
        items.push({ kind: 'close', id: 'close', colCount: 1, row: closeRow });

        st.items = items;
        if (prevKey) {
            const foundIdx = items.findIndex((it) => `${it.kind}:${it.id || ''}` === prevKey);
            st.focusIdx = foundIdx >= 0 ? foundIdx : Math.min(st.focusIdx, Math.max(0, items.length - 1));
        } else {
            st.focusIdx = Math.min(st.focusIdx, Math.max(0, items.length - 1));
        }
        const curItem = st.items[st.focusIdx];
        const maxCol = curItem ? Math.max(0, (curItem.colCount || 1) - 1) : 0;
        if (st.subCol > maxCol) {
            st.subCol = 0;
        }
    }

    function renderEditorState() {
        if (!editorState) return;
        const st = editorState;

        const liveDevs = st.daemonStatus?.liveDevices || [];
        const holdMs = Number(st.daemonStatus?.longPressMs || 550);
        if (!st.daemonOnline) {
            st.subHeaderEl.textContent = 'Daemon offline • Press Esc or Back to close';
        } else {
            const devSummary = liveDevs.length
                ? liveDevs.map((d) => d.name).join(', ')
                : 'No input devices detected';
            st.subHeaderEl.textContent =
                `Devices: ${devSummary}  •  Up/Down: Move  •  Left/Right: Short / Long (${holdMs}ms) / Clear  •  OK: Select  •  Back: Close`;
        }

        if (st.mode === 'arming' || st.mode === 'learning') {
            st.bannerEl.style.display = 'flex';
            st.bannerEl.style.background = 'rgba(35,115,210,0.26)';
            st.bannerEl.style.border = '1px solid rgba(110,185,255,0.55)';
            const rem = st.mode === 'learning'
                ? Math.max(1, Math.ceil(Number(st.daemonStatus?.learn?.remainingSec || CONFIG.learnTimeoutSec)))
                : CONFIG.learnTimeoutSec;
            const pLabel = st.targetPressType === 'long' ? 'Long Press' : 'Short Press';
            st.bannerTextEl.textContent =
                `Tap remote button to assign "${st.targetActionLabel}" [${pLabel}] (${rem}s)…  Press Back or Esc to cancel.`;
        } else if (st.noticeText) {
            st.bannerEl.style.display = 'flex';
            st.bannerEl.style.background = st.noticeIsError ? 'rgba(185,45,45,0.25)' : 'rgba(40,140,80,0.25)';
            st.bannerEl.style.border = st.noticeIsError
                ? '1px solid rgba(255,120,120,0.45)'
                : '1px solid rgba(110,230,150,0.45)';
            st.bannerTextEl.textContent = st.noticeText;
        } else {
            st.bannerEl.style.display = 'none';
        }

        const listInteractive = st.mode === 'list';
        st.items.forEach((it, idx) => {
            const focused = listInteractive && idx === st.focusIdx;
            it.row.style.background = focused ? '#f1f1f1' : 'rgba(255,255,255,0.03)';
            it.row.style.color = focused ? '#0f0f0f' : '#f1f1f1';

            if (it.kind === 'action') {
                const shortSelected = focused && st.subCol === 0;
                const longSelected = focused && st.subCol === 1;
                const clearSelected = focused && st.subCol === 2 && !!it.clearBtn;

                it.mapShortBtn.style.background = shortSelected ? '#0f0f0f' : 'transparent';
                it.mapShortBtn.style.color = shortSelected ? '#ffffff' : (focused ? '#0f0f0f' : '#f1f1f1');
                it.mapShortBtn.style.borderColor = focused ? 'rgba(15,15,15,0.4)' : 'rgba(255,255,255,0.22)';

                it.mapLongBtn.style.background = longSelected ? '#0f0f0f' : 'transparent';
                it.mapLongBtn.style.color = longSelected ? '#ffffff' : (focused ? '#0f0f0f' : '#f1f1f1');
                it.mapLongBtn.style.borderColor = focused ? 'rgba(15,15,15,0.4)' : 'rgba(255,255,255,0.22)';

                if (it.clearBtn) {
                    it.clearBtn.style.background = clearSelected ? '#b71c1c' : 'transparent';
                    it.clearBtn.style.color = clearSelected ? '#ffffff' : (focused ? '#b71c1c' : '#ff9e9e');
                    it.clearBtn.style.borderColor = focused ? 'rgba(183,28,28,0.55)' : 'rgba(255,120,120,0.35)';
                }
                for (const bInfo of it.badgeEls) {
                    if (bInfo.isLong) {
                        bInfo.el.style.background = focused ? 'rgba(140,85,0,0.18)' : 'rgba(255,180,50,0.2)';
                        bInfo.el.style.color = focused ? '#5c3400' : '#ffd180';
                    } else {
                        bInfo.el.style.background = focused ? 'rgba(15,15,15,0.12)' : 'rgba(62,166,255,0.2)';
                        bInfo.el.style.color = focused ? '#0f0f0f' : '#7cc4ff';
                    }
                }
            } else if (it.kind === 'resetAll') {
                it.labelEl.textContent = st.resetArmed && focused
                    ? 'Confirm Reset: Press OK / Enter again to erase all remote bindings'
                    : 'Reset All Custom Remote Bindings';
                if (st.resetArmed && focused) {
                    it.row.style.background = '#ffb4b4';
                    it.row.style.color = '#3b0000';
                }
            }
        });

        if (listInteractive) {
            st.items[st.focusIdx]?.row?.scrollIntoView?.({ block: 'nearest' });
        }
    }

    function syncModeFromStatus(st, statusPayload, rebuildList = true) {
        if (!editorState || editorState !== st) return;
        st.daemonOnline = !!(statusPayload && statusPayload.ok);
        if (st.daemonOnline) {
            st.daemonStatus = statusPayload;
        }
        if (rebuildList) {
            buildEditorRows(st);
        }
        renderEditorState();
    }

    function scheduleEditorPoll(st, delayMs) {
        if (!editorState || editorState !== st) return;
        if (st.pollTimer) clearTimeout(st.pollTimer);
        st.pollTimer = setTimeout(() => pollDaemonState(st), delayMs);
    }

    async function pollDaemonState(st) {
        if (!editorState || editorState !== st) return;
        const res = await remapperApi('/status', 'GET');
        if (!editorState || editorState !== st) return;

        if (!res.ok) {
            st.daemonOnline = false;
            st.mode = 'list';
            buildEditorRows(st);
            renderEditorState();
            return;
        }

        st.daemonOnline = true;
        st.daemonStatus = res;

        if (st.mode === 'learning') {
            const lState = res.learn || {};
            if (lState.status === 'listening' || lState.status === 'saving') {
                renderEditorState();
                scheduleEditorPoll(st, 180);
                return;
            }
            if (lState.status === 'captured') {
                const cap = lState.captured;
                const pLabel = (cap?.pressType || st.targetPressType) === 'long' ? 'Long Press' : 'Short Press';
                st.noticeText = cap
                    ? `Mapped ${cap.keyName} (${cap.code}) [${pLabel}] on ${cap.deviceName} → ${st.targetActionLabel}`
                    : `Mapped button [${pLabel}] → ${st.targetActionLabel}`;
                st.noticeIsError = false;
                st.mode = 'list';
                buildEditorRows(st);
                renderEditorState();
                return;
            }
            st.mode = 'list';
            st.noticeText = formatLearnRejection(lState.reason || lState.status, lState.captured);
            st.noticeIsError = lState.status !== 'cancelled';
            buildEditorRows(st);
            renderEditorState();
            return;
        }
        renderEditorState();
    }

    function beginArmingLearn(actionId, actionLabel, pressType = 'short') {
        if (!editorState || !editorState.daemonOnline) return;
        const st = editorState;
        clearEditorTimers(st);
        st.resetArmed = false;
        st.mode = 'arming';
        st.targetActionId = actionId;
        st.targetActionLabel = actionLabel;
        st.targetPressType = pressType === 'long' ? 'long' : 'short';
        st.noticeText = '';
        renderEditorState();

        // Settle 220ms after Enter press so IR/Bluetooth OK button bounce finishes before EVIOCGRAB(1)
        st.armLearnTimer = setTimeout(async () => {
            if (!editorState || editorState !== st || st.mode !== 'arming') return;
            st.armLearnTimer = null;
            const res = await remapperApi('/learn/start', 'POST', {
                action: actionId,
                pressType: st.targetPressType,
                autoSave: true,
                timeoutSec: CONFIG.learnTimeoutSec
            });
            if (!editorState || editorState !== st) return;
            if (!res.ok) {
                st.mode = 'list';
                st.noticeText = `Could not start button capture (${res.error}).`;
                st.noticeIsError = true;
                renderEditorState();
                return;
            }
            st.daemonStatus = res;
            st.mode = 'learning';
            renderEditorState();
            scheduleEditorPoll(st, 180);
        }, 220);
    }

    async function clearActionBindings(actionId, actionLabel) {
        if (!editorState || !editorState.daemonOnline) return;
        const st = editorState;
        st.resetArmed = false;
        const res = await remapperApi('/keymap/unbind', 'POST', { action: actionId });
        if (!editorState || editorState !== st) return;
        if (!res.ok) {
            st.noticeText = `Failed to clear ${actionLabel} (${res.error}).`;
            st.noticeIsError = true;
            renderEditorState();
            return;
        }
        st.noticeText = `Cleared custom remote button(s) for "${actionLabel}".`;
        st.noticeIsError = false;
        syncModeFromStatus(st, res, true);
    }

    async function activateFocusedEditorItem() {
        if (!editorState || editorState.mode !== 'list') return;
        const st = editorState;
        const item = st.items[st.focusIdx];
        if (!item) return;

        if (item.kind === 'close') {
            closeKeymapEditor();
            return;
        }
        if (item.kind === 'resetAll') {
            if (!st.resetArmed) {
                st.resetArmed = true;
                renderEditorState();
                return;
            }
            st.resetArmed = false;
            const res = await remapperApi('/keymap/reset', 'POST', {});
            if (!editorState || editorState !== st) return;
            if (res.ok) {
                st.noticeText = 'All custom remote bindings reset to defaults.';
                st.noticeIsError = false;
                syncModeFromStatus(st, res, true);
            } else {
                st.noticeText = `Reset failed (${res.error}).`;
                st.noticeIsError = true;
                renderEditorState();
            }
            return;
        }
        if (item.kind === 'action') {
            if (st.subCol === 2 && item.hasBindings) {
                await clearActionBindings(item.id, item.label);
            } else if (st.subCol === 1) {
                beginArmingLearn(item.id, item.label, 'long');
            } else {
                beginArmingLearn(item.id, item.label, 'short');
            }
        }
    }

    async function openKeymapEditor(forceOpen = false) {
        if (isEditorOpen()) {
            if (!forceOpen) {
                closeKeymapEditor();
            }
            return;
        }
        if (isSettingsOverlayOpen()) {
            sendEscape();
        }
        if (isPickerOpen()) {
            closePicker();
        }

        const backdrop = document.createElement('div');
        backdrop.id = 'vtmod-keymap-editor';
        backdrop.style.cssText = [
            'position:fixed',
            'inset:0',
            'z-index:2147483646',
            'display:flex',
            'align-items:center',
            'justify-content:center',
            'padding:36px 48px',
            'background:rgba(0,0,0,0.68)',
            'box-sizing:border-box'
        ].join(';');

        const scale = uiScale();
        const panel = document.createElement('div');
        panel.style.cssText = [
            'zoom:' + scale,
            'width:100%',
            'max-width:1120px',
            'max-height:calc(86vh / ' + scale + ')',
            'display:flex',
            'flex-direction:column',
            'background:rgba(20,20,20,0.97)',
            'color:#f1f1f1',
            'border:1px solid rgba(255,255,255,0.16)',
            'border-radius:16px',
            'box-shadow:0 20px 60px rgba(0,0,0,0.75)',
            'padding:22px 24px',
            'font-family:Roboto,Arial,sans-serif',
            'box-sizing:border-box'
        ].join(';');

        const headerEl = document.createElement('div');
        headerEl.textContent = 'VacuumTube Mod — Remote Keymap Editor';
        headerEl.style.cssText = 'font-size:24px;font-weight:700;padding:0 8px 4px;';

        const subHeaderEl = document.createElement('div');
        subHeaderEl.textContent = 'Connecting to LibreELEC Remote Remapper…';
        subHeaderEl.style.cssText = [
            'font-size:14px',
            'color:#b8b8b8',
            'padding:0 8px 14px',
            'border-bottom:1px solid rgba(255,255,255,0.12)',
            'margin-bottom:10px'
        ].join(';');

        const bannerEl = document.createElement('div');
        bannerEl.style.cssText = [
            'display:none',
            'align-items:center',
            'justify-content:space-between',
            'gap:16px',
            'padding:12px 16px',
            'margin:0 4px 10px',
            'border-radius:10px',
            'font-size:17px',
            'font-weight:600'
        ].join(';');

        const bannerTextEl = document.createElement('div');
        bannerTextEl.style.cssText = 'flex:1;line-height:1.35;';
        bannerEl.appendChild(bannerTextEl);

        const listEl = document.createElement('div');
        listEl.style.cssText = [
            'overflow-y:auto',
            'display:flex',
            'flex-direction:column',
            'gap:5px',
            'padding:0 4px'
        ].join(';');

        backdrop.addEventListener('click', (ev) => {
            if (ev.target === backdrop && editorState?.mode === 'list') {
                closeKeymapEditor();
            }
        });

        panel.appendChild(headerEl);
        panel.appendChild(subHeaderEl);
        panel.appendChild(bannerEl);
        panel.appendChild(listEl);
        backdrop.appendChild(panel);
        (document.body || document.documentElement).appendChild(backdrop);

        const st = {
            backdrop,
            subHeaderEl,
            bannerEl,
            bannerTextEl,
            listEl,
            items: [],
            focusIdx: 0,
            subCol: 0,
            resetArmed: false,
            daemonOnline: false,
            daemonStatus: null,
            mode: 'list', // list | arming | learning
            targetActionId: '',
            targetActionLabel: '',
            targetPressType: 'short',
            noticeText: '',
            noticeIsError: false,
            pollTimer: null,
            armLearnTimer: null
        };
        editorState = st;

        const res = await remapperApi('/status', 'GET');
        if (editorState !== st) return;
        syncModeFromStatus(st, res.ok ? res : null, true);
    }

    window.vtOpenKeymapEditor = () => {
        if (!isEnabled()) return;
        openKeymapEditor(true);
    };
    window.addEventListener('vtmod:open-keymap-editor', () => {
        if (!isEnabled()) return;
        openKeymapEditor(true);
    });
    window.addEventListener('hashchange', closeKeymapEditor);

    function handleEditorKeydown(event) {
        if (!isEditorOpen()) return false;
        const st = editorState;
        const key = event.key;
        const lower = key === ' ' ? 'space' : String(key || '').toLowerCase();

        // Always block YouTube TV & playback shortcuts behind the modal
        event.preventDefault();
        event.stopImmediatePropagation();
        armKeyupSwallow();

        if (st.mode === 'arming' || st.mode === 'learning') {
            if (!event.repeat && isBackCloseKey(key)) {
                clearEditorTimers(st);
                st.mode = 'list';
                st.noticeText = 'Button capture cancelled.';
                st.noticeIsError = false;
                remapperApi('/learn/cancel', 'POST', {}).catch(() => {});
                renderEditorState();
            }
            return true;
        }

        const len = st.items.length;
        if (key === 'ArrowUp' && len > 0) {
            st.resetArmed = false;
            st.subCol = 0;
            st.focusIdx = (st.focusIdx - 1 + len) % len;
            renderEditorState();
            return true;
        }
        if (key === 'ArrowDown' && len > 0) {
            st.resetArmed = false;
            st.subCol = 0;
            st.focusIdx = (st.focusIdx + 1) % len;
            renderEditorState();
            return true;
        }
        if (key === 'ArrowRight') {
            const cur = st.items[st.focusIdx];
            if (cur && cur.kind === 'action') {
                const cols = cur.colCount || 2;
                st.subCol = (st.subCol + 1) % cols;
                renderEditorState();
            }
            return true;
        }
        if (key === 'ArrowLeft') {
            const cur = st.items[st.focusIdx];
            if (cur && cur.kind === 'action') {
                const cols = cur.colCount || 2;
                st.subCol = (st.subCol - 1 + cols) % cols;
                renderEditorState();
            }
            return true;
        }
        if (!event.repeat && (key === 'Delete' || lower === 'delete')) {
            const cur = st.items[st.focusIdx];
            if (cur && cur.kind === 'action' && cur.hasBindings) {
                clearActionBindings(cur.id, cur.label);
            }
            return true;
        }
        if (!event.repeat && (key === 'Enter' || lower === 'space')) {
            activateFocusedEditorItem();
            return true;
        }

        const isToggleShortcut =
            resolveAction(GLOBAL_MAP, event) === 'keymapEditor' ||
            (!isPlaybackActive() && (resolveAction(HOME_MAP, event) === 'keymapEditor' || resolveAction(DYNAMIC_HOME_MAP, event) === 'keymapEditor'));

        if (!event.repeat && (isBackCloseKey(key) || isToggleShortcut)) {
            closeKeymapEditor();
            return true;
        }
        return true;
    }

    // -------------------------------------------------------------------------
    // Action Registry, Compiled Maps & MediaSession Hook
    // -------------------------------------------------------------------------

    const ACTIONS = {
        vtSettings: {
            repeatable: false,
            canRun: () => typeof window.vtOpenSettingsOverlay === 'function',
            run: () => window.vtOpenSettingsOverlay()
        },
        vtSettingsHome: {
            repeatable: false,
            canRun: () => typeof window.vtOpenSettingsOverlay === 'function',
            run: () => window.vtOpenSettingsOverlay()
        },
        keymapEditor: {
            repeatable: false,
            run: () => openKeymapEditor()
        },
        screenshot: {
            repeatable: false,
            run: () => require('./screenshot').take()
        },
        stop: {
            repeatable: false,
            run: () => sendEscape()
        },
        play: {
            repeatable: false,
            run: (_player, video) => {
                if (video && video.paused) {
                    const p = video.play();
                    if (p && typeof p.catch === 'function') p.catch(() => {});
                }
            }
        },
        playPause: {
            repeatable: false,
            run: (_player, video) => {
                if (!video) return;
                if (video.paused) {
                    const p = video.play();
                    if (p && typeof p.catch === 'function') p.catch(() => {});
                } else {
                    video.pause();
                }
            }
        },
        stepForward: {
            repeatable: true,
            run: (player, video) => seekBy(player, video, CONFIG.seekStepSec)
        },
        stepBack: {
            repeatable: true,
            run: (player, video) => seekBy(player, video, -CONFIG.seekStepSec)
        },
        smallStepBack: {
            repeatable: false,
            run: (player, video) => seekBy(player, video, -CONFIG.smallStepBackSec)
        },
        bigStepForward: {
            repeatable: true,
            run: (player, video) => seekBy(player, video, CONFIG.bigStepSec)
        },
        bigStepBack: {
            repeatable: true,
            run: (player, video) => seekBy(player, video, -CONFIG.bigStepSec)
        },
        nextChapter: {
            repeatable: false,
            run: (player, video) => jumpChapter(player, video, 1)
        },
        prevChapter: {
            repeatable: false,
            run: (player, video) => jumpChapter(player, video, -1)
        },
        toggleSubtitles: {
            repeatable: false,
            run: (player) => toggleSubtitles(player)
        },
        subtitlePicker: {
            repeatable: false,
            run: (player) => openSubtitlePicker(player)
        },
        audioPicker: {
            repeatable: false,
            run: (player) => openAudioPicker(player)
        },
        speedUp: {
            repeatable: false,
            run: (player, video) => stepPlaybackRate(player, video, 1)
        },
        speedDown: {
            repeatable: false,
            run: (player, video) => stepPlaybackRate(player, video, -1)
        },
        statsForNerds: {
            repeatable: false,
            run: (player) => toggleStatsForNerds(player)
        },
        playerSettings: {
            repeatable: false,
            run: () => openPlayerSettings()
        },
        volumeUp: {
            repeatable: true,
            run: (player, video) => adjustVolume(player, video, CONFIG.volumeStep)
        },
        volumeDown: {
            repeatable: true,
            run: (player, video) => adjustVolume(player, video, -CONFIG.volumeStep)
        },
        mute: {
            repeatable: false,
            run: (player, video) => toggleMute(player, video)
        }
    };

    function populateCompiledMap(map, sectionObj, sectionName, bypassVolumeGate = false) {
        if (!sectionObj || typeof sectionObj !== 'object') return map;

        for (const [actionName, rawSpecs] of Object.entries(sectionObj)) {
            if (!Object.prototype.hasOwnProperty.call(ACTIONS, actionName)) {
                console.warn(`[KodiRemappableKeymap] Unknown action "${actionName}" in KEYMAP.${sectionName}`);
                continue;
            }
            if (!bypassVolumeGate && !CONFIG.enableVolumeKeys && VOLUME_ACTIONS.has(actionName)) continue;

            const specs = Array.isArray(rawSpecs) ? rawSpecs : [rawSpecs];
            for (const spec of specs) {
                if (spec === null || spec === undefined || spec === '') continue;
                const combo = normalizeComboSpec(spec);
                if (!combo) {
                    console.warn(`[KodiRemappableKeymap] Invalid key spec "${spec}" for KEYMAP.${sectionName}.${actionName}`);
                    continue;
                }
                if (map.has(combo) && map.get(combo) !== actionName) {
                    console.warn(
                        `[KodiRemappableKeymap] Duplicate key "${combo}" in KEYMAP.${sectionName}: "${actionName}" overrides "${map.get(combo)}"`
                    );
                }
                map.set(combo, actionName);
            }
        }
        return map;
    }

    function compileSection(sectionObj, virtualObj, sectionName) {
        const map = new Map();
        populateCompiledMap(map, sectionObj, sectionName, false);
        populateCompiledMap(map, virtualObj, `${sectionName}:daemon`, true);
        return map;
    }

    const GLOBAL_MAP = compileSection(KEYMAP.global, DAEMON_SINGLE_KEYS.global, 'global');
    const HOME_MAP = compileSection(KEYMAP.home, DAEMON_SINGLE_KEYS.home, 'home');
    const PLAYBACK_MAP = compileSection(KEYMAP.playback, DAEMON_SINGLE_KEYS.playback, 'playback');

    function claimMediaTrackDedupeSlot(mediaKey) {
        const now = performance.now();
        if (now - lastMediaTrackHandledAt[mediaKey] < 180) return false;
        lastMediaTrackHandledAt[mediaKey] = now;
        return true;
    }

    function installMediaSessionOverride() {
        if (!CONFIG.enableMediaSessionChapters) return;
        const hasNext = PLAYBACK_MAP.has('mediatracknext');
        const hasPrev = PLAYBACK_MAP.has('mediatrackprevious');
        if (!hasNext && !hasPrev) return;

        const ms = navigator.mediaSession;
        if (!ms || typeof ms.setActionHandler !== 'function' || ms.setActionHandler.__vtStdChaptersHooked) return;

        const origSetActionHandler = ms.setActionHandler.bind(ms);
        const upstreamHandlers = { nexttrack: null, previoustrack: null };

        const makeTrackHandler = (mediaKey, msAction) => (...args) => {
            if (!isEnabled()) {
                return typeof upstreamHandlers[msAction] === 'function'
                    ? upstreamHandlers[msAction](...args)
                    : undefined;
            }
            if (!isPlaybackActive() || isSettingsOverlayOpen() || isEditorOpen() || isPickerOpen()) return;
            const actionName = PLAYBACK_MAP.get(mediaKey);
            const def = actionName ? ACTIONS[actionName] : null;
            if (!def) return;
            if (typeof def.canRun === 'function' && !def.canRun()) return;
            if (!claimMediaTrackDedupeSlot(mediaKey)) return;
            const player = getPlayer();
            const video = getVideo(player);
            def.run(player, video);
        };

        ms.setActionHandler = function (action, handler) {
            if (action === 'nexttrack' && hasNext) {
                upstreamHandlers.nexttrack = handler || null;
                return origSetActionHandler('nexttrack', handler ? makeTrackHandler('mediatracknext', 'nexttrack') : null);
            }
            if (action === 'previoustrack' && hasPrev) {
                upstreamHandlers.previoustrack = handler || null;
                return origSetActionHandler('previoustrack', handler ? makeTrackHandler('mediatrackprevious', 'previoustrack') : null);
            }
            return origSetActionHandler(action, handler);
        };
        ms.setActionHandler.__vtStdChaptersHooked = true;

        try {
            if (hasNext) origSetActionHandler('nexttrack', makeTrackHandler('mediatracknext', 'nexttrack'));
            if (hasPrev) origSetActionHandler('previoustrack', makeTrackHandler('mediatrackprevious', 'previoustrack'));
        } catch {}
    }

    installMediaSessionOverride();

    function resolvePlaybackAction(event) {
        return resolveAction(PLAYBACK_MAP, event) || resolveAction(DYNAMIC_PLAYBACK_MAP, event);
    }

    function resolveHomeAction(event) {
        return resolveAction(HOME_MAP, event) || resolveAction(DYNAMIC_HOME_MAP, event);
    }

    function handlePickerKeydown(event) {
        if (!isPickerOpen()) return false;

        const key = event.key;
        const lower = key === ' ' ? 'space' : String(key || '').toLowerCase();

        if (key === 'ArrowUp') {
            event.preventDefault();
            event.stopImmediatePropagation();
            const len = pickerState.rows.length;
            pickerState.focusIdx = (pickerState.focusIdx - 1 + len) % len;
            renderPickerFocus();
            return true;
        }
        if (key === 'ArrowDown') {
            event.preventDefault();
            event.stopImmediatePropagation();
            const len = pickerState.rows.length;
            pickerState.focusIdx = (pickerState.focusIdx + 1) % len;
            renderPickerFocus();
            return true;
        }
        if (key === 'Enter' || lower === 'space') {
            event.preventDefault();
            event.stopImmediatePropagation();
            armKeyupSwallow();
            if (!event.repeat) {
                const { focusIdx, onSelect } = pickerState;
                closePicker();
                onSelect(focusIdx);
            }
            return true;
        }

        const playbackAction = resolvePlaybackAction(event);
        const isToggleClose =
            (pickerState.kind === 'subtitle' && playbackAction === 'subtitlePicker') ||
            (pickerState.kind === 'audio' && playbackAction === 'audioPicker');
        const isStopClose = playbackAction === 'stop';

        if (isBackCloseKey(key) || isStopClose || isToggleClose) {
            event.preventDefault();
            event.stopImmediatePropagation();
            armKeyupSwallow();
            if (!event.repeat) {
                closePicker();
            }
            return true;
        }
        if (key === 'ArrowLeft' || key === 'ArrowRight') {
            event.preventDefault();
            event.stopImmediatePropagation();
            return true;
        }
        return false;
    }

    function dispatchMappedAction(actionName, event, getMediaTargets, isPlaybackScope) {
        const def = ACTIONS[actionName];
        if (!def) return false;
        if (typeof def.canRun === 'function' && !def.canRun()) return false;

        event.preventDefault();
        event.stopImmediatePropagation();

        if (event.repeat && !def.repeatable) return true;

        if (isPlaybackScope && !event.repeat && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
            const rawLower = normalizeKeyToken(String(event.key || ''));
            if (rawLower === 'mediatracknext' || rawLower === 'mediatrackprevious') {
                if (!claimMediaTrackDedupeSlot(rawLower)) return true;
            }
        }

        const { player, video } = getMediaTargets();
        def.run(player, video);
        return true;
    }

    // -------------------------------------------------------------------------
    // Main Keyboard Listeners
    // -------------------------------------------------------------------------

    document.addEventListener('keydown', (event) => {
        if (!isEnabled()) return;
        if (isEditorOpen()) {
            if (isSettingsOverlayOpen()) {
                closeKeymapEditor();
            } else if (handleEditorKeydown(event)) {
                return;
            }
        }
        if (isPickerOpen()) {
            if (isSettingsOverlayOpen() || !isPlaybackActive()) {
                closePicker();
            } else if (handlePickerKeydown(event)) {
                return;
            }
        }
        if (isSettingsOverlayOpen() || isTypingTarget(event.target)) return;

        let cachedTargets = null;
        const getMediaTargets = () => {
            if (!cachedTargets) {
                const player = getPlayer();
                cachedTargets = { player, video: getVideo(player) };
            }
            return cachedTargets;
        };

        if (!isSearchOrKeyboardActive()) {
            const globalAction = resolveAction(GLOBAL_MAP, event);
            if (globalAction && dispatchMappedAction(globalAction, event, getMediaTargets, false)) {
                return;
            }
        }

        if (!isPlaybackActive()) {
            if (!isSearchOrKeyboardActive()) {
                const homeAction = resolveHomeAction(event);
                if (homeAction) {
                    dispatchMappedAction(homeAction, event, getMediaTargets, false);
                }
            }
            return;
        }

        const playbackAction = resolvePlaybackAction(event);
        if (playbackAction) {
            dispatchMappedAction(playbackAction, event, getMediaTargets, true);
        }
    }, true);

    document.addEventListener('keyup', (event) => {
        if (!isEnabled()) return;
        if (isEditorOpen() || isPickerOpen() || performance.now() < swallowKeyupUntil) {
            event.preventDefault();
            event.stopImmediatePropagation();
            return;
        }
        if (!isPlaybackActive() || isSettingsOverlayOpen() || isTypingTarget(event.target)) return;
        const key = normalizeKeyToken(String(event.key || ''));
        if ((key === 'mediatracknext' || key === 'mediatrackprevious') && resolvePlaybackAction(event)) {
            event.preventDefault();
            event.stopImmediatePropagation();
        }
    }, true);

    ipcRenderer.on('config-update', () => {
        syncEditorMarker();
        if (isEnabled()) {
            remapperApi('/status', 'GET').catch(() => {});
        }
    });
};
