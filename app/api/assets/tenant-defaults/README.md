# Default tenant audio (Neuron)

Fixed prompts copied onto every **new** tenant at create time.

| File | Role in panel |
|------|----------------|
| `welcome.mp3` / `.wav` | خوشامدگویی — IVR `greet` on default menu `i1` |
| `nazar-start.mp3` / `.wav` | شروع نظرسنجی — `survey.qs[0].snd` (rating 1–5) |
| `nazar-end.mp3` / `.wav` | پایان نظرسنجی — `survey.thanks` |

WAVs are Asterisk-ready: mono, 8 kHz, s16 PCM (same as `POST /sounds` via ffmpeg).
MP3s are the source uploads; seed prefers WAV when present and falls back to converting MP3.

Do not delete these from a live tenant’s «صداها» unless you replace the IVR/survey bindings.
