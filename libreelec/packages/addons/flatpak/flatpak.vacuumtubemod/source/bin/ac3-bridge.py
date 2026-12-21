#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-2.0-or-later
# Copyright (C) 2026-present Team LibreELEC (https://libreelec.tv)
#
# 5.1 PCM (PulseAudio monitor of the "vtmod" sink) -> AC-3 (ffmpeg) -> IEC 61937 bursts -> HDMI ALSA device.
# Lets a display that only advertises 2ch LPCM (but AC-3 5.1) play all six channels, like Kodi's passthrough.
# Started/stopped by hdr-watcher.py.

import ctypes
import os
import queue
import signal
import subprocess
import sys
import threading
import time

FFMPEG = os.environ.get('VTMOD_FFMPEG', '/storage/ffmpeg')
SOURCE = os.environ.get('VTMOD_AC3_SOURCE', 'vtmod.monitor')
PCM_NAME = os.environ.get('VTMOD_AC3_PCM', '')
LOG = '/tmp/vtmod-ac3-bridge.log'

CH_MAP = 'front-left,front-right,front-center,lfe,side-left,side-right'  # same as the vtmod sink and as Chromium's 5.1
RATE = 48000
CHANNELS = 6
CHUNK_MS = 10
CHUNK_BYTES = RATE * CHANNELS * 2 * CHUNK_MS // 1000
IDLE_AFTER = 0.10  # seconds without capture data before we feed silence to keep the AC-3 stream running
IDLE_CHUNK = b'\0' * (CHUNK_BYTES * 2)
MAX_BACKLOG = 10  # chunks; beyond this we drop (clock drift between PulseAudio and the HDMI clock)

_running = True


def log(msg: str) -> None:
    try:
        with open(LOG, 'a') as f:
            f.write(f"{time.strftime('%H:%M:%S')} {msg}\n")
    except OSError:
        pass


class PulseSource:
    """Record from a PulseAudio source via libpulse-simple (s16le, 48 kHz, 6 ch)."""

    class SampleSpec(ctypes.Structure):
        _fields_ = [('format', ctypes.c_int), ('rate', ctypes.c_uint32), ('channels', ctypes.c_uint8)]

    class ChannelMap(ctypes.Structure):
        _fields_ = [('channels', ctypes.c_uint8), ('map', ctypes.c_int * 32)]

    class BufferAttr(ctypes.Structure):
        _fields_ = [(n, ctypes.c_uint32) for n in ('maxlength', 'tlength', 'prebuf', 'minreq', 'fragsize')]

    def __init__(self, source: str):
        self.lib = ctypes.CDLL('libpulse-simple.so.0')
        self.lib.pa_simple_new.restype = ctypes.c_void_p
        self.lib.pa_simple_new.argtypes = [
            ctypes.c_char_p, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_char_p,
            ctypes.POINTER(self.SampleSpec), ctypes.POINTER(self.ChannelMap), ctypes.POINTER(self.BufferAttr),
            ctypes.POINTER(ctypes.c_int),
        ]
        self.lib.pa_simple_read.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_size_t, ctypes.POINTER(ctypes.c_int)]
        self.lib.pa_simple_free.argtypes = [ctypes.c_void_p]
        # Without an explicit map PulseAudio would assume its default 6ch layout and remap our channels around.
        core = ctypes.CDLL('libpulse.so.0')
        core.pa_channel_map_parse.restype = ctypes.c_void_p
        core.pa_channel_map_parse.argtypes = [ctypes.POINTER(self.ChannelMap), ctypes.c_char_p]
        cmap = self.ChannelMap()
        if not core.pa_channel_map_parse(ctypes.byref(cmap), CH_MAP.encode()) or cmap.channels != CHANNELS:
            raise RuntimeError('cannot parse channel map')
        ss = self.SampleSpec(3, RATE, CHANNELS)  # PA_SAMPLE_S16LE = 3
        attr = self.BufferAttr(0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFFF, 0xFFFFFFFF, CHUNK_BYTES)
        err = ctypes.c_int(0)
        self.h = self.lib.pa_simple_new(None, b'vtmod-ac3', 2, source.encode(), b'monitor',
                                        ctypes.byref(ss), ctypes.byref(cmap), ctypes.byref(attr), ctypes.byref(err))
        if not self.h:
            raise RuntimeError(f'pa_simple_new failed ({err.value}) for source {source}')

    def read(self) -> bytes:
        buf = ctypes.create_string_buffer(CHUNK_BYTES)
        err = ctypes.c_int(0)
        if self.lib.pa_simple_read(self.h, buf, CHUNK_BYTES, ctypes.byref(err)) < 0:
            raise RuntimeError(f'pa_simple_read failed ({err.value})')
        return buf.raw


class AlsaOut:
    def __init__(self, name: str):
        self.lib = ctypes.CDLL('libasound.so.2')
        self.lib.snd_pcm_writei.restype = ctypes.c_long
        self.lib.snd_pcm_writei.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_ulong]
        self.lib.snd_pcm_recover.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_int]
        self.lib.snd_pcm_set_params.argtypes = [
            ctypes.c_void_p, ctypes.c_int, ctypes.c_int, ctypes.c_uint, ctypes.c_uint, ctypes.c_int, ctypes.c_uint,
        ]
        self.pcm = ctypes.c_void_p()
        deadline = time.monotonic() + 10.0
        while True:
            err = self.lib.snd_pcm_open(ctypes.byref(self.pcm), name.encode(), 0, 0)
            if err == 0:
                break
            if time.monotonic() > deadline:
                raise RuntimeError(f'cannot open ALSA device {name}: error {err}')
            time.sleep(0.25)  # PulseAudio may still be releasing the device
        err = self.lib.snd_pcm_set_params(self.pcm, 2, 3, 2, RATE, 0, 80000)  # S16_LE, interleaved, 2ch, 80 ms
        if err < 0:
            raise RuntimeError(f'snd_pcm_set_params failed: {err}')

    def write(self, data: bytes) -> None:
        pos = 0
        frames_total = len(data) // 4
        while pos < frames_total and _running:
            n = self.lib.snd_pcm_writei(self.pcm, data[pos * 4:], frames_total - pos)
            if n < 0:
                if self.lib.snd_pcm_recover(self.pcm, int(n), 1) < 0:
                    raise RuntimeError(f'ALSA write failed: {n}')
                continue
            pos += n

    def close(self) -> None:
        try:
            self.lib.snd_pcm_close(self.pcm)
        except Exception:
            pass


def ffmpeg_cmd() -> list[str]:
    return [
        FFMPEG, '-hide_banner', '-loglevel', 'error',
        '-fflags', '+nobuffer', '-probesize', '32', '-analyzeduration', '0',
        '-f', 's16le', '-ar', str(RATE), '-ac', str(CHANNELS), '-i', '-',
        # input order FL FR FC LFE SL SR (Chromium's 5.1) -> AC-3 5.1 (surrounds)
        '-af', 'pan=5.1|FL=c0|FR=c1|FC=c2|LFE=c3|BL=c4|BR=c5',
        '-c:a', 'ac3', '-b:a', '640k',
        '-flush_packets', '1', '-muxdelay', '0', '-muxpreload', '0',
        '-f', 'spdif', '-',
    ]


def main() -> int:
    global _running
    try:  # die with the watcher
        ctypes.CDLL('libc.so.6').prctl(1, signal.SIGTERM)
    except Exception:
        pass
    signal.signal(signal.SIGTERM, lambda *_: globals().__setitem__('_running', False))
    if not PCM_NAME:
        log('no VTMOD_AC3_PCM given')
        return 2

    try:
        src = PulseSource(SOURCE)
        out = AlsaOut(PCM_NAME)
        ff = subprocess.Popen(ffmpeg_cmd(), stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    except Exception as e:
        log(f'start failed: {e}')
        return 3
    log(f'running: source={SOURCE} pcm={PCM_NAME}')

    q: queue.Queue[bytes] = queue.Queue()
    failed: list[str] = []

    def reader() -> None:
        try:
            while _running:
                data = src.read()
                if q.qsize() > MAX_BACKLOG:
                    try:
                        q.get_nowait()
                    except queue.Empty:
                        pass
                q.put(data)
        except Exception as e:
            failed.append(f'capture: {e}')

    def writer() -> None:
        pending = b''
        try:
            while _running:
                d = os.read(ff.stdout.fileno(), 65536)
                if not d:
                    failed.append('ffmpeg ended')
                    return
                pending += d
                n = len(pending) // 4 * 4
                if n:
                    out.write(pending[:n])
                    pending = pending[n:]
        except Exception as e:
            failed.append(f'output: {e}')

    def errlog() -> None:
        for line in ff.stderr:
            log('ffmpeg: ' + line.decode(errors='replace').rstrip())

    for fn in (reader, writer, errlog):
        threading.Thread(target=fn, daemon=True).start()

    last_data = time.monotonic()
    try:
        while _running and not failed:
            try:
                data = q.get(timeout=0.02)
                last_data = time.monotonic()
            except queue.Empty:
                if time.monotonic() - last_data < IDLE_AFTER:
                    continue
                data = IDLE_CHUNK
                time.sleep(0.015)
            ff.stdin.write(data)
            ff.stdin.flush()
    except (BrokenPipeError, OSError) as e:
        failed.append(f'ffmpeg pipe: {e}')
    finally:
        _running = False
        try:
            ff.terminate()
        except Exception:
            pass
        out.close()
    if failed:
        log('stopped: ' + '; '.join(failed))
        return 1
    log('stopped')
    return 0


if __name__ == '__main__':
    sys.exit(main())
