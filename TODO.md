# TODO

Reference model: OpenUtau (follow OpenUtau behavior/SSOT where applicable).

## Voice / synthesis controls

- [x] Define project-level voice-param defaults (sparse defaults that apply when a track has no override).
- [x] Define per-track voice-param overrides that take precedence over project defaults.
- [x] Resolve project/track voice params consistently in render, validation, and UI.
- [x] Keep pitch SSOT as note-based pitch bends/points (OpenUtau-style single pitch curve system); no separate track pitch automation lane.
- [x] Keep dynamics SSOT aligned with OpenUtau (note expressions / OpenUtau-style expression curves, not a duplicate ad-hoc volume lane). Existing note expression editing now covers intensity/modulation/velocity in the note expression lane.
- [ ] Add OpenUtau-style expression controls/curves for supported voice parameters (e.g. gender/breathiness/tension/brightness equivalents) with clear SSOT.
- [ ] Add note-to-note transition/portamento timing controls (OpenUtau-style).
- [ ] Add note-to-note transition/portamento shape/curve controls (OpenUtau-style).
- [ ] Add CV/VC transition behavior controls (OpenUtau-compatible where relevant).
- [ ] Add note-level voice-param overrides/expressions (per-note settings override track/project defaults), OpenUtau-style.
- [ ] Add air control (separate from aspiration).
- [ ] Add aspiration control (separate from air).
- [ ] Add growl/roughness control.
- [ ] Add resonance/formant character control.
- [ ] Add brightness control.
- [ ] Add consonant strength/clarity control.
- [ ] Add phoneme timing/length overrides (user-adjustable phoneme durations, OpenUtau-style).
- [ ] Add phoneme offset/alignment overrides (including consonant/vowel split).
- [ ] Improve overall singing quality/naturalness so voices sound like better singers (less synthetic, better phrasing/note transitions).
- [ ] Revisit Chika's voice profile: higher natural pitch and stronger singing delivery (good at singing, not falsetto).

## Note/input behavior

- [ ] Support `+` extender note lyric (OpenUtau-style): continue/extend the previous lyric/syllable onto the next note for melisma/multisyllabic words.
- [ ] Support `+1`/`+2` (etc.) extender alignment variants for multisyllabic phonemizer syllable selection.
- [ ] Support `+~` / `+*` variants to extend the current syllable instead of advancing to the next syllable.
- [ ] Define `+` extender behavior with existing `-` continuation/rest handling.
- [ ] Define `+` extender import/export and project-format behavior.
