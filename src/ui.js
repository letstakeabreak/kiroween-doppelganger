function htmlEl(tag, attrs = {}, text) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  if (text !== undefined) el.textContent = text;
  return el;
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
  return el;
}

export function renderStatus(container, message, kind = 'note') {
  container.replaceChildren();
  if (!message) return;
  container.append(htmlEl('p', {
    class: 'dg-status dg-status--' + kind,
    role: kind === 'error' ? 'alert' : 'status',
  }, message));
}

export function renderCoverage(container, facts, questions, partial, seed) {
  const stats = [
    ['JavaScript and TypeScript files', facts.length],
    ['Training questions', questions?.training.length ?? 0],
    ['Held-out questions', questions?.heldOut.length ?? 0],
  ];
  const list = htmlEl('dl', { class: 'dg-coverage' });
  for (const [label, value] of stats) {
    const item = htmlEl('div', { class: 'dg-coverage__item' });
    item.append(htmlEl('dt', {}, label), htmlEl('dd', {}, String(value)));
    list.append(item);
  }
  container.replaceChildren(list);
  if (questions) container.append(htmlEl('p', { class: 'dg-caption dg-coverage__seed' }, 'Question seed ' + seed));
  if (partial) {
    container.append(htmlEl('p', { class: 'dg-coverage__note' }, 'Partial source coverage. Some files were outside the scan limits or could not be read.'));
  }
}

export function renderFileIndex(container, paths, selectFile) {
  const list = htmlEl('ul', { class: 'dg-paths', 'aria-label': 'Analysed files' });
  for (const path of paths) {
    const item = htmlEl('li');
    const button = htmlEl('button', { type: 'button', 'data-path': path }, path);
    button.addEventListener('click', () => selectFile(path));
    item.append(button);
    list.append(item);
  }
  container.replaceChildren(list);
}

export function markSelected(container, path) {
  for (const el of container.querySelectorAll('[data-path]')) {
    const selected = el.dataset.path === path;
    el.dataset.selected = selected;
    if (el.tagName === 'BUTTON') el.setAttribute('aria-pressed', String(selected));
  }
}

export function keepFileInView(container, path) {
  const list = container.querySelector('.dg-paths');
  const button = Array.from(list.querySelectorAll('button')).find((item) => item.dataset.path === path);
  if (!button) return;
  const viewport = list.getBoundingClientRect();
  const bounds = button.getBoundingClientRect();
  list.scrollLeft += Math.min(bounds.left - viewport.left, 0) + Math.max(bounds.right - viewport.right, 0);
  list.scrollTop += Math.min(bounds.top - viewport.top, 0) + Math.max(bounds.bottom - viewport.bottom, 0);
}

function renderCodeFrame(filePath, line, source, sourceText) {
  const lines = typeof sourceText === 'string' ? sourceText.split(/\r?\n/) : null;
  const first = lines ? Math.max(1, line - 3) : line;
  const last = lines ? Math.min(lines.length, line + 3) : line;
  const frame = htmlEl('div', { class: 'dg-code' });
  const bar = htmlEl('div', { class: 'dg-code__bar' });
  const pathLink = htmlEl('button', { type: 'button', class: 'dg-text-button dg-evidence__path' }, filePath + ':' + line);
  bar.append(pathLink);
  const code = htmlEl('pre', { id: 'dg-source-line', tabindex: '-1', 'aria-label': 'Source declaration at line ' + line });
  for (let number = first; number <= last; number += 1) {
    const text = number === line ? source : lines[number - 1];
    const row = htmlEl('span', { class: 'dg-code__line' + (number === line ? ' dg-code__line--hit' : '') });
    row.append(htmlEl('span', { class: 'dg-code__number', 'aria-hidden': 'true' }, String(number)), htmlEl('code', {}, text || ' '));
    code.append(row);
  }
  pathLink.addEventListener('click', () => code.focus());
  frame.append(bar, code);
  return frame;
}

function renderSourceRecord(panel, record, evidence, sourceText) {
  if (evidence) {
    const { filePath, line, source, question, split, locations } = evidence;
    const proof = htmlEl('div', { id: 'dg-source-evidence', class: 'dg-evidence' });
    if (question) {
      proof.dataset.questionId = question.id;
      proof.append(
        htmlEl('p', { class: 'dg-tag' }, split + ' question'),
        htmlEl('p', { class: 'dg-evidence__question' }, question.text),
        htmlEl('p', { class: 'dg-caption' }, locations === 1 ? 'Expected source location' : 'One of ' + locations + ' expected source locations')
      );
    } else {
      proof.append(htmlEl('p', { class: 'dg-tag' }, 'Declaration'));
    }
    proof.append(renderCodeFrame(filePath, line, source, sourceText));
    panel.append(proof);
  } else {
    panel.append(htmlEl('p', { class: 'dg-empty' }, 'No declaration detected in this file. Choose another file from the list.'));
  }
  const counts = [
    [record.definitions.length, 'Definitions'],
    [record.imports.length, 'Imports'],
    [record.callSites.length, 'Call sites'],
  ];
  const summary = htmlEl('dl', { class: 'dg-file-facts' });
  for (const [value, label] of counts) {
    const item = htmlEl('div');
    item.append(htmlEl('dt', {}, label), htmlEl('dd', {}, String(value)));
    summary.append(item);
  }
  panel.append(summary);
  if (!record.definitions.length) return;
  const list = htmlEl('ul', { class: 'dg-definitions' });
  for (const { name, line } of record.definitions) {
    const row = htmlEl('li');
    row.append(htmlEl('code', {}, name), htmlEl('span', { class: 'dg-caption' }, 'Line ' + line));
    list.append(row);
  }
  const details = htmlEl('details');
  details.append(htmlEl('summary', {}, 'View definitions'), list);
  panel.append(details);
}

const agentNotes = {
  unavailable: 'This repository has too few facts for a training run.',
  recorded: 'Open a saved evaluation to review model scores.',
  key: 'No model answers yet. Add a key to train.',
  idle: 'Training is ready to start.',
  running: 'Training questions are running.',
  error: 'Training stopped. Retry from the training section.',
  ready: 'No training answers for this file.',
};

function renderAgentRecord(panel, checks, state, evidence) {
  if (!checks.length) {
    const noRecording = state === 'recorded' && document.documentElement.classList.contains('dg-no-recording');
    const empty = htmlEl('div', { class: 'dg-empty' });
    empty.append(htmlEl('p', {}, noRecording ? 'No hosted-model comparison has been recorded yet.' : agentNotes[state]));
    if (state === 'recorded' && !noRecording) {
      empty.append(htmlEl('a', { class: 'dg-text-link', href: '?review=1#dg-review-title' }, 'Open recorded comparison'));
    }
    panel.append(empty);
    return;
  }
  const paired = checks.find(({ question }) => question.id === evidence?.question?.id);
  const ordered = paired ? [paired, ...checks.filter((check) => check !== paired)] : checks;
  const missed = checks.filter(({ agreement }) => agreement < 0.5).length;
  panel.append(htmlEl('p', {}, checks.length + ' checked in training, ' + missed + ' below 50% mean agreement.'));
  const details = htmlEl('details');
  details.open = Boolean(paired);
  const list = htmlEl('ol', { class: 'dg-checks' });
  for (const { question, agreement, replies } of ordered) {
    const item = htmlEl('li', { 'data-question-id': question.id });
    if (paired?.question.id === question.id) {
      item.append(htmlEl('p', { class: 'dg-caption' }, 'Checked answer to this source question'));
    }
    item.append(
      htmlEl('p', {}, question.text),
      htmlEl('p', { class: 'dg-caption' }, 'Mean F1 ' + (100 * agreement).toFixed(1) + '%')
    );
    const answerList = htmlEl('ul', { class: 'dg-replies' });
    replies.forEach((reply, index) => {
      answerList.append(htmlEl('li', {}, 'Answer ' + (index + 1) + ': ' + (reply.join(', ') || 'Empty answer')));
    });
    item.append(answerList);
    list.append(item);
  }
  details.append(htmlEl('summary', {}, 'View training answers'), list);
  panel.append(details);
}

export function renderFileRecord(container, record, state, evidence, sourceText) {
  container.replaceChildren();
  if (!record) {
    container.append(htmlEl('h2', { id: 'dg-record-title' }, 'No source files'));
    return;
  }
  const heading = htmlEl('h2', { id: 'dg-record-title', tabindex: '-1' });
  heading.append(htmlEl('code', {}, record.path));
  const pair = htmlEl('div', { class: 'dg-pair dg-record__pair' });
  const source = htmlEl('section', { class: 'dg-record__panel' });
  source.append(htmlEl('h3', {}, 'Source'));
  renderSourceRecord(source, record, evidence, sourceText);
  const agent = htmlEl('section', { class: 'dg-record__panel' });
  agent.append(htmlEl('h3', {}, 'Agent'));
  renderAgentRecord(agent, record.checks, state, evidence);
  pair.append(source, agent);
  container.append(heading, pair);
}

const mapWidth = 360;
const mapHeight = 240;

function mapPosition(index, count) {
  const angle = (index / Math.max(count, 1)) * 2 * Math.PI - Math.PI / 2;
  return [mapWidth / 2 + 136 * Math.cos(angle), mapHeight / 2 + 92 * Math.sin(angle)];
}

function mapNodeStatus(record, isAgent) {
  if (!isAgent) return 'source';
  if (!record.checks.length) return 'unanswered';
  return record.checks.some(({ agreement }) => agreement < 0.5) ? 'missed' : 'aligned';
}

export function renderMap(container, index, isAgent, selectFile) {
  const { paths, records, edges } = index;
  const svg = svgEl('svg', {
    viewBox: '0 0 ' + mapWidth + ' ' + mapHeight,
    role: 'img',
    'aria-label': isAgent ? 'Agent results map, same file positions as the source map' : 'Source file map, read relative imports as connecting lines',
    class: 'dg-map',
  });
  const positions = new Map(paths.map((path, i) => [path, mapPosition(i, paths.length)]));
  if (!isAgent) {
    for (const { from, to } of edges) {
      const [x1, y1] = positions.get(from);
      const [x2, y2] = positions.get(to);
      svg.append(svgEl('line', { x1, y1, x2, y2, class: 'dg-map__edge' }));
    }
  }
  for (const path of paths) {
    const [x, y] = positions.get(path);
    const status = mapNodeStatus(records.get(path), isAgent);
    const node = svgEl('g', { class: 'dg-map__node dg-map__node--' + status, 'data-path': path, transform: 'translate(' + x + ' ' + y + ')' });
    const title = svgEl('title');
    title.textContent = path;
    const halo = svgEl('circle', { r: 9, class: 'dg-map__halo' });
    const shape = status === 'missed'
      ? svgEl('path', { d: 'M -6 0 L 0 -6 L 6 0 L 0 6 Z', class: 'dg-map__shape' })
      : svgEl('circle', { r: status === 'unanswered' ? 3 : 4.5, class: 'dg-map__shape' });
    node.append(title, halo, shape);
    node.addEventListener('click', () => selectFile(path));
    svg.append(node);
  }
  const caption = htmlEl('p', { class: 'dg-caption' }, isAgent
    ? 'Filled circle: aligned. Diamond: a checked question below 50% F1. Open dot: unchecked.'
    : 'One dot per file. A line connects files with a resolved relative import.');
  container.replaceChildren(svg, caption);
}

const percent = (score) => (score * 100).toFixed(1) + '%';

export function outcomeOf({ baseline, steered }) {
  if (steered > baseline) return 'better';
  if (steered < baseline) return 'worse';
  return 'same';
}

const outcomeLabels = { better: 'Improved', worse: 'Worse', same: 'Unchanged' };

function countOutcomes(rows) {
  const counts = { better: 0, worse: 0, same: 0 };
  for (const row of rows) counts[outcomeOf(row)] += 1;
  return counts;
}

function scoreBar(score, kind) {
  const track = htmlEl('span', { class: 'dg-bar dg-bar--' + kind, 'aria-hidden': 'true' });
  const fill = htmlEl('span', { class: 'dg-bar__fill' });
  fill.style.width = Math.max(0, Math.min(1, score)) * 100 + '%';
  track.append(fill);
  return track;
}

export function renderComparison(container, withoutSteering, withSteering) {
  const measure = htmlEl('dl', { class: 'dg-comparison' });
  for (const [label, score, kind] of [['Without steering', withoutSteering, 'base'], ['With steering', withSteering, 'steer']]) {
    const item = htmlEl('div', { class: 'dg-score' });
    const value = htmlEl('dd', { class: 'dg-score__value' }, 'F1 ' + percent(score));
    item.append(htmlEl('dt', {}, label), value, scoreBar(score, kind));
    measure.append(item);
  }
  const delta = (withSteering - withoutSteering) * 100;
  const change = htmlEl('div', { class: 'dg-score dg-score--delta' });
  change.append(htmlEl('dt', {}, 'Change in points'), htmlEl('dd', { class: 'dg-score__value dg-delta--' + (delta > 0 ? 'better' : delta < 0 ? 'worse' : 'same') },
    (delta > 0 ? '+' : '') + delta.toFixed(1)));
  measure.append(change);
  container.replaceChildren(measure);
}

function renderOutcomeStrip(rows) {
  const counts = countOutcomes(rows);
  const wrap = htmlEl('div', { class: 'dg-outcomes' });
  const strip = htmlEl('ol', { class: 'dg-strip', 'aria-label': 'Outcome for each held-out question in recorded order' });
  rows.forEach((row, index) => {
    const kind = outcomeOf(row);
    strip.append(htmlEl('li', { class: 'dg-strip__cell dg-strip__cell--' + kind, title: 'Question ' + (index + 1) + ': ' + outcomeLabels[kind] }));
  });
  const legend = htmlEl('ul', { class: 'dg-legend' });
  for (const kind of ['better', 'worse', 'same']) {
    const item = htmlEl('li', { class: 'dg-legend__item dg-legend__item--' + kind });
    item.append(htmlEl('span', { class: 'dg-legend__swatch', 'aria-hidden': 'true' }), htmlEl('strong', {}, String(counts[kind])), ' ' + outcomeLabels[kind].toLowerCase());
    legend.append(item);
  }
  wrap.append(strip, legend);
  return wrap;
}

/** Agent pane summary when the saved run used the repository on screen. */
export function renderAgentSummary(container, evaluation, questionId) {
  const box = htmlEl('div', { class: 'dg-agent-summary' });
  const row = evaluation.heldOut.find(({ id }) => id === questionId);
  if (row) {
    const kind = outcomeOf(row);
    const line = htmlEl('div', { class: 'dg-agent-question' });
    line.append(htmlEl('p', {}, 'This question: ' + percent(row.baseline) + ' without steering, ' + percent(row.steered) + ' with it.'),
      htmlEl('span', { class: 'dg-badge dg-badge--' + kind }, outcomeLabels[kind]));
    box.append(line);
  }
  box.append(htmlEl('p', {}, evaluation.model + ' answered 20 held-out questions about this repository, once without steering and once with it.'));
  const scores = htmlEl('div');
  renderComparison(scores, evaluation.withoutSteering, evaluation.withSteering);
  box.append(scores, renderOutcomeStrip(evaluation.heldOut),
    htmlEl('a', { class: 'dg-text-link', href: '?review=1#dg-review-title' }, 'Open all 20 questions'));
  container.replaceChildren(box);
}

/** Compact result for the first screen: scores, delta and one cell per question. */
export function renderPreview(container, evaluation, kiro) {
  const model = evaluation.provenance === 'fixture' ? 'Synthetic test recording' : evaluation.model;
  const meta = htmlEl('p', { class: 'dg-caption' }, model + ' on ' + evaluation.repository + ' @ ' + evaluation.commit.slice(0, 7) + ', one run');
  const scores = htmlEl('div');
  renderComparison(scores, evaluation.withoutSteering, evaluation.withSteering);
  const actions = htmlEl('p', { class: 'dg-preview__actions' });
  actions.append(htmlEl('a', { class: 'dg-text-link', href: '?review=1#dg-review-title' }, 'Open all 20 questions'));
  const parts = [meta, scores, renderOutcomeStrip(evaluation.heldOut), actions];
  if (kiro) {
    const line = htmlEl('p', { class: 'dg-preview__kiro' });
    line.append('Kiro CLI on the same questions: ' + kiro.heldOut.meanF1WithoutSteering.toFixed(2) + ' without, ' +
      kiro.heldOut.meanF1WithSteering.toFixed(2) + ' with steering. ');
    line.append(htmlEl('a', { class: 'dg-text-link', href: 'kiro-compare.html' }, 'See the Kiro run'));
    parts.push(line);
  }
  container.replaceChildren(...parts);
}

export function renderRecordedEvaluation(container, evaluation, questionText = new Map()) {
  const label = evaluation.provenance === 'fixture'
    ? 'Synthetic test recording. No model was called.'
    : (evaluation.provenance === 'openai' ? 'Recorded OpenAI evaluation. ' : 'Recorded Anthropic evaluation. ') + 'Playback makes no model request.';
  const description = htmlEl('p', { class: 'dg-review-meta' }, label);
  const source = htmlEl('a', {
    class: 'dg-text-link',
    href: 'https://github.com/' + evaluation.repository + '/tree/' + evaluation.commit,
  }, evaluation.repository + ' @ ' + evaluation.commit.slice(0, 12));
  const method = htmlEl('p', { class: 'dg-caption dg-review-meta' });
  method.append(source, ' / ' + evaluation.model + ' / ' + evaluation.recordedAt);
  const setup = htmlEl('p', { class: 'dg-caption' },
    'Seed ' + evaluation.seed + ', three responses per training question, one response per question in each held-out pass.');
  const scores = htmlEl('div');
  renderComparison(scores, evaluation.withoutSteering, evaluation.withSteering);

  const order = { better: 0, worse: 1, same: 2 };
  const rows = evaluation.heldOut.map((row, index) => ({ ...row, index })).sort((a, b) =>
    order[outcomeOf(a)] - order[outcomeOf(b)] || (b.steered - b.baseline) - (a.steered - a.baseline) || a.index - b.index);
  const table = htmlEl('table', { class: 'dg-table' });
  table.append(htmlEl('caption', { class: 'dg-caption' }, 'Held-out questions, improved first. F1 per question.'));
  const head = htmlEl('tr');
  for (const name of ['Question', 'Without', 'With', 'Result']) head.append(htmlEl('th', { scope: 'col' }, name));
  const thead = htmlEl('thead');
  thead.append(head);
  const tbody = htmlEl('tbody');
  for (const row of rows) {
    const kind = outcomeOf(row);
    const tr = htmlEl('tr', { class: 'dg-row--' + kind });
    const question = htmlEl('td');
    const text = questionText.get(row.id);
    if (text) question.append(htmlEl('span', { class: 'dg-table__question' }, text));
    question.append(htmlEl('code', { class: 'dg-table__id' }, row.id));
    const cell = (score, barKind) => {
      const td = htmlEl('td', { class: 'dg-table__score' });
      td.append(htmlEl('span', {}, percent(score)), scoreBar(score, barKind));
      return td;
    };
    const result = htmlEl('td');
    result.append(htmlEl('span', { class: 'dg-badge dg-badge--' + kind }, outcomeLabels[kind]));
    tr.append(question, cell(row.baseline, 'base'), cell(row.steered, 'steer'), result);
    tbody.append(tr);
  }
  table.append(thead, tbody);
  const scroller = htmlEl('div', { class: 'dg-table-wrap' });
  scroller.append(table);
  container.replaceChildren(description, method, setup, scores, renderOutcomeStrip(evaluation.heldOut), scroller);
}
