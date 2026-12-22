/**
 * Measure the finished promo video. Development only.
 *
 *   node tools/check-promo.mjs <video.mp4> [--work DIR] [--calibrate]
 *
 * The point of a promo built from still screenshots is that it is easy to ship
 * one where a beat never drew, a line of narration landed over the wrong
 * picture, or the whole thing is a slideshow of identical frames. None of that
 * shows up in a file listing, so this reads the encoded file back.
 *
 * --calibrate runs the same comparisons against deliberately wrong pairings,
 * which is the only way to know the checks can fail at all.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const VIDEO = path.resolve(argv.find((a) => !a.startsWith('--')) || '');
const i = argv.indexOf('--work');
const WORK = path.resolve(i === -1 ? path.dirname(VIDEO) : argv[i + 1]);
const CALIBRATE = argv.includes('--calibrate');

if (!fs.existsSync(VIDEO)) { console.error(`no such video: ${VIDEO}`); process.exit(1); }
const TL = JSON.parse(fs.readFileSync(path.join(WORK, 'timeline.json'), 'utf8'));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'promo-check-'));

let pass = 0, fail = 0;
const ok = (cond, msg) => { cond ? pass++ : fail++; console.log(`${cond ? 'PASS' : 'FAIL'} ${msg}`); };

function sh(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8' });
  return `${r.stdout || ''}${r.stderr || ''}`;
}
const probe = (entries, stream) => sh('ffprobe', [
  '-v', 'error', '-select_streams', stream, '-show_entries', entries, '-of', 'default=nw=1', VIDEO
]);

/** One frame of the video, as a PNG, taken from the middle of frame index k. */
function frameAt(t, tag) {
  const out = path.join(TMP, `v-${tag}.png`);
  const k = Math.round(t * TL.fps);
  sh('ffmpeg', ['-hide_banner', '-y', '-loglevel', 'error',
    '-ss', ((k + 0.5) / TL.fps).toFixed(4), '-i', VIDEO, '-frames:v', '1', out]);
  if (!fs.existsSync(out)) throw new Error(`could not read a frame at ${t}s`);
  return out;
}

/** dB; identical images give "inf". Higher means more alike. */
function psnr(a, b, crop) {
  const lavfi = crop ? `[0:v]crop=${crop}[x];[1:v]crop=${crop}[y];[x][y]psnr` : 'psnr';
  const out = sh('ffmpeg', ['-hide_banner', '-i', a, '-i', b, '-lavfi', lavfi, '-f', 'null', '-']);
  const m = out.match(/average:([0-9.]+|inf)/);
  if (!m) throw new Error(`psnr produced nothing:\n${out.slice(-400)}`);
  return m[1] === 'inf' ? Infinity : Number(m[1]);
}

function luma(file) {
  const out = sh('ffmpeg', ['-hide_banner', '-i', file,
    '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG', '-f', 'null', '-']);
  return Number((out.match(/YAVG=([0-9.]+)/) || [])[1]);
}

console.log(`Reading ${VIDEO}\n`);

/* ------------------------------------------------- container and streams */

const v = probe('stream=width,height,r_frame_rate,codec_name,pix_fmt,color_range', 'v:0');
const a = probe('stream=codec_name,sample_rate,channels,duration', 'a:0');
const dur = Number(sh('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', VIDEO]).trim());
const get = (text, key) => (text.match(new RegExp(`^${key}=(.*)$`, 'm')) || [])[1];

ok(get(v, 'width') === '1920' && get(v, 'height') === '1080', `1920x1080 (got ${get(v, 'width')}x${get(v, 'height')})`);
ok(get(v, 'r_frame_rate') === `${TL.fps}/1`, `${TL.fps}fps (got ${get(v, 'r_frame_rate')})`);
ok(get(v, 'codec_name') === 'h264', `h.264 (got ${get(v, 'codec_name')})`);
// yuvj420p here would mean full-range pixels, which a player that ignores the
// flag renders with the darks crushed. This film is mostly dark.
ok(get(v, 'pix_fmt') === 'yuv420p', `yuv420p, the only pixel format every player takes (got ${get(v, 'pix_fmt')})`);
ok(get(v, 'color_range') === 'tv', `studio range, tagged (got ${get(v, 'color_range') || 'untagged'})`);
ok(Math.abs(dur - TL.total) < 0.25, `runs ${TL.total.toFixed(2)}s as planned (got ${dur.toFixed(2)}s)`);
ok(get(a, 'codec_name') === 'aac', `narration track is aac (got ${get(a, 'codec_name') || 'none'})`);
ok(get(a, 'sample_rate') === '48000', `48kHz audio (got ${get(a, 'sample_rate')})`);

/* ------------------------------------------------------------- loudness */

const eb = sh('ffmpeg', ['-hide_banner', '-i', VIDEO, '-filter_complex', 'ebur128=peak=true', '-f', 'null', '-']);
const tail = eb.slice(eb.lastIndexOf('Integrated loudness'));
const lufs = Number((tail.match(/I:\s*(-?[0-9.]+) LUFS/) || [])[1]);
const peak = Number((tail.match(/Peak:\s*(-?[0-9.]+) dBFS/) || [])[1]);
ok(lufs > -16 && lufs < -12, `loudness ${lufs} LUFS sits in YouTube's range (-16 to -12)`);
ok(peak <= -1.0, `true peak ${peak} dBFS leaves headroom (want -1.0 or lower)`);

/* ----------------------------------------------------------- the frames */

// Everything outside this rectangle is the title column and the drifting
// background, which change on every frame by design. Judging whether a beat
// actually drew anything has to look only at the window.
const WINDOW = '1280:800:600:140';

const mids = TL.beats.map((b) => frameAt(b.start + b.dur / 2, `mid-${b.id}`));
for (const [n, b] of TL.beats.entries()) {
  const y = luma(mids[n]);
  ok(y > 10 && y < 245, `${b.id}: frame is a picture, not a blank (mean luma ${y.toFixed(1)})`);
}

for (let n = 1; n < TL.beats.length; n++) {
  const d = psnr(mids[n - 1], mids[n]);
  ok(d < 30, `${TL.beats[n - 1].id} -> ${TL.beats[n].id}: the screen really changes (psnr ${d.toFixed(1)}dB, want under 30)`);
}

// Each beat animates something in: a ring, a magnifier, a card. If the seek
// function ever stops being called, these two frames come out identical.
for (const b of TL.beats) {
  const early = frameAt(b.start + 0.25, `early-${b.id}`);
  const settled = frameAt(b.start + Math.min(1.9, b.dur - 0.5), `set-${b.id}`);
  const d = psnr(early, settled);
  ok(d < 42, `${b.id}: something animates in over the first seconds (psnr ${d.toFixed(1)}dB, want under 42)`);
}

/* ------------------------------------------- what the encode cost the UI */

// The frames are captured as JPEG and then encoded again as h.264, and the
// whole film is converted from full range to studio range on the way. These
// are the same moments rendered straight to PNG, so the number is the cost of
// all of that together, measured over the window where the UI text lives.
//
// The pipeline as built measures 36 to 38dB. 34 is not a quality standard, it
// is a regression line: a frame that drops under it has lost something the
// settings above were supposed to keep, and the calibration pass below shows
// what an unrelated frame scores for comparison.
const FLOOR = 34;
const refDir = path.join(WORK, 'frames-preview');
const sample = TL.beats.filter((b) => b.shot).slice(0, 3).map((b) => b.start + b.dur / 2);
sh('node', [path.join(ROOT, 'tools', 'make-promo.mjs'), '--work', WORK,
  '--frames', sample.map((t) => Math.round(t * TL.fps) / TL.fps).map((t) => t.toFixed(2)).join(',')]);
for (const t of sample) {
  const snapped = Math.round(t * TL.fps) / TL.fps;
  const ref = path.join(refDir, `t-${snapped.toFixed(2).replace('.', '_')}.png`);
  if (!fs.existsSync(ref)) { ok(false, `reference frame for ${snapped.toFixed(2)}s was not rendered`); continue; }
  const d = psnr(ref, frameAt(snapped, `rt-${snapped.toFixed(2)}`), WINDOW);
  ok(d >= FLOOR, `t=${snapped.toFixed(2)}s: the screenshot survives the encode (psnr ${d.toFixed(1)}dB, floor ${FLOOR})`);
}

/* ---------------------------------------------------------------- audio */

// silencedetect logs at info level: -loglevel error would hide every line and
// leave this check reporting nothing at all.
const sd = sh('ffmpeg', ['-hide_banner', '-i', VIDEO, '-af', 'silencedetect=n=-45dB:d=0.25', '-f', 'null', '-']);
const silences = [];
let open = null;
for (const line of sd.split(/\r?\n/)) {
  const s = line.match(/silence_start:\s*(-?[0-9.]+)/);
  const e = line.match(/silence_end:\s*([0-9.]+)/);
  if (s) open = Number(s[1]);
  if (e && open !== null) { silences.push([open, Number(e[1])]); open = null; }
}
if (open !== null) silences.push([open, TL.total]);
const quietAt = (t) => silences.some(([s, e]) => t >= s - 0.05 && t <= e + 0.05);

for (let n = 1; n < TL.beats.length; n++) {
  ok(quietAt(TL.beats[n].start), `${TL.beats[n].id}: the cut lands in silence, not mid-word (${TL.beats[n].start.toFixed(2)}s)`);
}
// Not "is it loud at the midpoint": a comma in the middle of a line is a real
// pause, and the first take failed on one. What matters is that most of the
// window the picture was timed to actually carries the voice.
for (const b of TL.beats) {
  const from = b.voiceAt, to = b.voiceAt + b.speech;
  let quiet = 0;
  for (const [s, e] of silences) quiet += Math.max(0, Math.min(e, to) - Math.max(s, from));
  const spoken = 1 - quiet / b.speech;
  ok(spoken > 0.6, `${b.id}: ${(spoken * 100).toFixed(0)}% of its ${b.speech.toFixed(1)}s window carries narration`);
}

/* ------------------------------------------------------------ calibrate */

if (CALIBRATE) {
  console.log('\nCalibration: the same checks, pointed at things that should fail.');
  const same = psnr(mids[0], mids[0]);
  ok(!(same < 30), `comparing a frame with itself does NOT read as a change (psnr ${same === Infinity ? 'inf' : same.toFixed(1)}dB)`);
  const wrong = psnr(mids[0], mids[2], WINDOW);
  ok(!(wrong >= FLOOR), `an unrelated frame does NOT pass the round trip check (psnr ${wrong.toFixed(1)}dB)`);
  ok(quietAt(0.05) === true, `the very start is correctly silent`);
  ok(!quietAt(TL.beats[1].voiceAt + 1.0), `one second into a line is correctly not silent`);
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
