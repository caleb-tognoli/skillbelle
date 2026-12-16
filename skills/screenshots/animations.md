# screenshots: recording motion

To show motion, from a menu opening to a whole end-to-end flow, use `record` instead of loose frames:

```js
{ playbackRate: 0.25 },   // optional: slows CSS and Web Animations (not JS timers) so more frames land
{ record: '04-menu-opens', clip: 'header', duration: 3000, do: { click: '#menu', wait: 0 } },
{ record: '05-checkout', format: 'mp4', every: 200, do: [{ click: '#cart' }, { fill: '#qty', value: '2' }, { click: '#pay' }, { until: '!!document.querySelector(".done")' }] },
```

- `do`, a step or a list, runs once the first frame is taken, so frame 1 is the state before. It stops after `duration` ms, else `tail` ms (1000) after the `do` steps finish, else after 2 s.
- A frame at most every `every` ms (50), up to `maxFrames` (3000). Raise `SHOTS_TIMEOUT` for runs of more than a few minutes.
- `format`, one or a list:
  - `gif` (default): short interactions. Opens everywhere, including chats and pull requests; 256 colours per frame, so soft gradients can band.
  - `mp4`: long flows, or when exact colours matter.
  - `apng`: full colour, but most apps show only its first frame. Only when the user asks.
- It plays once, at the app's real speed; `loop: true` repeats, `speed: 0.25` slows it.
- It also saves `NN-name-sheet.png`, the distinct frames with their times: check the motion on that. `sheet: false` skips it.
- A selector `clip` is measured once, at the start: clip a container that covers the whole motion, or give a rect. `pad` and `scale` as for `shot`.
- `{ clickBurst: 'name', target: 'css', text?, exact?, count, every, clip?, scale? }` clicks, then saves `count` loose frames `every` ms apart.
