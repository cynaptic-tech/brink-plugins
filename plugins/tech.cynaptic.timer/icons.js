/**
 * The few icons the timer's buttons show, drawn in SVG on a 16-point grid in the text's color.
 * Each button that shows one has an `aria-label`; the icon itself is hidden from screen readers.
 */

const SVG = 'http://www.w3.org/2000/svg';

/** Each icon's shapes: `[element, attributes]`. Filled unless it says `stroke`. */
const ICONS = {
  play: [['path', { d: 'M5 3.2v9.6c0 .5.6.8 1 .5l7.2-4.8a.6.6 0 0 0 0-1L6 2.7c-.4-.3-1 0-1 .5z' }]],
  pause: [
    ['rect', { x: '4', y: '3', width: '2.8', height: '10', rx: '0.7' }],
    ['rect', { x: '9.2', y: '3', width: '2.8', height: '10', rx: '0.7' }],
  ],
  restart: [
    ['path', { d: 'M12.6 9.2A4.8 4.8 0 1 1 11 4.3', stroke: true }],
    ['path', { d: 'M12.9 1.8v3.6H9.3z' }],
  ],
  close: [['path', { d: 'M4.5 4.5l7 7M11.5 4.5l-7 7', stroke: true }]],
  up: [['path', { d: 'M4.5 10l3.5-3.5 3.5 3.5', stroke: true }]],
  down: [['path', { d: 'M4.5 6l3.5 3.5 3.5-3.5', stroke: true }]],
  minus: [['path', { d: 'M4 8h8', stroke: true }]],
  plus: [['path', { d: 'M4 8h8M8 4v8', stroke: true }]],
};

/** An icon's SVG element, by name. */
export function icon(name) {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', `icon icon-${name}`);
  for (const [tag, attributes] of ICONS[name]) {
    const shape = document.createElementNS(SVG, tag);
    for (const [attribute, value] of Object.entries(attributes)) {
      if (attribute !== 'stroke') shape.setAttribute(attribute, value);
    }
    shape.setAttribute('class', attributes.stroke ? 'stroked' : 'filled');
    svg.append(shape);
  }
  return svg;
}
