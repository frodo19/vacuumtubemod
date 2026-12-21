#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026-present Team LibreELEC (https://libreelec.tv)

import glob
import json
import os
import re
import signal
import socket
import subprocess
import sys
import time

STATE = os.environ.get(
    'VTMOD_HDR_STATE_FILE',
    '/storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/hdr_state',
)
KODI_GUISETTINGS = os.environ.get(
    'VTMOD_KODI_GUISETTINGS',
    '/storage/.kodi/userdata/guisettings.xml',
)
LOG = '/tmp/vtmod-hdr-watcher.log'

NTSC_PAIRS = {
    23.976: 24.0,
    24.0: 23.976,
    29.97: 30.0,
    30.0: 29.97,
    59.94: 60.0,
    60.0: 59.94,
    119.88: 120.0,
    120.0: 119.88,
}


def get_max_bitdepth() -> int:
    """Honor Kodi's videoscreen.maxbpc setting (0=Auto, 1=8-bit, 2=10-bit, 3=12-bit)."""
    try:
        with open(KODI_GUISETTINGS, encoding='utf-8', errors='replace') as f:
            xml = f.read()
        m = re.search(r'<setting id="videoscreen\.maxbpc"[^>]*>(\d+)</setting>', xml)
        if m and m.group(1) == '1':
            return 8
    except OSError:
        pass
    return 10


def find_sock() -> str | None:
    rt = f'/run/user/{os.getuid()}/hypr'
    socks = glob.glob(f'{rt}/*/.socket.sock') + glob.glob('/tmp/hypr/*/.socket.sock')
    return max(socks, key=os.path.getmtime) if socks else None


def hypr_cmd(sock_path: str, cmd: str) -> str:
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as s:
        s.settimeout(1.0)
        s.connect(sock_path)
        s.sendall(cmd.encode())
        chunks = []
        while True:
            chunk = s.recv(4096)
            if not chunk:
                break
            chunks.append(chunk)
        return b''.join(chunks).decode(errors='replace').strip()


def format_rr(val: float) -> str:
    return f'{val:.2f}'.rstrip('0').rstrip('.')


def parse_state() -> tuple[str, str | None, int]:
    """Return (cm, fps_token, audio_channels) where fps_token is None (fixed), 'auto', or numeric."""
    try:
        with open(STATE) as f:
            raw = f.read().strip()
        if not raw:
            return 'srgb', None, 2
        parts = raw.split()
        cm = 'hdr' if parts[0] == 'hdr' else 'srgb'
        raw_fps = parts[1] if len(parts) > 1 else None
        fps_token = None if raw_fps in (None, 'fixed') else raw_fps
        audio_channels = 6 if (len(parts) > 2 and parts[2] == '6') else 2
        return cm, fps_token, audio_channels
    except OSError:
        return 'srgb', None, 2


_ELD_NOTED: int | None = None
_FORCE_2CH = False  # the downmix sink could not be set up -> stay on plain 2ch


def parse_eld_channels(text: str, wanted: str) -> int | None:
    """Highest channel count of the short audio descriptors of one coding type (e.g. 'LPCM', 'AC-3'), None if
    the ELD is not valid or lists none."""
    if not re.search(r'eld_valid\s+1', text):
        return None
    best = None
    coding = None
    for line in text.splitlines():
        m = re.match(r'\s*sad\d+_coding_type\s+\[0x[0-9a-fA-F]+\]\s+(\S+)', line)
        if m:
            coding = m.group(1)
            continue
        m = re.match(r'\s*sad\d+_channels\s+(\d+)', line)
        if m and coding == wanted:
            n = int(m.group(1))
            best = n if best is None else max(best, n)
    return best


def parse_eld_pcm_channels(text: str) -> int | None:
    return parse_eld_channels(text, 'LPCM')


def eld_max_channels(wanted: str) -> int | None:
    best = None
    for path in glob.glob('/proc/asound/card*/eld#*'):
        try:
            with open(path) as f:
                n = parse_eld_channels(f.read(), wanted)
        except OSError:
            continue
        if n is not None:
            best = n if best is None else max(best, n)
    return best


def eld_max_pcm_channels() -> int | None:
    return eld_max_channels('LPCM')


# 5.1 -> 2.0 downmix for displays that take only 2 channels of PCM (the TV would drop centre/surround/LFE).
# Channel order of the 6ch sink: FL FR RL RR FC LFE. Gains: front, centre, surround, LFE (sum kept low to avoid clipping).
DOWN_PCM = 'vtmod_down'
DOWN_DEFAULTS = {'front': 50, 'center': 40, 'surround': 50, 'lfe': 25}  # percent
SETTINGS_FILE = os.environ.get(
    'VTMOD_SETTINGS_FILE',
    '/storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/settings.xml',
)
_SETTINGS_MTIME: float | None = None


def settings_mtime() -> float | None:
    try:
        return os.stat(SETTINGS_FILE).st_mtime
    except OSError:
        return None


def read_down_gains() -> dict[str, float]:
    """Gains (0..1) from the add-on settings (percent sliders); defaults if missing or invalid."""
    try:
        with open(SETTINGS_FILE, encoding='utf-8', errors='replace') as f:
            xml = f.read()
    except OSError:
        xml = ''
    gains = {}
    for key, default in DOWN_DEFAULTS.items():
        m = re.search(r'<setting id="down_' + key + r'"[^>]*>\s*(-?\d+)\s*</setting>', xml)
        val = int(m.group(1)) if m else default
        gains[key] = round(max(0, min(100, val)) / 100.0, 3)
    return gains
ASOUND_CONF = os.environ.get('VTMOD_ASOUND_CONF', '/storage/.config/asound.conf')
DOWN_BEGIN = '# >>> vtmod downmix (managed by flatpak.vacuumtubemod, do not edit)'
DOWN_END = '# <<< vtmod downmix'


def downmix_block(alsa_dev: str) -> str:
    g = read_down_gains()
    dev = alsa_dev.replace('\\', '\\\\').replace('"', '\\"')
    return (
        f'{DOWN_BEGIN}\n'
        f'pcm.{DOWN_PCM} {{\n'
        f'    type route\n'
        f'    slave {{\n        pcm "{dev}"\n        channels 2\n    }}\n'
        f'    ttable.0.0 {g["front"]}\n    ttable.1.1 {g["front"]}\n'
        f'    ttable.2.0 {g["surround"]}\n    ttable.3.1 {g["surround"]}\n'
        f'    ttable.4.0 {g["center"]}\n    ttable.4.1 {g["center"]}\n'
        f'    ttable.5.0 {g["lfe"]}\n    ttable.5.1 {g["lfe"]}\n'
        f'}}\n'
        f'{DOWN_END}\n'
    )


def write_downmix_conf(alsa_dev: str) -> tuple[bool, bool]:
    """Put (or refresh) our own block in asound.conf, everything else in the file stays untouched."""
    try:
        old = ''
        if os.path.exists(ASOUND_CONF):
            with open(ASOUND_CONF) as f:
                old = f.read()
        rest = re.sub(re.escape(DOWN_BEGIN) + r'.*?' + re.escape(DOWN_END) + r'\n?', '', old, flags=re.S)
        if rest and not rest.endswith('\n'):
            rest += '\n'
        text = rest + downmix_block(alsa_dev)
        changed = text != old
        if changed:
            os.makedirs(os.path.dirname(ASOUND_CONF), exist_ok=True)
            tmp = ASOUND_CONF + '.vtmod.tmp'
            with open(tmp, 'w') as f:
                f.write(text)
            os.replace(tmp, ASOUND_CONF)
        return True, changed
    except OSError as e:
        with open(LOG, 'a') as f:
            f.write(f"{time.strftime('%H:%M:%S')} audio: cannot write {ASOUND_CONF}: {e}\n")
        return False, False


DATA_DIR = os.path.dirname(os.path.dirname(STATE))  # .../addon_data/flatpak.vacuumtubemod (STATE is in userData/)


def find_ffmpeg() -> str | None:
    """An own /storage/ffmpeg wins, then the copy the add-on downloaded."""
    for path in (os.environ.get('VTMOD_FFMPEG', ''), '/storage/ffmpeg', os.path.join(DATA_DIR, 'ffmpeg')):
        if path and os.access(path, os.X_OK):
            return path
    return None


AC3_PCM_PARAMS = 'AES0=0x06,AES1=0x82,AES2=0x00,AES3=0x02'  # non-audio (IEC 61937), 48 kHz
CH_MAP = 'front-left,front-right,rear-left,rear-right,front-center,lfe'
AC3_CH_MAP = 'front-left,front-right,front-center,lfe,side-left,side-right'  # what Chromium sends for 5.1
_MODE = 'plain'  # 'plain' | 'down' | 'ac3'
_AC3_DISABLED = False
_AC3_FAILS: list[float] = []
_BRIDGE: subprocess.Popen | None = None


def read_setting_int(key: str, default: int = 0) -> int:
    try:
        with open(SETTINGS_FILE, encoding='utf-8', errors='replace') as f:
            xml = f.read()
    except OSError:
        return default
    m = re.search(r'<setting id="' + key + r'"[^>]*>\s*(-?\d+)\s*</setting>', xml)
    return int(m.group(1)) if m else default


def ac3_possible(alsa_dev: str) -> bool:
    if _AC3_DISABLED or read_setting_int('audio_mode') != 1:
        return False
    if not alsa_dev.startswith('hdmi:') or find_ffmpeg() is None:
        return False
    n = eld_max_channels('AC-3')
    return n is not None and n >= 6


def log_line(msg: str) -> None:
    with open(LOG, 'a') as f:
        f.write(f"{time.strftime('%H:%M:%S')} {msg}\n")


def stop_bridge() -> None:
    global _BRIDGE
    if _BRIDGE is not None:
        try:
            _BRIDGE.terminate()
            _BRIDGE.wait(timeout=3)
        except Exception:
            try:
                _BRIDGE.kill()
            except Exception:
                pass
        _BRIDGE = None


def start_bridge(alsa_dev: str) -> None:
    global _BRIDGE
    stop_bridge()
    env = dict(os.environ)
    env['VTMOD_AC3_PCM'] = f'{alsa_dev},{AC3_PCM_PARAMS}'
    env['VTMOD_FFMPEG'] = find_ffmpeg() or ''
    bridge = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'ac3-bridge.py')
    _BRIDGE = subprocess.Popen([sys.executable, bridge], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def bridge_alive() -> bool:
    return _BRIDGE is not None and _BRIDGE.poll() is None


def plan_mode(target_channels: int, alsa_dev: str) -> str:
    if target_channels != 6:
        return 'plain'
    n = eld_max_pcm_channels()
    if n is None or n >= 6:
        return 'plain'
    global _ELD_NOTED
    if _ELD_NOTED != n:
        _ELD_NOTED = n
        log_line(f'audio: display takes only {n}ch PCM')
    return 'ac3' if ac3_possible(alsa_dev) else 'down'


def pactl_modules() -> list[tuple[str, str, str]]:
    """(id, module, args) of our vtmod modules."""
    out = subprocess.check_output(
        ['pactl', 'list', 'short', 'modules'], text=True, stderr=subprocess.DEVNULL, timeout=2.0
    )
    mods = []
    for line in out.splitlines():
        cols = line.split('\t')
        if len(cols) >= 3 and cols[1] in ('module-alsa-sink', 'module-null-sink') and 'name=vtmod' in cols[2]:
            mods.append((cols[0], cols[1], cols[2]))
    return mods


def pactl_load(args: list[str]):
    return subprocess.run(['pactl', 'load-module', *args], capture_output=True, text=True, timeout=4.0)


def apply_audio_channels(target_channels: int, last_channels: int | None) -> int | None:
    global _FORCE_2CH, _MODE, _SETTINGS_MTIME, _AC3_DISABLED
    if _FORCE_2CH and target_channels == 6:
        target_channels = 2

    bridge_dead = _MODE == 'ac3' and not bridge_alive()
    if bridge_dead:
        now = time.monotonic()
        _AC3_FAILS[:] = [t for t in _AC3_FAILS if now - t < 60] + [now]
        log_line(f'audio: AC-3 bridge stopped ({len(_AC3_FAILS)}); see /tmp/vtmod-ac3-bridge.log')
        if len(_AC3_FAILS) >= 3:
            _AC3_DISABLED = True
            log_line('audio: AC-3 disabled until restart, using the downmix')
    settings_changed = _MODE in ('down', 'ac3') and settings_mtime() != _SETTINGS_MTIME
    if target_channels == last_channels and not settings_changed and not bridge_dead:
        return last_channels

    kodi_dev = os.environ.get('KODI_AUDIO_DEVICE', '')
    if not kodi_dev.startswith('ALSA:'):
        return target_channels
    alsa_dev = kodi_dev[5:] or 'sysdefault'

    try:
        mods = pactl_modules()
    except Exception as e:
        log_line(f'audio pactl list err={e}')
        return last_channels

    mode = plan_mode(target_channels, alsa_dev)
    conf_changed = False
    if mode == 'down':
        _SETTINGS_MTIME = settings_mtime()
        ok, conf_changed = write_downmix_conf(alsa_dev)
        if not ok:
            mode, target_channels, _FORCE_2CH = 'plain', 2, True
    elif mode == 'ac3':
        _SETTINGS_MTIME = settings_mtime()

    if mode == 'ac3':
        want_mod, want_dev = 'module-null-sink', ''
    else:
        want_mod, want_dev = 'module-alsa-sink', (DOWN_PCM if mode == 'down' else alsa_dev)

    def args_match(m: tuple[str, str, str]) -> bool:
        m_ch = re.search(r'\bchannels=(\d+)', m[2])
        m_dev = re.search(r'\bdevice=(\S+)', m[2])
        return (
            m[1] == want_mod
            and (int(m_ch.group(1)) if m_ch else None) == (6 if mode == 'ac3' else target_channels)
            and (want_mod == 'module-null-sink' or (m_dev.group(1) if m_dev else '') == want_dev)
        )

    if (
        len(mods) == 1
        and args_match(mods[0])
        and not conf_changed
        and not (mode == 'ac3' and not bridge_alive())
        and not (mode == 'ac3' and settings_changed)
    ):
        _MODE = mode
        return target_channels

    stop_bridge()
    for mod_id, _, _ in mods:
        subprocess.run(['pactl', 'unload-module', mod_id], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=2.0)

    def load_alsa(dev: str, channels: int, with_map: bool):
        args = ['module-alsa-sink', f'device={dev}', 'name=vtmod', f'channels={channels}']
        if with_map:
            args.append(f'channel_map={CH_MAP}')
        return pactl_load(args)

    res = None
    if mode == 'ac3':
        res = pactl_load(['module-null-sink', 'sink_name=vtmod', 'channels=6', f'channel_map={AC3_CH_MAP}', 'rate=48000'])
        if res.returncode == 0:
            subprocess.run(['pactl', 'set-default-sink', 'vtmod'], capture_output=True, timeout=2.0)
            start_bridge(alsa_dev)
        else:
            log_line(f'audio AC-3 sink failed: {res.stderr.strip()} -> downmix')
            _AC3_DISABLED = True
            mode = 'down'
            _SETTINGS_MTIME = settings_mtime()
            ok, _ = write_downmix_conf(alsa_dev)
            want_dev = DOWN_PCM
            if not ok:
                mode, target_channels, _FORCE_2CH = 'plain', 2, True
                want_dev = alsa_dev
            res = None
    if res is None:
        res = load_alsa(want_dev, 6 if mode == 'down' else target_channels, mode == 'down')
        if mode == 'down' and res.returncode != 0:
            log_line(f'audio downmix sink failed: {res.stderr.strip()} -> plain 2ch')
            mode, target_channels, _FORCE_2CH = 'plain', 2, True
            res = load_alsa(alsa_dev, 2, False)
    if res.returncode == 0:
        _MODE = mode
        label = {'down': ' (downmix)', 'ac3': ' (AC-3)', 'plain': ''}[mode]
        log_line(f'audio channels={target_channels}{label} -> mod {res.stdout.strip()}')
        return target_channels

    log_line(f'audio load failed (ch={target_channels}): {res.stderr.strip()}')
    return last_channels


def _terminate(*_args) -> None:
    stop_bridge()
    sys.exit(0)


def get_available_rates(available_modes: list[str], w: int, h: int) -> list[tuple[float, str]]:
    prefix = f'{w}x{h}@'
    rates: list[tuple[float, str]] = []
    for entry in available_modes:
        if entry.startswith(prefix):
            m = re.match(r'^(\d+)x(\d+)@([0-9.]+)', entry)
            if m:
                r_str = m.group(3)
                rates.append((float(r_str), r_str))
    return rates


def find_mode_rate(rates: list[tuple[float, str]], target: float, tol: float = 0.05) -> str | None:
    matches = [r for r in rates if abs(r[0] - target) <= tol]
    if matches:
        return min(matches, key=lambda r: abs(r[0] - target))[1]
    return None


def get_compatible_mode_rr(
    available_modes: list[str],
    w: int,
    h: int,
    cur_rr_val: float,
    cur_rr: str,
    target_fps: float,
) -> str | None:
    """Return exact available mode rate string if cur_rr_val is an exact integer multiple of target_fps."""
    rates = get_available_rates(available_modes, w, h)

    # Exact-family compatibility (no 1000/1001 cross-family mixing)
    families: tuple[tuple[float, tuple[float, ...]], ...] = (
        (120.0, (120.0, 60.0, 30.0, 24.0)),
        (119.88, (119.88, 59.94, 29.97, 23.976)),
        (100.0, (100.0, 50.0, 25.0)),
        (60.0, (60.0, 30.0)),
        (59.94, (59.94, 29.97)),
        (50.0, (50.0, 25.0)),
        (24.0, (24.0,)),
        (23.98, (23.976,)),
    )
    for mode_hz, supported_fps in families:
        if abs(cur_rr_val - mode_hz) <= 0.05:
            if any(abs(target_fps - f) <= 0.02 for f in supported_fps):
                return find_mode_rate(rates, mode_hz, tol=0.05) or cur_rr
            return None

    return None


def pick_best_mode_rr(
    available_modes: list[str],
    w: int,
    h: int,
    target_fps: float | None,
    fallback_rr: str,
) -> str:
    if target_fps is None:
        return fallback_rr

    rates = get_available_rates(available_modes, w, h)
    if not rates:
        return fallback_rr

    # Minimal covering sets (exact integer multiples first; avoid 25/29.97/30Hz)
    preferences: tuple[tuple[float, float, tuple[float, ...]], ...] = (
        (23.976, 0.02, (119.88, 23.98, 120.0, 24.0)),
        (24.0, 0.02, (120.0, 24.0, 119.88, 23.98)),
        (25.0, 0.02, (100.0, 50.0, 25.0)),
        (29.97, 0.02, (119.88, 59.94, 120.0, 60.0, 29.97)),
        (30.0, 0.02, (120.0, 60.0, 119.88, 59.94, 30.0)),
        (50.0, 0.02, (100.0, 50.0)),
        (59.94, 0.02, (119.88, 59.94, 120.0, 60.0)),
        (60.0, 0.02, (120.0, 60.0, 119.88, 59.94)),
        (100.0, 0.05, (100.0, 50.0)),
        (119.88, 0.05, (119.88, 59.94, 120.0, 60.0)),
        (120.0, 0.05, (120.0, 60.0, 119.88, 59.94)),
    )
    for fps_ref, tol, cand_order in preferences:
        if abs(target_fps - fps_ref) <= tol:
            for cand in cand_order:
                matched = find_mode_rate(rates, cand, tol=0.05)
                if matched is not None:
                    return matched
            return fallback_rr

    # Fallback for uncommon framerates: exact match, then integer multiple
    exact = find_mode_rate(rates, target_fps, tol=0.05)
    if exact is not None:
        return exact

    for mult in (2, 3, 4, 5):
        mult_match = find_mode_rate(rates, target_fps * mult, tol=0.1)
        if mult_match is not None:
            return mult_match

    return fallback_rr


def apply_display_state(
    sock_path: str,
    cm: str,
    fps_token: str | None,
    bitdepth: int,
    default_rr_by_out: dict[str, str],
    last_applied: tuple[str, str, str, int] | None,
    session_state: dict[str, bool],
) -> tuple[str, str, str, int] | None:
    monitors = json.loads(hypr_cmd(sock_path, 'j/monitors'))
    if not monitors:
        return last_applied

    m = next((x for x in monitors if x.get('focused')), monitors[0])
    out = m.get('name', 'HDMI-A-1')
    w, h = int(m.get('width', 3840)), int(m.get('height', 2160))
    cur_rr_val = float(m.get('refreshRate', 60))
    x, y = int(m.get('x', 0)), int(m.get('y', 0))
    scale = f"{float(m.get('scale', 1)):g}"
    available = m.get('availableModes') or []
    rates = get_available_rates(available, w, h)
    cur_rr = find_mode_rate(rates, cur_rr_val, tol=0.05) or format_rr(cur_rr_val)

    if out not in default_rr_by_out:
        default_rr_by_out[out] = cur_rr
    default_rr = default_rr_by_out[out]

    if fps_token is None:
        target_rr = cur_rr
    elif fps_token == 'auto':
        # Lazy return: stay in any fluid UI mode (>=50Hz); only exit 23.98/24Hz
        if cur_rr_val >= 49.0:
            target_rr = cur_rr
        elif abs(cur_rr_val - 23.98) <= 0.05:
            target_rr = pick_best_mode_rr(available, w, h, 59.94, default_rr)
        else:
            target_rr = pick_best_mode_rr(available, w, h, 60.0, default_rr)
    else:
        try:
            target_fps = float(fps_token)
        except ValueError:
            target_fps = None
        if target_fps is not None:
            session_state['played_video'] = True
            compat_rr = get_compatible_mode_rr(available, w, h, cur_rr_val, cur_rr, target_fps)
            if compat_rr is not None:
                target_rr = compat_rr
            else:
                target_rr = pick_best_mode_rr(available, w, h, target_fps, default_rr)
        else:
            target_rr = default_rr

    desired = (out, cm, target_rr, bitdepth)
    if desired == last_applied:
        return last_applied

    mode = f'{w}x{h}@{target_rr}'
    lua = (
        f'hl.monitor({{output="{out}",mode="{mode}",position="{x}x{y}",'
        f'scale={scale},bitdepth={bitdepth},cm="{cm}",supports_wide_color=1,supports_hdr=1}})'
    )
    res = hypr_cmd(sock_path, f'eval {lua}')
    with open(LOG, 'a') as f:
        f.write(
            f"{time.strftime('%H:%M:%S')} cm={cm} bpc={bitdepth} mode={mode} (req={fps_token}) -> {res}\n"
        )
    return desired if res == 'ok' else last_applied


def main() -> None:
    signal.signal(signal.SIGTERM, _terminate)
    last_applied: tuple[str, str, str, int] | None = None
    last_audio_channels: int | None = None
    default_rr_by_out: dict[str, str] = {}
    session_state: dict[str, bool] = {'played_video': False}
    bitdepth = get_max_bitdepth()

    while True:
        cm, fps_token, audio_channels = parse_state()
        last_audio_channels = apply_audio_channels(audio_channels, last_audio_channels)
        sock = find_sock()
        if sock:
            try:
                last_applied = apply_display_state(
                    sock, cm, fps_token, bitdepth, default_rr_by_out, last_applied, session_state
                )
            except Exception as e:
                with open(LOG, 'a') as f:
                    f.write(f"{time.strftime('%H:%M:%S')} err={e}\n")
        else:
            last_applied = None
            default_rr_by_out.clear()
            session_state['played_video'] = False
        time.sleep(0.25)


if __name__ == '__main__':
    main()
