export function make(parent, tag, className = '', text = '') {
  const el = document.createElement(tag);
  el.className = className;
  if (text) el.textContent = text;
  parent.append(el);
  return el;
}

export function icon(parent, path, size = 20) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({viewBox:'0 0 24 24', width:size, height:size, fill:'none',
    stroke:'currentColor', 'stroke-width':1.8, 'stroke-linecap':'round', 'stroke-linejoin':'round', 'aria-hidden':'true'}))
    svg.setAttribute(key, value);
  const line = document.createElementNS(svg.namespaceURI, 'path');
  line.setAttribute('d', path);
  svg.append(line);
  parent.append(svg);
}

export function card(parent, name, path) {
  const section = make(parent, 'section');
  const heading = make(section, 'h2');
  icon(heading, path);
  heading.append(name);
  return section;
}
