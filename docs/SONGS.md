# The .jam format

```
title: Night Bus
bpm: 124
key: a minor
phrase: 4

[layers]
kick = s("bd*4").bank("tr909").gain(.8)
bass = note("<a1 f1 c2 g1>").s("sawtooth").lpf(600).gain(.32)

[sections]
8 | kick | Just the engine.
16 | kick, bass |

[ending]
code = note("[a2,e3,c4]").s("supersaw").slow(4).clip(.5).release(.6).gain(.2)
loop: 4
ring: 2
tail: 1
say: Good night.

[mix]
kick: 0.9
```

- **phrase**: changes come in only on multiples of this many bars. Every section's length is a multiple of it. Use 8 when a layer has a pattern of 8 bars.
- **layers**: one Strudel expression each. One cycle is one bar.
- **sections**: bars (4 or 8 sound best; the app splits longer parts of songs that models write), the layers that play, and what the narrator says (may be empty). A line ends with `.`, `!` or `?`, because speech engines take their tone from it. It may start with a mood for the voice, which is not shown or read out: `[excited] Here we go!` Moods: warm, happy, excited, calm, dreamy, playful, curious, proud, serious, wistful, sad, tense, surprised, whisper, shout. The option "Narrator emotion" goes before it.
- **ending**: the last chord. `loop` is the number in `.slow(...)`, `ring` is how many bars it sounds (loop times clip), `tail` is time for the echo.
- **mix**: loudness per layer, written by the mixer. 1 is normal.

Lines that start with `#` are ignored.
