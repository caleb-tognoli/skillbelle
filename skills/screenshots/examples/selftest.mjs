// Self-test for shots.mjs: no app needed.
//   node <screenshots skill folder>/shots.mjs <screenshots skill folder>/examples/selftest.mjs <scratch dir>/selftest
// Copy it to a scratch folder first: the contact sheet lands next to the scenario file.
// Expect 7 files (04-bar-grows as .gif, .mp4 and animated .png, plus 04-bar-grows-sheet.png), selftest-sheet.png
// with the 3 stills, exit code 0, and no msedge.exe left whose command line contains "agent-shots-".
const page = `<!doctype html><title>t</title><body style="font:16px sans-serif;padding:24px">
<input id="name"><button id="go" onclick="document.getElementById('out').textContent='Hello '+document.getElementById('name').value">Go</button>
<p id="out"></p>
<button onclick="document.getElementById('out').textContent='wrong'">Avvia attrezzaggio</button><button onclick="document.getElementById('out').textContent='exact'">Avvia</button>
<div id="track" style="width:320px;margin-top:16px;background:#eee"><div id="bar" style="width:20px;height:24px;background:#2563eb;transition:width .6s ease-in-out"></div></div>
<button id="grow" onclick="document.getElementById('bar').style.width='320px'">Grow</button></body>`;

export const width = 800, height = 400;
export const steps = [
    { nav: 'data:text/html,' + encodeURIComponent(page), settle: 300 },
    { shot: '01-empty-form' },
    { fill: '#name', value: 'shots' },
    { click: '#go' },
    { until: `document.getElementById('out').textContent === 'Hello shots'` },
    { shot: '02-after-click' },
    { shot: '03-clip-output', clip: '#out, #go' },
    { click: 'button', text: 'avvia', exact: true },
    { until: `document.getElementById('out').textContent === 'exact'`, timeout: 3000 },
    { record: '04-bar-grows', format: ['gif', 'mp4', 'apng'], clip: '#track', pad: 0, do: { click: '#grow', wait: 700 }, tail: 300 },
];
