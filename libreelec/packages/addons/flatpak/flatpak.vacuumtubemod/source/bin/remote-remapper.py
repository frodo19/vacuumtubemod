#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026-present Team LibreELEC (https://libreelec.tv)

import collections
import ctypes
import ctypes.util
import errno
import fcntl
import glob
import json
import os
import re
import selectors
import signal
import socket
import struct
import time
from urllib.parse import urlparse

KEYMAP_FILE = os.environ.get(
    'VTMOD_REMOTE_KEYMAP_FILE',
    '/storage/.kodi/userdata/addon_data/flatpak.vacuumtubemod/userData/remote_keymap.json',
)
BIND_HOST = os.environ.get('VTMOD_REMAPPER_HOST', '127.0.0.1')
BIND_PORT = int(os.environ.get('VTMOD_REMAPPER_PORT', '18998'))
LOG_FILE = os.environ.get('VTMOD_REMAPPER_LOG', '/tmp/vtmod-remote-remapper.log')
LONG_PRESS_SEC = max(0.25, min(2.0, int(os.environ.get('VTMOD_LONG_PRESS_MS', '550')) / 1000.0))

UINPUT_NAME = 'VacuumTube Mod Virtual Remote'
UINPUT_VENDOR = 0x1209
UINPUT_PRODUCT = 0x5654
UINPUT_VERSION = 0x0001

BUS_USB = 0x0003
BUS_BLUETOOTH = 0x0005

# Linux x86_64 evdev & uinput constants (verified against <linux/input.h> & <linux/uinput.h>)
EV_SYN = 0x00
EV_KEY = 0x01
EV_REL = 0x02
EV_MSC = 0x04

SYN_REPORT = 0x00
MSC_SCAN = 0x04

REL_X = 0x00
REL_Y = 0x01
REL_HWHEEL = 0x06
REL_WHEEL = 0x08
REL_WHEEL_HI_RES = 0x0B
REL_HWHEEL_HI_RES = 0x0C

KEY_MAX = 0x2FF
KEY_BUF_LEN = (KEY_MAX // 8) + 1  # 96 bytes

EVIOCGID = 0x80084502
EVIOCGNAME_256 = 0x81004506
EVIOCGUNIQ_64 = 0x80404508
EVIOCGKEY_96 = 0x80604518
EVIOCGBIT_EV_4 = 0x80044520
EVIOCGBIT_KEY_96 = 0x80604521
EVIOCGRAB = 0x40044590

UI_DEV_CREATE = 0x00005501
UI_DEV_DESTROY = 0x00005502
UI_DEV_SETUP = 0x405C5503
UI_SET_EVBIT = 0x40045564
UI_SET_KEYBIT = 0x40045565
UI_SET_RELBIT = 0x40045566
UI_GET_SYSNAME_64 = 0x8040552C

IN_NONBLOCK = 0o0004000
IN_CLOEXEC = 0o2000000
IN_ATTRIB = 0x00000004
IN_CREATE = 0x00000100
IN_DELETE = 0x00000200

INPUT_EVENT_STRUCT = struct.Struct('@llHHi')      # 24 bytes on x86_64
INPUT_ID_STRUCT = struct.Struct('@HHHH')          # 8 bytes
UINPUT_SETUP_STRUCT = struct.Struct('@HHHH80sI')  # 92 bytes

# Core Linux evdev keycodes
KEY_ESC = 1
KEY_BACKSPACE = 14
KEY_E = 18
KEY_R = 19
KEY_T = 20
KEY_U = 22
KEY_I = 23
KEY_O = 24
KEY_P = 25
KEY_ENTER = 28
KEY_LEFTCTRL = 29
KEY_S = 31
KEY_D = 32
KEY_F = 33
KEY_G = 34
KEY_H = 35
KEY_J = 36
KEY_K = 37
KEY_L = 38
KEY_LEFTSHIFT = 42
KEY_X = 45
KEY_C = 46
KEY_V = 47
KEY_B = 48
KEY_N = 49
KEY_RIGHTSHIFT = 54
KEY_KPASTERISK = 55
KEY_LEFTALT = 56
KEY_SPACE = 57
KEY_SCROLLLOCK = 70
KEY_KPMINUS = 74
KEY_KPPLUS = 78
KEY_KPENTER = 96
KEY_RIGHTCTRL = 97
KEY_KPSLASH = 98
KEY_RIGHTALT = 100
KEY_UP = 103
KEY_PAGEUP = 104
KEY_LEFT = 105
KEY_RIGHT = 106
KEY_DOWN = 108
KEY_PAGEDOWN = 109
KEY_INSERT = 110
KEY_F12 = 88
KEY_MUTE = 113
KEY_VOLUMEDOWN = 114
KEY_VOLUMEUP = 115
KEY_POWER = 116
KEY_PAUSE = 119
KEY_LEFTMETA = 125
KEY_RIGHTMETA = 126
KEY_COMPOSE = 127
KEY_STOPCD = 128
KEY_MENU = 139
KEY_SLEEP = 142
KEY_MAIL = 155
KEY_BOOKMARKS = 156
KEY_BACK = 158
KEY_FORWARD = 159
KEY_NEXTSONG = 163
KEY_PLAYPAUSE = 164
KEY_PREVIOUSSONG = 165
KEY_STOP = 166
KEY_RECORD = 167
KEY_REWIND = 168
KEY_HOMEPAGE = 172
KEY_EXIT = 174
KEY_PLAY = 207
KEY_FASTFORWARD = 208
KEY_SEARCH = 217
KEY_MEDIA = 226

MOUSE_BUTTONS = tuple(range(0x110, 0x118))  # BTN_LEFT .. BTN_TASK
PASSTHROUGH_REMOTE_HIGH_KEYS = tuple(range(0x160, 0x220))  # 352..543

KEY_OK = 352
KEY_SELECT = 353
KEY_GOTO = 354
KEY_CLEAR = 355
KEY_OPTION = 357
KEY_INFO = 358
KEY_TIME = 359
KEY_PROGRAM = 362
KEY_FAVORITES = 364
KEY_EPG = 365
KEY_PVR = 366
KEY_LANGUAGE = 368
KEY_TITLE = 369
KEY_SUBTITLE = 370
KEY_ZOOM = 372
KEY_MODE = 373
KEY_TV = 377
KEY_VOD = 385
KEY_TEXT = 388
KEY_AUDIO = 392
KEY_VIDEO = 393
KEY_LIST = 395
KEY_RED = 398
KEY_GREEN = 399
KEY_YELLOW = 400
KEY_BLUE = 401
KEY_CHANNELUP = 402
KEY_CHANNELDOWN = 403
KEY_LAST = 405
KEY_NEXT = 407
KEY_RESTART = 408

BTN_DPAD_UP = 544
BTN_DPAD_DOWN = 545
BTN_DPAD_LEFT = 546
BTN_DPAD_RIGHT = 547

KEY_NAMES = {
    1: 'KEY_ESC', 2: 'KEY_1', 3: 'KEY_2', 4: 'KEY_3', 5: 'KEY_4', 6: 'KEY_5',
    7: 'KEY_6', 8: 'KEY_7', 9: 'KEY_8', 10: 'KEY_9', 11: 'KEY_0', 12: 'KEY_MINUS',
    13: 'KEY_EQUAL', 14: 'KEY_BACKSPACE', 15: 'KEY_TAB', 16: 'KEY_Q', 17: 'KEY_W',
    18: 'KEY_E', 19: 'KEY_R', 20: 'KEY_T', 21: 'KEY_Y', 22: 'KEY_U', 23: 'KEY_I',
    24: 'KEY_O', 25: 'KEY_P', 26: 'KEY_LEFTBRACE', 27: 'KEY_RIGHTBRACE', 28: 'KEY_ENTER',
    29: 'KEY_LEFTCTRL', 30: 'KEY_A', 31: 'KEY_S', 32: 'KEY_D', 33: 'KEY_F', 34: 'KEY_G',
    35: 'KEY_H', 36: 'KEY_J', 37: 'KEY_K', 38: 'KEY_L', 39: 'KEY_SEMICOLON',
    40: 'KEY_APOSTROPHE', 41: 'KEY_GRAVE', 42: 'KEY_LEFTSHIFT', 43: 'KEY_BACKSLASH',
    44: 'KEY_Z', 45: 'KEY_X', 46: 'KEY_C', 47: 'KEY_V', 48: 'KEY_B', 49: 'KEY_N',
    50: 'KEY_M', 51: 'KEY_COMMA', 52: 'KEY_DOT', 53: 'KEY_SLASH', 54: 'KEY_RIGHTSHIFT',
    55: 'KEY_KPASTERISK', 56: 'KEY_LEFTALT', 57: 'KEY_SPACE', 59: 'KEY_F1', 60: 'KEY_F2',
    61: 'KEY_F3', 62: 'KEY_F4', 63: 'KEY_F5', 64: 'KEY_F6', 65: 'KEY_F7', 66: 'KEY_F8',
    67: 'KEY_F9', 68: 'KEY_F10', 70: 'KEY_SCROLLLOCK', 74: 'KEY_KPMINUS', 78: 'KEY_KPPLUS',
    87: 'KEY_F11', 88: 'KEY_F12', 96: 'KEY_KPENTER', 97: 'KEY_RIGHTCTRL', 98: 'KEY_KPSLASH',
    100: 'KEY_RIGHTALT', 102: 'KEY_HOME', 103: 'KEY_UP', 104: 'KEY_PAGEUP',
    105: 'KEY_LEFT', 106: 'KEY_RIGHT', 107: 'KEY_END', 108: 'KEY_DOWN',
    109: 'KEY_PAGEDOWN', 110: 'KEY_INSERT', 111: 'KEY_DELETE', 113: 'KEY_MUTE',
    114: 'KEY_VOLUMEDOWN', 115: 'KEY_VOLUMEUP', 116: 'KEY_POWER', 119: 'KEY_PAUSE',
    125: 'KEY_LEFTMETA', 126: 'KEY_RIGHTMETA', 127: 'KEY_COMPOSE', 128: 'KEY_STOPCD',
    139: 'KEY_MENU', 142: 'KEY_SLEEP', 150: 'KEY_WWW', 155: 'KEY_MAIL',
    156: 'KEY_BOOKMARKS', 158: 'KEY_BACK', 159: 'KEY_FORWARD', 163: 'KEY_NEXTSONG',
    164: 'KEY_PLAYPAUSE', 165: 'KEY_PREVIOUSSONG', 166: 'KEY_STOP', 167: 'KEY_RECORD',
    168: 'KEY_REWIND', 171: 'KEY_CONFIG', 172: 'KEY_HOMEPAGE', 173: 'KEY_REFRESH',
    174: 'KEY_EXIT', 207: 'KEY_PLAY', 208: 'KEY_FASTFORWARD', 217: 'KEY_SEARCH',
    226: 'KEY_MEDIA', 352: 'KEY_OK', 353: 'KEY_SELECT', 354: 'KEY_GOTO',
    355: 'KEY_CLEAR', 357: 'KEY_OPTION', 358: 'KEY_INFO', 359: 'KEY_TIME',
    362: 'KEY_PROGRAM', 364: 'KEY_FAVORITES', 365: 'KEY_EPG', 366: 'KEY_PVR',
    368: 'KEY_LANGUAGE', 369: 'KEY_TITLE', 370: 'KEY_SUBTITLE', 372: 'KEY_ZOOM',
    373: 'KEY_MODE', 377: 'KEY_TV', 385: 'KEY_VOD', 388: 'KEY_TEXT', 392: 'KEY_AUDIO',
    393: 'KEY_VIDEO', 395: 'KEY_LIST', 398: 'KEY_RED', 399: 'KEY_GREEN',
    400: 'KEY_YELLOW', 401: 'KEY_BLUE', 402: 'KEY_CHANNELUP', 403: 'KEY_CHANNELDOWN',
    405: 'KEY_LAST', 407: 'KEY_NEXT', 408: 'KEY_RESTART', 544: 'BTN_DPAD_UP',
    545: 'BTN_DPAD_DOWN', 546: 'BTN_DPAD_LEFT', 547: 'BTN_DPAD_RIGHT',
    582: 'KEY_VOICECOMMAND',
}

# Standard Linux HID Consumer/Gamepad navigation defaults (>247 codes ignored by YouTube TV / XKB)
HIGH_NAV_DEFAULTS = {
    KEY_OK: KEY_ENTER,
    KEY_SELECT: KEY_ENTER,
    BTN_DPAD_UP: KEY_UP,
    BTN_DPAD_DOWN: KEY_DOWN,
    BTN_DPAD_LEFT: KEY_LEFT,
    BTN_DPAD_RIGHT: KEY_RIGHT,
}

# Built-in <=247 navigation normalization applied on grabbed devices
LOW_NAV_GRABBED_DEFAULTS = {
    KEY_EXIT: KEY_ESC,
}

BARE_MODIFIER_KEYS = frozenset({
    KEY_LEFTCTRL,
    KEY_LEFTSHIFT,
    KEY_RIGHTSHIFT,
    KEY_LEFTALT,
    KEY_RIGHTCTRL,
    KEY_RIGHTALT,
    KEY_LEFTMETA,
    KEY_RIGHTMETA,
})

# Back/Escape keys immediately cancel Learn Mode and are never remappable
CANCEL_LEARN_KEYS = frozenset({
    KEY_ESC,
    KEY_BACKSPACE,
    KEY_BACK,
    KEY_EXIT,
})

# Core navigation & exit buttons are permanently locked against remapping to prevent single-remote lockout
PROTECTED_NAV_KEYS = CANCEL_LEARN_KEYS | frozenset({
    KEY_ENTER,
    KEY_KPENTER,
    KEY_UP,
    KEY_DOWN,
    KEY_LEFT,
    KEY_RIGHT,
    KEY_OK,
    KEY_SELECT,
    BTN_DPAD_UP,
    BTN_DPAD_DOWN,
    BTN_DPAD_LEFT,
    BTN_DPAD_RIGHT,
})

IGNORED_NAME_SUBSTRINGS = (
    'power button',
    'sleep button',
    'lid switch',
    'video bus',
    'pc speaker',
    'hda ',
    'hdmi/dp',
)

LEGACY_BT_KEY_RE = re.compile(r'^0005:[0-9a-fA-F]{4}:[0-9a-fA-F]{4}:(.+)$')
PRESS_TYPES = ('short', 'long')
SECTIONS = ('app', 'playback')

# Direct zero-modifier, layout-invariant single-key targets matching kodi-remappable-keymap.js
# action_id -> (target_evdev_code, dom_key, section, label)
ACTION_DEFS: dict[str, tuple[int, str, str, str]] = {
    # App & Menus section
    'vtSettingsHome':  (KEY_PAUSE,      'pause',      'app',      'VacuumTube Settings (Home only)'),
    'vtSettings':      (KEY_INSERT,     'insert',     'app',      'VacuumTube Settings (Global)'),
    'keymapEditor':    (KEY_SCROLLLOCK, 'scrolllock', 'app',      'Open Remote Keymap Editor'),
    'screenshot':      (KEY_F12,        'f12',        'app',      'Screenshot'),
    # Playback Controls section
    'stop':            (KEY_X,          'x',          'playback', 'Stop / Exit Playback'),
    'play':            (KEY_P,          'p',          'playback', 'Play'),
    'playPause':       (KEY_SPACE,      'space',      'playback', 'Play / Pause'),
    'stepForward':     (KEY_F,          'f',          'playback', 'Seek Forward'),
    'stepBack':        (KEY_R,          'r',          'playback', 'Seek Back'),
    'smallStepBack':   (KEY_B,          'b',          'playback', 'Small Step Back'),
    'bigStepForward':  (KEY_G,          'g',          'playback', 'Big Seek Forward'),
    'bigStepBack':     (KEY_H,          'h',          'playback', 'Big Seek Back'),
    'nextChapter':     (KEY_PAGEUP,     'pageup',     'playback', 'Next Chapter'),
    'prevChapter':     (KEY_PAGEDOWN,   'pagedown',   'playback', 'Previous Chapter'),
    'toggleSubtitles': (KEY_T,          't',          'playback', 'Toggle Subtitles'),
    'subtitlePicker':  (KEY_L,          'l',          'playback', 'Subtitle Track Picker'),
    'audioPicker':     (KEY_U,          'u',          'playback', 'Audio Track Picker'),
    'speedUp':         (KEY_E,          'e',          'playback', 'Playback Speed Up'),
    'speedDown':       (KEY_V,          'v',          'playback', 'Playback Speed Down'),
    'statsForNerds':   (KEY_O,          'o',          'playback', 'Stats for Nerds'),
    'playerSettings':  (KEY_C,          'c',          'playback', 'Player Settings (OSD)'),
    'volumeUp':        (KEY_KPPLUS,     '+',          'playback', 'Volume Up'),
    'volumeDown':      (KEY_KPMINUS,    '-',          'playback', 'Volume Down'),
    'mute':            (KEY_N,          'n',          'playback', 'Mute'),
}

# Dedicated layout-invariant single-key channels used when a button press has BOTH an 'app' and a 'playback' binding
DUAL_SLOTS: tuple[tuple[int, str], ...] = (
    (KEY_J,          'j'),
    (KEY_I,          'i'),
    (KEY_S,          's'),
    (KEY_D,          'd'),
    (KEY_KPASTERISK, '*'),
    (KEY_KPSLASH,    '/'),
    (KEY_COMPOSE,    'contextmenu'),
    (KEY_MAIL,       'launchmail'),
    (KEY_BOOKMARKS,  'browserfavorites'),
    (KEY_SEARCH,     'browsersearch'),
)

DEFAULT_LEARN_TIMEOUT_SEC = 8.0


def log(msg: str) -> None:
    try:
        with open(LOG_FILE, 'a', encoding='utf-8') as f:
            f.write(f"{time.strftime('%H:%M:%S')} {msg}\n")
    except OSError:
        pass


def key_name(code: int) -> str:
    return KEY_NAMES.get(code, f'KEY_{code}')


def build_device_id(bustype: int, vendor: int, product: int, name: str, uniq: str) -> str:
    """
    Build a stable per-device identifier across reconnects.
    For Bluetooth HID (BUS_BLUETOOTH == 0x0005), BlueZ/uhid may report vendor:product as
    0000:0000 before GATT PnP ID discovery finishes and real VID:PID afterward, whereas
    EVIOCGUNIQ (Bluetooth MAC) + interface name remain invariant across sleep/wake cycles.
    """
    if bustype == BUS_BLUETOOTH:
        clean_uniq = uniq.strip().lower()
        if clean_uniq:
            return f'0005:uniq={clean_uniq}:{name}'
        return f'0005:name:{name}'
    return f'{bustype:04x}:{vendor:04x}:{product:04x}:{name}'


def test_bit(buf: bytes, bit: int) -> bool:
    idx = bit // 8
    return idx < len(buf) and bool(buf[idx] & (1 << (bit % 8)))


def iter_set_bits(buf: bytes, max_bit: int = KEY_MAX) -> list[int]:
    out: list[int] = []
    limit = min(len(buf) * 8, max_bit + 1)
    for b_idx, byte_val in enumerate(buf):
        if not byte_val:
            continue
        base = b_idx * 8
        for bit in range(8):
            code = base + bit
            if code >= limit:
                break
            if byte_val & (1 << bit):
                out.append(code)
    return out


def default_config() -> dict:
    return {'version': 2, 'devices': {}}


def clean_section_slot(raw_slot: object) -> dict[str, str]:
    out: dict[str, str] = {}
    if not isinstance(raw_slot, dict):
        return out
    for sec in SECTIONS:
        act = raw_slot.get(sec)
        if isinstance(act, str) and act in ACTION_DEFS and ACTION_DEFS[act][2] == sec:
            out[sec] = act
    return out


def sanitize_loaded_config(raw: object) -> dict:
    cfg = default_config()
    if not isinstance(raw, dict):
        return cfg
    devs = raw.get('devices')
    if not isinstance(devs, dict):
        return cfg

    for dev_id, d_obj in devs.items():
        if not isinstance(dev_id, str) or not dev_id or len(dev_id) > 320 or not isinstance(d_obj, dict):
            continue
        raw_bindings = d_obj.get('bindings')
        clean_bindings: dict[str, dict] = {}
        if isinstance(raw_bindings, dict):
            for k_str, b_obj in raw_bindings.items():
                try:
                    code = int(k_str)
                except (ValueError, TypeError):
                    continue
                if code <= 0 or code > KEY_MAX or not isinstance(b_obj, dict):
                    continue
                if code in PROTECTED_NAV_KEYS:
                    log(f'stripping protected navigation key {key_name(code)} ({code}) from {KEYMAP_FILE}')
                    continue

                short_map = clean_section_slot(b_obj.get('short'))
                long_map = clean_section_slot(b_obj.get('long'))

                # Migrate v1 flat {"action": "..."} entries transparently
                legacy_action = b_obj.get('action')
                if isinstance(legacy_action, str) and not short_map and not long_map:
                    if legacy_action == 'menuContext':
                        short_map = {'app': 'vtSettingsHome', 'playback': 'playerSettings'}
                    elif legacy_action in ACTION_DEFS:
                        sec = ACTION_DEFS[legacy_action][2]
                        short_map = {sec: legacy_action}

                if not short_map and not long_map:
                    continue

                entry: dict = {
                    'keyName': str(b_obj.get('keyName') or key_name(code))[:64],
                    'short': short_map,
                    'long': long_map,
                }
                if isinstance(b_obj.get('scancode'), int):
                    entry['scancode'] = int(b_obj['scancode'])
                clean_bindings[str(code)] = entry

        if clean_bindings:
            cfg['devices'][dev_id] = {
                'name': str(d_obj.get('name') or '')[:256],
                'bustype': int(d_obj.get('bustype') or 0),
                'vendor': int(d_obj.get('vendor') or 0),
                'product': int(d_obj.get('product') or 0),
                'uniq': str(d_obj.get('uniq') or '')[:64].strip().lower(),
                'bindings': clean_bindings,
            }
    return cfg


def collect_unique_dual_pairs(cfg: dict) -> list[tuple[str, str]]:
    pairs: set[tuple[str, str]] = set()
    for d_obj in cfg.get('devices', {}).values():
        if not isinstance(d_obj, dict):
            continue
        for b_obj in d_obj.get('bindings', {}).values():
            if not isinstance(b_obj, dict):
                continue
            for p_type in PRESS_TYPES:
                slot = b_obj.get(p_type)
                if isinstance(slot, dict) and slot.get('app') and slot.get('playback'):
                    pairs.add((str(slot['app']), str(slot['playback'])))
    # Sort deterministically, prioritizing ('vtSettingsHome', 'playerSettings') on slot 0 ('j')
    return sorted(pairs, key=lambda p: (0 if p == ('vtSettingsHome', 'playerSettings') else 1, p[0], p[1]))


def load_config_from_disk() -> dict:
    try:
        with open(KEYMAP_FILE, encoding='utf-8') as f:
            return sanitize_loaded_config(json.load(f))
    except FileNotFoundError:
        return default_config()
    except Exception as e:
        log(f'load config error ({KEYMAP_FILE}): {e}')
        return default_config()


def save_config_to_disk(cfg: dict) -> bool:
    try:
        parent = os.path.dirname(KEYMAP_FILE)
        if parent:
            os.makedirs(parent, exist_ok=True)
        tmp_path = f'{KEYMAP_FILE}.tmp.{os.getpid()}'
        with open(tmp_path, 'w', encoding='utf-8') as f:
            json.dump(cfg, f, indent=2, sort_keys=True)
            f.write('\n')
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp_path, KEYMAP_FILE)
        return True
    except Exception as e:
        log(f'save config error ({KEYMAP_FILE}): {e}')
        return False


def open_dev_input_inotify() -> int | None:
    """Watch /dev/input via kernel inotify so waking Bluetooth remotes attach in <2ms."""
    try:
        libc_name = ctypes.util.find_library('c') or 'libc.so.6'
        libc = ctypes.CDLL(libc_name, use_errno=True)
        libc.inotify_init1.argtypes = [ctypes.c_int]
        libc.inotify_init1.restype = ctypes.c_int
        libc.inotify_add_watch.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_uint32]
        libc.inotify_add_watch.restype = ctypes.c_int

        ifd = libc.inotify_init1(IN_NONBLOCK | IN_CLOEXEC)
        if ifd < 0:
            return None
        wd = libc.inotify_add_watch(ifd, b'/dev/input', IN_CREATE | IN_DELETE | IN_ATTRIB)
        if wd < 0:
            os.close(ifd)
            return None
        return ifd
    except Exception:
        return None


class VirtualUInput:
    ALLOWED_CODES: frozenset[int] = frozenset(
        list(range(1, 249)) + list(MOUSE_BUTTONS) + list(PASSTHROUGH_REMOTE_HIGH_KEYS)
    )

    def __init__(self) -> None:
        self.fd: int | None = None
        self.sysname: str = ''
        self.held_keys: set[int] = set()

    def open(self) -> None:
        fd = os.open('/dev/uinput', os.O_WRONLY | os.O_NONBLOCK)
        try:
            fcntl.ioctl(fd, UI_SET_EVBIT, EV_SYN)
            fcntl.ioctl(fd, UI_SET_EVBIT, EV_KEY)
            fcntl.ioctl(fd, UI_SET_EVBIT, EV_REL)

            for code in sorted(self.ALLOWED_CODES):
                fcntl.ioctl(fd, UI_SET_KEYBIT, code)
            for rel in (REL_X, REL_Y, REL_WHEEL, REL_HWHEEL, REL_WHEEL_HI_RES, REL_HWHEEL_HI_RES):
                fcntl.ioctl(fd, UI_SET_RELBIT, rel)

            setup_bytes = UINPUT_SETUP_STRUCT.pack(
                BUS_USB,
                UINPUT_VENDOR,
                UINPUT_PRODUCT,
                UINPUT_VERSION,
                UINPUT_NAME.encode('utf-8')[:79],
                0,
            )
            fcntl.ioctl(fd, UI_DEV_SETUP, setup_bytes)
            fcntl.ioctl(fd, UI_DEV_CREATE)

            sys_buf = bytearray(64)
            try:
                fcntl.ioctl(fd, UI_GET_SYSNAME_64, sys_buf, True)
                self.sysname = bytes(sys_buf).split(b'\x00', 1)[0].decode('utf-8', errors='replace')
            except OSError:
                self.sysname = ''

            self.fd = fd
            log(f'uinput virtual device created (sysname={self.sysname or "unknown"})')
        except Exception:
            os.close(fd)
            raise

    def write_raw(self, ev_type: int, ev_code: int, ev_val: int) -> None:
        if self.fd is None:
            return
        pkt = INPUT_EVENT_STRUCT.pack(0, 0, ev_type, ev_code, ev_val)
        try:
            os.write(self.fd, pkt)
        except OSError:
            pass

    def syn(self) -> None:
        self.write_raw(EV_SYN, SYN_REPORT, 0)

    def emit_key(self, code: int, value: int, sync: bool = True) -> None:
        if code not in self.ALLOWED_CODES:
            return
        if value == 1:
            self.held_keys.add(code)
        elif value == 0:
            self.held_keys.discard(code)
        self.write_raw(EV_KEY, code, value)
        if sync:
            self.syn()

    def emit_key_tap(self, code: int) -> None:
        if code not in self.ALLOWED_CODES:
            return
        self.emit_key(code, 1, sync=True)
        self.emit_key(code, 0, sync=True)

    def release_all_and_close(self) -> None:
        if self.fd is None:
            return
        if self.held_keys:
            for code in list(self.held_keys):
                self.write_raw(EV_KEY, code, 0)
            self.syn()
            self.held_keys.clear()
        try:
            fcntl.ioctl(self.fd, UI_DEV_DESTROY)
        except OSError:
            pass
        try:
            os.close(self.fd)
        except OSError:
            pass
        self.fd = None
        log('uinput virtual device destroyed')


class InputDeviceHandle:
    def __init__(
        self,
        path: str,
        fd: int,
        device_id: str,
        name: str,
        uniq: str,
        bustype: int,
        vendor: int,
        product: int,
        has_high_nav: bool,
    ) -> None:
        self.path = path
        self.fd = fd
        self.device_id = device_id
        self.name = name
        self.uniq = uniq
        self.bustype = bustype
        self.vendor = vendor
        self.product = product
        self.has_high_nav = has_high_nav
        self.grabbed = False
        self.saw_rel_in_frame = False
        self.pre_held_keys: set[int] = set()
        self.swallowed_keys: set[int] = set()
        self.last_scancode: int | None = None
        self.active_translations: dict[int, int] = {}
        self.pending_holds: dict[int, dict] = {}


def query_currently_held_keys(fd: int) -> set[int]:
    buf = bytearray(KEY_BUF_LEN)
    try:
        fcntl.ioctl(fd, EVIOCGKEY_96, buf, True)
        return set(iter_set_bits(bytes(buf), KEY_MAX))
    except OSError:
        return set()


class RemapperDaemon:
    def __init__(self, uinput_dev: VirtualUInput | None = None) -> None:
        self.sel = selectors.DefaultSelector()
        self.uinput = uinput_dev if uinput_dev is not None else VirtualUInput()
        self.active_config: dict = load_config_from_disk()
        self.dual_pair_to_slot: dict[tuple[str, str], tuple[int, str]] = {}
        self.rebuild_dual_slot_table()

        self.devices_by_path: dict[str, InputDeviceHandle] = {}
        self.devices_by_fd: dict[int, InputDeviceHandle] = {}
        self.ignored_paths_mtime: dict[str, float] = {}
        self.recent_events: collections.deque[dict] = collections.deque(maxlen=12)

        self.learn_state: dict = {
            'status': 'idle',  # idle | listening | captured | cancelled | rejected | timeout
            'action': None,
            'pressType': 'short',
            'autoSave': False,
            'deadline': 0.0,
            'captured': None,
            'reason': None,
        }

        self.inotify_fd: int | None = None
        self.deferred_rescan_at: float = 0.0
        self.server_sock: socket.socket | None = None
        self.http_clients: dict[int, dict] = {}
        self.running = True
        self.last_scan_at = 0.0

    def rebuild_dual_slot_table(self) -> None:
        pairs = collect_unique_dual_pairs(self.active_config)
        mapping: dict[tuple[str, str], tuple[int, str]] = {}
        for idx, pair in enumerate(pairs[:len(DUAL_SLOTS)]):
            mapping[pair] = DUAL_SLOTS[idx]
        self.dual_pair_to_slot = mapping

    def is_own_uinput_path(self, path: str) -> bool:
        if not self.uinput.sysname:
            return False
        ev_name = os.path.basename(path)
        sys_link = f'/sys/devices/virtual/input/{self.uinput.sysname}/{ev_name}'
        return os.path.exists(sys_link)

    def maybe_migrate_legacy_bt_entry(self, bustype: int, name: str, canonical_id: str, uniq: str) -> None:
        """Upgrade pre-MAC Bluetooth entries keyed by transient 0005:vid:pid:name."""
        if bustype != BUS_BLUETOOTH:
            return
        devs = self.active_config.get('devices', {})
        if canonical_id in devs:
            return
        legacy_keys = [
            k for k, v in devs.items()
            if (
                (LEGACY_BT_KEY_RE.match(k) and v.get('name') == name)
                or (uniq and k == f'0005:name:{name}')
            )
        ]
        if not legacy_keys:
            return
        merged_bindings: dict[str, dict] = {}
        base_entry: dict | None = None
        for lk in legacy_keys:
            old_obj = devs.pop(lk)
            if base_entry is None:
                base_entry = old_obj
            for c_str, b_obj in old_obj.get('bindings', {}).items():
                if c_str not in merged_bindings:
                    merged_bindings[c_str] = b_obj
                else:
                    merged_bindings[c_str]['short'].update(b_obj.get('short', {}))
                    merged_bindings[c_str]['long'].update(b_obj.get('long', {}))
        if base_entry is not None and merged_bindings:
            base_entry['uniq'] = uniq
            base_entry['bindings'] = merged_bindings
            devs[canonical_id] = base_entry
            self.rebuild_dual_slot_table()
            save_config_to_disk(self.active_config)
            log(f'migrated Bluetooth config {legacy_keys} -> {canonical_id}')

    def inspect_candidate_device(self, path: str) -> InputDeviceHandle | None:
        if self.is_own_uinput_path(path):
            return None
        try:
            fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK)
        except OSError:
            return None

        try:
            id_buf = bytearray(INPUT_ID_STRUCT.size)
            fcntl.ioctl(fd, EVIOCGID, id_buf, True)
            bustype, vendor, product, _version = INPUT_ID_STRUCT.unpack(bytes(id_buf))
            if vendor == UINPUT_VENDOR and product == UINPUT_PRODUCT:
                os.close(fd)
                return None

            name_buf = bytearray(256)
            try:
                fcntl.ioctl(fd, EVIOCGNAME_256, name_buf, True)
                name = bytes(name_buf).split(b'\x00', 1)[0].decode('utf-8', errors='replace').strip()
            except OSError:
                name = 'Unknown Input'

            if not name or name == UINPUT_NAME:
                os.close(fd)
                return None
            lower_name = name.lower()
            if any(sub in lower_name for sub in IGNORED_NAME_SUBSTRINGS):
                os.close(fd)
                return None

            uniq_buf = bytearray(64)
            try:
                fcntl.ioctl(fd, EVIOCGUNIQ_64, uniq_buf, True)
                uniq = bytes(uniq_buf).split(b'\x00', 1)[0].decode('utf-8', errors='replace').strip().lower()
            except OSError:
                uniq = ''

            ev_bits = bytearray(4)
            fcntl.ioctl(fd, EVIOCGBIT_EV_4, ev_bits, True)
            if not test_bit(bytes(ev_bits), EV_KEY):
                os.close(fd)
                return None

            key_bits_ba = bytearray(KEY_BUF_LEN)
            fcntl.ioctl(fd, EVIOCGBIT_KEY_96, key_bits_ba, True)
            key_bits = bytes(key_bits_ba)
            supported_keys = iter_set_bits(key_bits, KEY_MAX)

            meaningful_keys = [
                k for k in supported_keys
                if not (0x110 <= k <= 0x11F) and k not in (KEY_POWER, KEY_SLEEP)
            ]
            if len(meaningful_keys) < 2:
                os.close(fd)
                return None

            has_high_nav = any(test_bit(key_bits, k) for k in HIGH_NAV_DEFAULTS)
            device_id = build_device_id(bustype, vendor, product, name, uniq)
            self.maybe_migrate_legacy_bt_entry(bustype, name, device_id, uniq)

            return InputDeviceHandle(
                path=path,
                fd=fd,
                device_id=device_id,
                name=name,
                uniq=uniq,
                bustype=bustype,
                vendor=vendor,
                product=product,
                has_high_nav=has_high_nav,
            )
        except OSError:
            try:
                os.close(fd)
            except OSError:
                pass
            return None

    def is_device_configured(self, device_id: str) -> bool:
        d_cfg = self.active_config.get('devices', {}).get(device_id)
        return bool(d_cfg and d_cfg.get('bindings'))

    def should_keep_device_open(self, dev: InputDeviceHandle) -> bool:
        if self.learn_state['status'] == 'listening':
            return True
        if dev.swallowed_keys or dev.pre_held_keys or dev.active_translations or dev.pending_holds:
            return True
        if dev.has_high_nav:
            return True
        return self.is_device_configured(dev.device_id)

    def should_grab_device(self, dev: InputDeviceHandle) -> bool:
        if self.learn_state['status'] == 'listening':
            return True
        if dev.swallowed_keys:
            return True
        return self.is_device_configured(dev.device_id)

    def sync_device_grab_state(self, dev: InputDeviceHandle) -> None:
        want_grab = self.should_grab_device(dev)
        if want_grab and not dev.grabbed:
            held_now = query_currently_held_keys(dev.fd)
            try:
                fcntl.ioctl(dev.fd, EVIOCGRAB, 1)
                dev.grabbed = True
                dev.pre_held_keys.update(held_now)
                log(f'grabbed {dev.path} ({dev.device_id}) pre_held={sorted(held_now)}')
            except OSError as e:
                log(f'grab failed on {dev.path} ({dev.device_id}): {e}')
        elif not want_grab and dev.grabbed:
            for _src, dst in list(dev.active_translations.items()):
                self.uinput.emit_key(dst, 0, sync=True)
            dev.active_translations.clear()
            dev.pending_holds.clear()
            try:
                fcntl.ioctl(dev.fd, EVIOCGRAB, 0)
            except OSError:
                pass
            dev.grabbed = False
            dev.pre_held_keys.clear()
            log(f'ungrabbed {dev.path} ({dev.device_id})')

        if not dev.grabbed and not self.should_keep_device_open(dev):
            self.close_device(dev)

    def sync_all_grabs(self) -> None:
        for dev in list(self.devices_by_path.values()):
            self.sync_device_grab_state(dev)

    def close_device(self, dev: InputDeviceHandle) -> None:
        try:
            self.sel.unregister(dev.fd)
        except Exception:
            pass
        for _src, dst in list(dev.active_translations.items()):
            self.uinput.emit_key(dst, 0, sync=True)
        dev.active_translations.clear()
        dev.pending_holds.clear()
        if dev.grabbed:
            try:
                fcntl.ioctl(dev.fd, EVIOCGRAB, 0)
            except OSError:
                pass
            dev.grabbed = False
        try:
            os.close(dev.fd)
        except OSError:
            pass
        self.devices_by_path.pop(dev.path, None)
        self.devices_by_fd.pop(dev.fd, None)
        log(f'closed {dev.path} ({dev.device_id})')

    def drain_pending_input_events(self) -> None:
        """Process any unread evdev packets queued on open fds before switching modes."""
        for fd in list(self.devices_by_fd.keys()):
            self.process_input_events(fd)

    def scan_input_devices(self, force: bool = False) -> None:
        now = time.monotonic()
        if not force and (now - self.last_scan_at) < 1.0:
            return
        self.last_scan_at = now

        current_paths = set(glob.glob('/dev/input/event*'))

        for path in list(self.devices_by_path.keys()):
            if path not in current_paths:
                self.close_device(self.devices_by_path[path])

        for path in list(self.ignored_paths_mtime.keys()):
            if path not in current_paths:
                self.ignored_paths_mtime.pop(path, None)

        for path in sorted(current_paths):
            if path in self.devices_by_path:
                continue
            try:
                st_mtime = os.stat(path).st_mtime
            except OSError:
                continue
            if not force and self.ignored_paths_mtime.get(path) == st_mtime:
                continue

            dev = self.inspect_candidate_device(path)
            if dev is None:
                self.ignored_paths_mtime[path] = st_mtime
                continue

            if not self.should_keep_device_open(dev):
                try:
                    os.close(dev.fd)
                except OSError:
                    pass
                continue

            self.devices_by_path[path] = dev
            self.devices_by_fd[dev.fd] = dev
            self.sel.register(dev.fd, selectors.EVENT_READ, ('input', dev.fd))
            log(f'opened {dev.path} -> {dev.device_id} (high_nav={dev.has_high_nav})')
            self.sync_device_grab_state(dev)

    def list_all_candidate_devices(self) -> list[dict]:
        by_path: dict[str, dict] = {}
        for path, d in self.devices_by_path.items():
            by_path[path] = {
                'deviceId': d.device_id,
                'name': d.name,
                'uniq': d.uniq,
                'path': d.path,
                'bustype': d.bustype,
                'vendor': d.vendor,
                'product': d.product,
                'grabbed': d.grabbed,
                'passiveHighNav': d.has_high_nav and not d.grabbed,
            }
        for path in sorted(glob.glob('/dev/input/event*')):
            if path in by_path:
                continue
            cand = self.inspect_candidate_device(path)
            if cand is None:
                continue
            try:
                os.close(cand.fd)
            except OSError:
                pass
            by_path[path] = {
                'deviceId': cand.device_id,
                'name': cand.name,
                'uniq': cand.uniq,
                'path': cand.path,
                'bustype': cand.bustype,
                'vendor': cand.vendor,
                'product': cand.product,
                'grabbed': False,
                'passiveHighNav': False,
            }
        return [by_path[p] for p in sorted(by_path.keys())]

    def prune_empty_entries(self, cfg: dict) -> None:
        devs = cfg.get('devices', {})
        for dev_id in list(devs.keys()):
            d_obj = devs[dev_id]
            b_map = d_obj.get('bindings', {})
            for c_str in list(b_map.keys()):
                b_obj = b_map[c_str]
                if not b_obj.get('short') and not b_obj.get('long'):
                    b_map.pop(c_str, None)
            if not b_map:
                devs.pop(dev_id, None)

    def apply_binding_mutation(
        self,
        device_id: str,
        dev_meta: dict | None,
        code: int,
        action: str,
        press_type: str,
        k_name: str,
        scancode: int | None,
    ) -> tuple[bool, str]:
        if action not in ACTION_DEFS:
            return False, 'unknown_action'
        if press_type not in PRESS_TYPES:
            return False, 'invalid_press_type'
        if code <= 0 or code > KEY_MAX:
            return False, 'invalid_keycode'
        if code in PROTECTED_NAV_KEYS:
            return False, 'protected_nav_key'

        section = ACTION_DEFS[action][2]
        next_cfg = json.loads(json.dumps(self.active_config))
        devs = next_cfg.setdefault('devices', {})
        d_obj = devs.get(device_id)
        if d_obj is None:
            d_obj = {
                'name': (dev_meta or {}).get('name') or device_id.split(':')[-1],
                'bustype': int((dev_meta or {}).get('bustype') or 0),
                'vendor': int((dev_meta or {}).get('vendor') or 0),
                'product': int((dev_meta or {}).get('product') or 0),
                'uniq': str((dev_meta or {}).get('uniq') or '').strip().lower(),
                'bindings': {},
            }
            devs[device_id] = d_obj

        b_map = d_obj.setdefault('bindings', {})

        # Remove any previous key on THIS same device bound to the exact same (action, press_type)
        for existing_code, existing_obj in list(b_map.items()):
            p_slot = existing_obj.get(press_type)
            if isinstance(p_slot, dict) and p_slot.get(section) == action:
                p_slot.pop(section, None)

        c_str = str(code)
        entry = b_map.get(c_str)
        if entry is None:
            entry = {
                'keyName': k_name or key_name(code),
                'short': {},
                'long': {},
            }
            b_map[c_str] = entry
        else:
            entry['keyName'] = k_name or entry.get('keyName') or key_name(code)
            entry.setdefault('short', {})
            entry.setdefault('long', {})

        if scancode is not None:
            entry['scancode'] = int(scancode)

        entry[press_type][section] = action
        self.prune_empty_entries(next_cfg)

        if len(collect_unique_dual_pairs(next_cfg)) > len(DUAL_SLOTS):
            return False, 'dual_slots_full'

        self.active_config = next_cfg
        self.rebuild_dual_slot_table()
        if not save_config_to_disk(self.active_config):
            return False, 'disk_write_failed'

        self.scan_input_devices(force=True)
        self.sync_all_grabs()
        log(f'saved binding {device_id}: {key_name(code)} ({code}) [{press_type}:{section}] -> {action}')
        return True, 'saved'

    def handle_learn_key_press(self, dev: InputDeviceHandle, code: int, scancode: int | None) -> None:
        action = str(self.learn_state.get('action') or '')
        press_type = str(self.learn_state.get('pressType') or 'short')
        dev.swallowed_keys.add(code)

        if code in CANCEL_LEARN_KEYS:
            self.learn_state.update({
                'status': 'cancelled',
                'deadline': 0.0,
                'captured': None,
                'reason': 'cancelled_by_back_or_esc',
            })
            log(f'learn cancelled via {key_name(code)} ({code}) on {dev.device_id}')
            self.sync_all_grabs()
            return

        captured_info = {
            'deviceId': dev.device_id,
            'deviceName': dev.name,
            'uniq': dev.uniq,
            'bustype': dev.bustype,
            'vendor': dev.vendor,
            'product': dev.product,
            'code': code,
            'keyName': key_name(code),
            'scancode': scancode,
            'action': action,
            'pressType': press_type,
        }

        if code in PROTECTED_NAV_KEYS:
            self.learn_state.update({
                'status': 'rejected',
                'deadline': 0.0,
                'captured': captured_info,
                'reason': 'protected_nav_key',
            })
            log(f'learn rejected protected nav key {key_name(code)} ({code}) on {dev.device_id}')
            self.sync_all_grabs()
            return

        if self.learn_state.get('autoSave') and action in ACTION_DEFS:
            self.learn_state['status'] = 'saving'
            ok, msg = self.apply_binding_mutation(
                device_id=dev.device_id,
                dev_meta={
                    'name': dev.name,
                    'uniq': dev.uniq,
                    'bustype': dev.bustype,
                    'vendor': dev.vendor,
                    'product': dev.product,
                },
                code=code,
                action=action,
                press_type=press_type,
                k_name=key_name(code),
                scancode=scancode,
            )
            if not ok:
                self.learn_state.update({
                    'status': 'rejected',
                    'deadline': 0.0,
                    'captured': captured_info,
                    'reason': msg,
                })
                self.sync_all_grabs()
                return

        self.learn_state.update({
            'status': 'captured',
            'deadline': 0.0,
            'captured': captured_info,
            'reason': None,
        })
        log(f'learn captured {key_name(code)} ({code}) on {dev.device_id} [{press_type}] for action={action}')
        self.sync_all_grabs()

    def resolve_slot_evdev_target(self, slot_obj: object) -> int | None:
        if not isinstance(slot_obj, dict) or not slot_obj:
            return None
        app_act = slot_obj.get('app')
        pb_act = slot_obj.get('playback')
        if app_act and pb_act:
            dual_slot = self.dual_pair_to_slot.get((str(app_act), str(pb_act)))
            if dual_slot is not None:
                return dual_slot[0]
        if pb_act in ACTION_DEFS:
            return ACTION_DEFS[pb_act][0]
        if app_act in ACTION_DEFS:
            return ACTION_DEFS[app_act][0]
        return None

    def resolve_button_targets(self, dev: InputDeviceHandle, code: int) -> tuple[int | None, int | None, int | None]:
        """Return (custom_short_dst, custom_long_dst, builtin_or_passthrough_dst)."""
        short_dst: int | None = None
        long_dst: int | None = None

        d_cfg = self.active_config.get('devices', {}).get(dev.device_id)
        if d_cfg:
            b_obj = d_cfg.get('bindings', {}).get(str(code))
            if isinstance(b_obj, dict):
                short_dst = self.resolve_slot_evdev_target(b_obj.get('short'))
                long_dst = self.resolve_slot_evdev_target(b_obj.get('long'))

        default_dst: int | None = None
        if code in HIGH_NAV_DEFAULTS:
            default_dst = HIGH_NAV_DEFAULTS[code]
        elif dev.grabbed and code in LOW_NAV_GRABBED_DEFAULTS:
            default_dst = LOW_NAV_GRABBED_DEFAULTS[code]
        elif dev.grabbed:
            default_dst = code

        return short_dst, long_dst, default_dst

    def record_recent_event(self, dev: InputDeviceHandle, src_code: int, emitted: str) -> None:
        self.recent_events.append({
            'time': time.strftime('%H:%M:%S'),
            'device': dev.name,
            'code': src_code,
            'keyName': key_name(src_code),
            'grabbed': dev.grabbed,
            'emitted': emitted,
        })

    def process_input_events(self, fd: int) -> None:
        dev = self.devices_by_fd.get(fd)
        if dev is None:
            return
        try:
            raw = os.read(fd, INPUT_EVENT_STRUCT.size * 64)
        except OSError as e:
            if e.errno in (errno.EAGAIN, errno.EWOULDBLOCK):
                return
            self.close_device(dev)
            return

        if not raw:
            self.close_device(dev)
            return

        n_events = len(raw) // INPUT_EVENT_STRUCT.size
        for i in range(n_events):
            offset = i * INPUT_EVENT_STRUCT.size
            _sec, _usec, ev_type, ev_code, ev_val = INPUT_EVENT_STRUCT.unpack_from(raw, offset)

            if ev_type == EV_MSC and ev_code == MSC_SCAN:
                dev.last_scancode = ev_val
                continue

            if ev_type == EV_REL:
                if dev.grabbed:
                    dev.saw_rel_in_frame = True
                    self.uinput.write_raw(EV_REL, ev_code, ev_val)
                continue

            if ev_type == EV_SYN:
                if ev_code == SYN_REPORT:
                    dev.last_scancode = None
                    if dev.saw_rel_in_frame:
                        dev.saw_rel_in_frame = False
                        self.uinput.syn()
                continue

            if ev_type != EV_KEY:
                continue

            # 1. Key-up (ev_val == 0): always processed FIRST across all modes so no key can ever stick
            if ev_val == 0:
                hold = dev.pending_holds.pop(ev_code, None)
                dst_active = dev.active_translations.pop(ev_code, None)
                was_pre_held = ev_code in dev.pre_held_keys
                dev.pre_held_keys.discard(ev_code)

                if ev_code in dev.swallowed_keys:
                    dev.swallowed_keys.discard(ev_code)
                    if not dev.swallowed_keys:
                        self.sync_device_grab_state(dev)
                        if dev.path not in self.devices_by_path:
                            return
                    continue

                if hold is not None:
                    if not hold['fired_long'] and hold['short_dst'] is not None and self.learn_state['status'] != 'listening':
                        self.uinput.emit_key_tap(hold['short_dst'])
                        self.record_recent_event(dev, ev_code, f"short->{key_name(hold['short_dst'])}")
                    continue

                if dst_active is not None:
                    self.uinput.emit_key(dst_active, 0, sync=True)
                    continue

                if dev.grabbed or was_pre_held:
                    self.uinput.emit_key(ev_code, 0, sync=True)
                continue

            # 2. Key auto-repeat (ev_val == 2)
            if ev_val == 2:
                if ev_code in dev.swallowed_keys or ev_code in dev.pre_held_keys or ev_code in dev.pending_holds:
                    continue
                dst_active = dev.active_translations.get(ev_code)
                if dst_active is not None:
                    if self.learn_state['status'] != 'listening':
                        self.uinput.emit_key(dst_active, 2, sync=True)
                    continue
                if self.learn_state['status'] == 'listening':
                    continue
                if dev.grabbed:
                    self.uinput.emit_key(ev_code, 2, sync=True)
                continue

            if ev_val != 1:
                continue

            # 3. Fresh key-down (ev_val == 1)
            dev.pre_held_keys.discard(ev_code)

            if not dev.grabbed:
                if ev_code in HIGH_NAV_DEFAULTS:
                    dst = HIGH_NAV_DEFAULTS[ev_code]
                    dev.active_translations[ev_code] = dst
                    self.uinput.emit_key(dst, 1, sync=True)
                    self.record_recent_event(dev, ev_code, f'passive->{key_name(dst)}')
                continue

            if self.learn_state['status'] == 'listening':
                if not (0x110 <= ev_code <= 0x11F) and ev_code not in BARE_MODIFIER_KEYS:
                    self.record_recent_event(dev, ev_code, 'learn')
                    self.handle_learn_key_press(dev, ev_code, dev.last_scancode)
                continue

            short_dst, long_dst, default_dst = self.resolve_button_targets(dev, ev_code)

            # Deferred short-vs-long disambiguation when a Long Press binding exists on this button
            if long_dst is not None:
                dev.pending_holds[ev_code] = {
                    'short_dst': short_dst if short_dst is not None else default_dst,
                    'long_dst': long_dst,
                    'deadline': time.monotonic() + LONG_PRESS_SEC,
                    'fired_long': False,
                }
                continue

            # Immediate zero-latency press & repeat when no Long Press binding exists on this button
            if short_dst is not None:
                dev.active_translations[ev_code] = short_dst
                self.uinput.emit_key(short_dst, 1, sync=True)
                self.record_recent_event(dev, ev_code, f'mapped->{key_name(short_dst)}')
            elif default_dst is not None:
                if default_dst != ev_code:
                    dev.active_translations[ev_code] = default_dst
                    self.uinput.emit_key(default_dst, 1, sync=True)
                    self.record_recent_event(dev, ev_code, f'norm->{key_name(default_dst)}')
                else:
                    self.uinput.emit_key(ev_code, 1, sync=True)
                    self.record_recent_event(dev, ev_code, 'passthrough')

    def handle_inotify_events(self) -> None:
        if self.inotify_fd is None:
            return
        try:
            while True:
                chunk = os.read(self.inotify_fd, 4096)
                if not chunk:
                    break
        except OSError:
            pass
        self.scan_input_devices(force=True)
        self.deferred_rescan_at = time.monotonic() + 0.12

    def next_select_timeout(self) -> float:
        now = time.monotonic()
        timeout = 0.2
        if self.deferred_rescan_at > 0.0:
            timeout = min(timeout, max(0.005, self.deferred_rescan_at - now))
        for dev in self.devices_by_path.values():
            for hold in dev.pending_holds.values():
                if not hold['fired_long']:
                    timeout = min(timeout, max(0.005, hold['deadline'] - now))
        return timeout

    def check_timers(self) -> None:
        now = time.monotonic()

        # Fire any held buttons that crossed LONG_PRESS_SEC
        for dev in list(self.devices_by_path.values()):
            for src_code, hold in list(dev.pending_holds.items()):
                if not hold['fired_long'] and now >= hold['deadline']:
                    hold['fired_long'] = True
                    if self.learn_state['status'] != 'listening':
                        self.uinput.emit_key_tap(hold['long_dst'])
                        self.record_recent_event(dev, src_code, f"long->{key_name(hold['long_dst'])}")

        if self.deferred_rescan_at > 0.0 and now >= self.deferred_rescan_at:
            self.deferred_rescan_at = 0.0
            self.scan_input_devices(force=True)

        if self.learn_state['status'] == 'listening' and now >= self.learn_state['deadline']:
            self.learn_state.update({
                'status': 'timeout',
                'deadline': 0.0,
                'reason': 'timeout',
            })
            log('learn mode timed out')
            self.sync_all_grabs()

        for c_fd, c_state in list(self.http_clients.items()):
            if now - c_state['opened_at'] > 3.0:
                self.close_http_client(c_fd)

    # -------------------------------------------------------------------------
    # Localhost HTTP Server (127.0.0.1:18998, CORS + Private Network Access)
    # -------------------------------------------------------------------------

    def start_http_server(self) -> None:
        srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        srv.setblocking(False)
        srv.bind((BIND_HOST, BIND_PORT))
        srv.listen(16)
        self.server_sock = srv
        self.sel.register(srv.fileno(), selectors.EVENT_READ, ('http_accept', srv.fileno()))
        log(f'HTTP API listening on http://{BIND_HOST}:{BIND_PORT}')

    def close_http_client(self, c_fd: int) -> None:
        st = self.http_clients.pop(c_fd, None)
        if not st:
            return
        try:
            self.sel.unregister(c_fd)
        except Exception:
            pass
        try:
            st['sock'].close()
        except OSError:
            pass

    def accept_http_client(self) -> None:
        if self.server_sock is None:
            return
        try:
            conn, _addr = self.server_sock.accept()
        except OSError:
            return
        conn.setblocking(False)
        c_fd = conn.fileno()
        self.http_clients[c_fd] = {
            'sock': conn,
            'buf': bytearray(),
            'opened_at': time.monotonic(),
        }
        self.sel.register(c_fd, selectors.EVENT_READ, ('http_client', c_fd))

    def send_http_response(self, sock: socket.socket, status_code: int, payload: dict | None, origin: str) -> None:
        reasons = {200: 'OK', 204: 'No Content', 400: 'Bad Request', 404: 'Not Found', 405: 'Method Not Allowed'}
        reason = reasons.get(status_code, 'OK')
        allow_origin = origin if origin in ('https://www.youtube.com', 'http://127.0.0.1') else '*'
        body = b'' if payload is None else (json.dumps(payload) + '\n').encode('utf-8')
        headers = [
            f'HTTP/1.1 {status_code} {reason}',
            f'Access-Control-Allow-Origin: {allow_origin}',
            'Access-Control-Allow-Methods: GET, POST, OPTIONS',
            'Access-Control-Allow-Headers: Content-Type',
            'Access-Control-Allow-Private-Network: true',
            'Vary: Origin',
            'Cache-Control: no-store',
            'Connection: close',
        ]
        if payload is not None:
            headers.append('Content-Type: application/json; charset=utf-8')
            headers.append(f'Content-Length: {len(body)}')
        else:
            headers.append('Content-Length: 0')
        raw_resp = ('\r\n'.join(headers) + '\r\n\r\n').encode('utf-8') + body
        try:
            sock.sendall(raw_resp)
        except OSError:
            pass

    def build_status_payload(self) -> dict:
        now = time.monotonic()
        learn_rem = max(0.0, self.learn_state['deadline'] - now) if self.learn_state['status'] == 'listening' else 0.0

        actions_meta = {
            act_id: {
                'targetKey': dom_key,
                'section': section,
                'label': label,
            }
            for act_id, (_code, dom_key, section, label) in ACTION_DEFS.items()
        }

        dual_slots_list = [
            {
                'key': dom_key,
                'evdevCode': ev_code,
                'appAction': app_act,
                'playbackAction': pb_act,
            }
            for (app_act, pb_act), (ev_code, dom_key) in self.dual_pair_to_slot.items()
        ]

        return {
            'ok': True,
            'keymapFile': KEYMAP_FILE,
            'longPressMs': round(LONG_PRESS_SEC * 1000),
            'liveDevices': self.list_all_candidate_devices(),
            'config': self.active_config,
            'dualSlots': dual_slots_list,
            'learn': {
                'status': self.learn_state['status'],
                'action': self.learn_state['action'],
                'pressType': self.learn_state['pressType'],
                'autoSave': self.learn_state['autoSave'],
                'remainingSec': round(learn_rem, 2),
                'captured': self.learn_state['captured'],
                'reason': self.learn_state['reason'],
            },
            'recentEvents': list(self.recent_events),
            'actions': actions_meta,
        }

    def dispatch_http_request(self, method: str, path: str, body_bytes: bytes) -> tuple[int, dict]:
        route = urlparse(path).path.rstrip('/') or '/'
        if method == 'GET' and route == '/status':
            return 200, self.build_status_payload()

        if method != 'POST':
            return 405, {'ok': False, 'error': 'method_not_allowed'}

        data: dict = {}
        if body_bytes.strip():
            try:
                parsed = json.loads(body_bytes.decode('utf-8'))
                if not isinstance(parsed, dict):
                    return 400, {'ok': False, 'error': 'json_object_required'}
                data = parsed
            except Exception:
                return 400, {'ok': False, 'error': 'invalid_json'}

        if route == '/learn/start':
            action = data.get('action')
            if action is not None and (not isinstance(action, str) or action not in ACTION_DEFS):
                return 400, {'ok': False, 'error': 'unknown_action'}
            press_type = str(data.get('pressType') or 'short').strip().lower()
            if press_type not in PRESS_TYPES:
                return 400, {'ok': False, 'error': 'invalid_press_type'}
            timeout_sec = float(data.get('timeoutSec', DEFAULT_LEARN_TIMEOUT_SEC))
            timeout_sec = max(2.0, min(20.0, timeout_sec))
            auto_save = bool(data.get('autoSave', False))
            if auto_save and not action:
                return 400, {'ok': False, 'error': 'action_required_for_autosave'}

            # Drain unread packets and clear any pending long-press timers prior to Learn Mode
            self.drain_pending_input_events()
            for dev in self.devices_by_path.values():
                dev.pending_holds.clear()

            self.learn_state = {
                'status': 'listening',
                'action': action,
                'pressType': press_type,
                'autoSave': auto_save,
                'deadline': time.monotonic() + timeout_sec,
                'captured': None,
                'reason': None,
            }
            self.scan_input_devices(force=True)
            self.sync_all_grabs()
            log(f'learn started (action={action}, pressType={press_type}, autoSave={auto_save}, timeout={timeout_sec:.1f}s)')
            return 200, self.build_status_payload()

        if route == '/learn/cancel':
            if self.learn_state['status'] == 'listening':
                self.learn_state.update({'status': 'cancelled', 'deadline': 0.0, 'reason': 'cancelled_by_api'})
                self.sync_all_grabs()
            return 200, self.build_status_payload()

        if route == '/keymap/bind':
            device_id = str(data.get('deviceId') or '').strip()
            action = str(data.get('action') or '').strip()
            press_type = str(data.get('pressType') or 'short').strip().lower()
            try:
                code = int(data.get('code'))
            except (TypeError, ValueError):
                return 400, {'ok': False, 'error': 'invalid_keycode'}
            if not device_id:
                return 400, {'ok': False, 'error': 'device_id_required'}
            scancode = data.get('scancode')
            sc_val = int(scancode) if isinstance(scancode, int) else None
            k_name = str(data.get('keyName') or key_name(code))[:64]

            candidates = self.list_all_candidate_devices()
            live_match = next((c for c in candidates if c['deviceId'] == device_id), None)
            meta = {
                'name': live_match['name'] if live_match else str(data.get('deviceName') or device_id.split(':')[-1]),
                'uniq': live_match['uniq'] if live_match else str(data.get('uniq') or ''),
                'bustype': live_match['bustype'] if live_match else int(data.get('bustype') or 0),
                'vendor': live_match['vendor'] if live_match else int(data.get('vendor') or 0),
                'product': live_match['product'] if live_match else int(data.get('product') or 0),
            }
            ok, msg = self.apply_binding_mutation(device_id, meta, code, action, press_type, k_name, sc_val)
            if not ok:
                return 400, {'ok': False, 'error': msg}
            return 200, self.build_status_payload()

        if route == '/keymap/unbind':
            device_id = str(data.get('deviceId') or '').strip()
            action_filter = str(data.get('action') or '').strip()
            press_filter = str(data.get('pressType') or '').strip().lower()
            section_filter = str(data.get('section') or '').strip().lower()
            raw_code = data.get('code')

            if press_filter and press_filter not in PRESS_TYPES:
                return 400, {'ok': False, 'error': 'invalid_press_type'}
            if section_filter and section_filter not in SECTIONS:
                return 400, {'ok': False, 'error': 'invalid_section'}

            devs = self.active_config.get('devices', {})
            removed_any = False
            target_press_types = (press_filter,) if press_filter else PRESS_TYPES
            target_sections = (section_filter,) if section_filter else SECTIONS

            if device_id and raw_code is not None:
                try:
                    c_str = str(int(raw_code))
                except (TypeError, ValueError):
                    return 400, {'ok': False, 'error': 'invalid_keycode'}
                d_obj = devs.get(device_id)
                b_obj = d_obj.get('bindings', {}).get(c_str) if d_obj else None
                if isinstance(b_obj, dict):
                    for pt in target_press_types:
                        slot = b_obj.get(pt)
                        if isinstance(slot, dict):
                            for sec in target_sections:
                                if sec in slot and (not action_filter or slot[sec] == action_filter):
                                    slot.pop(sec, None)
                                    removed_any = True
            elif action_filter:
                for d_obj in devs.values():
                    for b_obj in d_obj.get('bindings', {}).values():
                        for pt in target_press_types:
                            slot = b_obj.get(pt)
                            if isinstance(slot, dict):
                                for sec in list(slot.keys()):
                                    if slot[sec] == action_filter:
                                        slot.pop(sec, None)
                                        removed_any = True
            else:
                return 400, {'ok': False, 'error': 'deviceId_and_code_or_action_required'}

            if removed_any:
                self.prune_empty_entries(self.active_config)
                self.rebuild_dual_slot_table()
                if not save_config_to_disk(self.active_config):
                    return 400, {'ok': False, 'error': 'disk_write_failed'}
                self.sync_all_grabs()
            return 200, self.build_status_payload()

        if route == '/keymap/reset':
            device_id = str(data.get('deviceId') or '').strip()
            devs = self.active_config.get('devices', {})
            targets = [device_id] if device_id else list(devs.keys())
            for tid in targets:
                devs.pop(tid, None)

            self.rebuild_dual_slot_table()
            if not save_config_to_disk(self.active_config):
                return 400, {'ok': False, 'error': 'disk_write_failed'}
            self.sync_all_grabs()
            return 200, self.build_status_payload()

        return 404, {'ok': False, 'error': 'not_found'}

    def handle_http_client_read(self, c_fd: int) -> None:
        st = self.http_clients.get(c_fd)
        if not st:
            return
        sock: socket.socket = st['sock']
        try:
            chunk = sock.recv(16384)
        except OSError as e:
            if e.errno in (errno.EAGAIN, errno.EWOULDBLOCK):
                return
            self.close_http_client(c_fd)
            return

        if not chunk:
            self.close_http_client(c_fd)
            return

        st['buf'].extend(chunk)
        if len(st['buf']) > 65536:
            self.close_http_client(c_fd)
            return

        sep_idx = st['buf'].find(b'\r\n\r\n')
        if sep_idx == -1:
            return

        header_text = bytes(st['buf'][:sep_idx]).decode('iso-8859-1', errors='replace')
        lines = header_text.split('\r\n')
        req_parts = lines[0].split(' ')
        if len(req_parts) < 2:
            self.close_http_client(c_fd)
            return
        method = req_parts[0].upper()
        path = req_parts[1]

        content_len = 0
        origin = ''
        for h_line in lines[1:]:
            if ':' not in h_line:
                continue
            hk, hv = h_line.split(':', 1)
            hk_low = hk.strip().lower()
            if hk_low == 'content-length':
                try:
                    content_len = max(0, int(hv.strip()))
                except ValueError:
                    content_len = 0
            elif hk_low == 'origin':
                origin = hv.strip()

        if content_len > 65536:
            self.close_http_client(c_fd)
            return

        body_start = sep_idx + 4
        if len(st['buf']) < body_start + content_len:
            return

        body_bytes = bytes(st['buf'][body_start:body_start + content_len])
        if method == 'OPTIONS':
            self.send_http_response(sock, 204, None, origin)
        else:
            code, payload = self.dispatch_http_request(method, path, body_bytes)
            self.send_http_response(sock, code, payload, origin)
        self.close_http_client(c_fd)

    def run(self) -> None:
        sig_r, sig_w = os.pipe()
        os.set_blocking(sig_r, False)
        os.set_blocking(sig_w, False)
        old_wakeup = signal.set_wakeup_fd(sig_w, warn_on_full_buffer=False)

        def _on_signal(_signum: int, _frame: object) -> None:
            self.running = False

        signal.signal(signal.SIGTERM, _on_signal)
        signal.signal(signal.SIGINT, _on_signal)
        self.sel.register(sig_r, selectors.EVENT_READ, ('signal', sig_r))

        self.inotify_fd = open_dev_input_inotify()
        if self.inotify_fd is not None:
            self.sel.register(self.inotify_fd, selectors.EVENT_READ, ('inotify', self.inotify_fd))
            log('inotify hotplug watch active on /dev/input')

        try:
            self.uinput.open()
            self.start_http_server()
            self.scan_input_devices(force=True)

            while self.running:
                events = self.sel.select(timeout=self.next_select_timeout())
                for key, _mask in events:
                    kind, fd = key.data
                    if kind == 'signal':
                        try:
                            os.read(fd, 64)
                        except OSError:
                            pass
                        self.running = False
                    elif kind == 'inotify':
                        self.handle_inotify_events()
                    elif kind == 'input':
                        self.process_input_events(fd)
                    elif kind == 'http_accept':
                        self.accept_http_client()
                    elif kind == 'http_client':
                        self.handle_http_client_read(fd)

                if not self.running:
                    break
                self.check_timers()
                self.scan_input_devices(force=False)
        finally:
            log('shutting down remote-remapper')
            for c_fd in list(self.http_clients.keys()):
                self.close_http_client(c_fd)
            if self.server_sock is not None:
                try:
                    self.sel.unregister(self.server_sock.fileno())
                except Exception:
                    pass
                try:
                    self.server_sock.close()
                except OSError:
                    pass
            if self.inotify_fd is not None:
                try:
                    self.sel.unregister(self.inotify_fd)
                except Exception:
                    pass
                try:
                    os.close(self.inotify_fd)
                except OSError:
                    pass
                self.inotify_fd = None
            for dev in list(self.devices_by_path.values()):
                self.close_device(dev)
            self.uinput.release_all_and_close()
            try:
                self.sel.unregister(sig_r)
            except Exception:
                pass
            try:
                signal.set_wakeup_fd(old_wakeup)
            except Exception:
                pass
            os.close(sig_r)
            os.close(sig_w)
            self.sel.close()


def main() -> None:
    daemon = RemapperDaemon()
    daemon.run()


if __name__ == '__main__':
    main()
