// One Claude-Code-like full screen: every row cleared and rewritten in true colour, a spinner line at the bottom.
const words = 'Reading file Edit Bash grep renderer.js main.cjs const function return await tokens thinking'.split(' ');
let frame = 0;
function screen(rows = 40, cols = 150) {
  frame++;
  let s = '\x1b[?2026h\x1b[H';
  for (let r = 1; r <= rows; r++) {
    s += `\x1b[${r};1H\x1b[2K`;
    let line = '';
    while (line.length < cols - 20) {
      const w = words[(r * 7 + frame + line.length) % words.length];
      const c = (r * 40 + frame * 3 + line.length) % 255;
      line += `\x1b[38;2;${c};${255 - c};${(c * 3) % 255}m${w} \x1b[2m${frame % 997}\x1b[22m `;
    }
    s += line + '\x1b[0m';
  }
  return s + `\x1b[${rows + 1};1H\x1b[2K\x1b[38;2;255;138;61m${'⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[frame % 10]} Working… (${frame} frames)\x1b[0m\x1b[?2026l`;
}
module.exports = { screen };
