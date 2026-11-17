// Self-test for shots.mjs: no app needed.
//   node <screenshots skill folder>/shots.mjs <screenshots skill folder>/examples/selftest.mjs <scratch dir>/selftest
// Expect 3 PNGs, exit code 0, and no msedge.exe left whose command line contains "agent-shots-".
const page = `<!doctype html><title>t</title><body style="font:16px sans-serif;padding:24px">
<input id="name"><button id="go" onclick="document.getElementById('out').textContent='Hello '+document.getElementById('name').value">Go</button>
<p id="out"></p>
<button onclick="document.getElementById('out').textContent='wrong'">Avvia attrezzaggio</button><button onclick="document.getElementById('out').textContent='exact'">Avvia</button></body>`;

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
];
