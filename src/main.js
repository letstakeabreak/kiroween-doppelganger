import {
  fetchRepoTree, fetchFileContents, RepoUrlError,
  RateLimitError as GitHubRateLimitError, GitHubFetchError,
} from './github.js';
import { extractFacts, extractEntryPoints } from './facts.js';
import { buildSourceEvidence, generateQuestions, InsufficientFactsError } from './questions.js';
import { readEvaluation } from './review.js';
import { buildFileRecords, selectFileEvidence } from './records.js';
import {
  keepFileInView, markSelected, renderCoverage, renderFileIndex,
  renderAgentSummary, renderFileRecord, renderMap, renderPreview, renderRecordedEvaluation, renderStatus,
} from './ui.js';

const SEED = 20261129;
const sourceExtensions = /\.(js|ts|jsx|tsx|mjs|cjs)$/i;

let analysis = null;
let savedEvaluation = null;
let selectedPath = null;
let operation = null;

const el = (id) => document.getElementById('dg-' + id);

function syncActions() {
  el('repo-form').querySelector('button').disabled = Boolean(operation);
}

function showRecord() {
  const record = analysis.index.records.get(selectedPath);
  const evidence = selectFileEvidence(record, analysis.source.get(selectedPath), analysis.questions);
  renderFileRecord(el('record'), record, analysis.questions ? 'recorded' : 'unavailable', evidence, analysis.source.get(selectedPath));
  const agent = el('record').querySelector('.dg-record__panel:last-child .dg-empty');
  if (agent && savedEvaluation && analysis.repository === savedEvaluation.repository) renderAgentSummary(agent, savedEvaluation, evidence?.question?.id);
  markSelected(el('file-list'), selectedPath);
  markSelected(el('maps'), selectedPath);
  keepFileInView(el('file-list'), selectedPath);
}

function selectFile(path) {
  if (!analysis?.index.records.has(path)) return;
  selectedPath = path;
  showRecord();
}

function showMaps() {
  renderMap(el('true-map'), analysis.index, false, selectFile);
  renderMap(el('belief-map'), analysis.index, true, selectFile);
}

function repoError(error) {
  if (error instanceof RepoUrlError) return 'Enter a public GitHub repository URL.';
  if (error instanceof GitHubRateLimitError) return 'GitHub has paused requests. Wait a moment before retrying.';
  if (error instanceof GitHubFetchError && error.status === 404) {
    return 'GitHub could not find this repository or file. Check that the repository is public and try again.';
  }
  return 'The repository could not be loaded. Check your connection and try again.';
}

async function analyseRepository(repoUrl) {
  operation = 'repository';
  analysis = null;
  selectedPath = null;
  el('workspace').hidden = true;
  el('main').dataset.view = 'entry';
  for (const id of ['true-map', 'belief-map', 'record']) {
    el(id).replaceChildren();
  }
  el('maps').open = false;
  renderStatus(el('status'), 'Loading the repository tree…', 'loading');
  syncActions();

  try {
    const repo = await fetchRepoTree(repoUrl);
    renderStatus(el('status'), 'Reading source files…', 'loading');
    const sourcePaths = repo.tree.map(({ path }) => path).filter((path) => sourceExtensions.test(path));
    const contextPaths = ['README.md', 'readme.md', 'package.json'].filter((path) =>
      repo.tree.some((entry) => entry.path === path)
    );
    const content = await fetchFileContents(repo.owner, repo.repo, [...sourcePaths, ...contextPaths]);
    renderStatus(el('status'), 'Indexing definitions, imports and call sites…', 'loading');

    const files = [];
    for (const [path, text] of content.files) {
      if (!sourceExtensions.test(path)) continue;
      try {
        files.push({ ...extractFacts(text, path), path });
      } catch {
        // The coverage notice includes skipped source files.
      }
    }

    const facts = {
      definitions: files.flatMap((file) => file.definitions),
      imports: files.flatMap((file) => file.imports),
      callSites: files.flatMap((file) => file.callSites),
      dynamicCallSites: files.flatMap((file) => file.dynamicCallSites),
      entryPoints: [],
    };
    const packageText = content.files.get('package.json');
    if (packageText) {
      try {
        facts.entryPoints = extractEntryPoints(JSON.parse(packageText));
      } catch {
        // Source files remain available when package metadata is invalid.
      }
    }

    let questions = null;
    let questionNotice = 'This repository has too few distinct source facts for training. Try a larger JavaScript or TypeScript repository.';
    try {
      questions = generateQuestions(facts, SEED);
    } catch (error) {
      if (!(error instanceof InsufficientFactsError)) questionNotice = 'The questions could not be prepared. Try analysing the repository again.';
    }

    const evidence = questions ? buildSourceEvidence(questions, content.files) : null;
    analysis = { questions, source: content.files, index: buildFileRecords(files), repository: repo.owner + '/' + repo.repo };
    selectedPath = evidence?.locations[0].filePath || analysis.index.paths[0];
    el('repository-title').textContent = repo.owner + '/' + repo.repo;
    renderCoverage(el('coverage'), files, questions, repo.truncated || content.truncated || files.length < sourcePaths.length, SEED);
    renderFileIndex(el('file-list'), analysis.index.paths, selectFile);
    el('files').hidden = files.length === 0;
    el('maps').hidden = files.length === 0;
    if (files.length) showMaps();
    renderStatus(el('question-status'), questions ? '' : questionNotice);
    el('limitation').textContent = 'The source scan covers JavaScript and TypeScript. Dynamic calls and reflection are outside the scan.';
    el('main').dataset.view = 'workspace';
    el('review').hidden = true;
    el('workspace').hidden = false;
    showRecord();
    renderStatus(el('status'), 'Source analysis complete.', 'success');
  } catch (error) {
    renderStatus(el('status'), repoError(error), 'error');
  } finally {
    operation = null;
    syncActions();
  }
}

async function reviewData(path, options) {
  const response = await fetch(new URL(path, window.location.href), { redirect: 'error', ...options });
  if (!response.ok) throw new Error('Evaluation unavailable');
  return response.json();
}

let kiroRecord = null;
function loadKiro() {
  kiroRecord ??= reviewData('kiro-compare.json').catch(() => null);
  return kiroRecord;
}

/** Question wording from the Kiro run, which used the same seed and repository. */
async function questionTexts() {
  const kiro = await loadKiro();
  return new Map((kiro?.heldOut?.perQuestion ?? [])
    .filter((row) => typeof row?.id === 'string' && typeof row.text === 'string')
    .map((row) => [row.id, row.text]));
}

async function showPreview() {
  const body = el('preview-body');
  try {
    const [evaluation, kiro] = await Promise.all([reviewData('evaluation.json').then(readEvaluation), loadKiro()]);
    savedEvaluation = evaluation;
    const sameRun = kiro && kiro.repository === evaluation.repository && kiro.commit === evaluation.commit;
    renderPreview(body, evaluation, sameRun && Number.isFinite(kiro.heldOut?.meanF1WithSteering) ? kiro : null);
  } catch {
    el('preview').hidden = true;
  }
}

async function openRecordedEvaluation() {
  el('review').hidden = false;
  el('review-title').focus();
  el('review').scrollIntoView({ block: 'start' });
  const status = el('review-status');
  renderStatus(status, 'Loading the comparison recording…', 'loading');
  const [saved, session, texts] = await Promise.allSettled([
    reviewData('evaluation.json').then(readEvaluation),
    reviewData('api/evaluation'),
    questionTexts(),
  ]);
  if (saved.status === 'fulfilled') {
    renderRecordedEvaluation(el('review-result'), saved.value, texts.value);
    renderStatus(status, '');
  } else if (session.value?.status === 'ready') {
    el('review-run').hidden = false;
    renderStatus(status, 'Start the prepared comparison. The service provides model access.');
  } else if (session.value?.status === 'running') {
    renderStatus(status, 'A comparison is running. Refresh this page to check for the result.');
  } else {
    renderStatus(status, 'No valid comparison recording is available at this address.', 'error');
  }
}

el('review-run').addEventListener('click', async () => {
  const button = el('review-run');
  if (button.disabled) return;
  button.disabled = true;
  const status = el('review-status');
  renderStatus(status, 'Running training and both held-out passes…', 'loading');
  try {
    const record = readEvaluation(await reviewData('api/evaluation', { method: 'POST' }));
    renderRecordedEvaluation(el('review-result'), record);
    renderStatus(status, '');
  } catch {
    renderStatus(status, 'The comparison did not finish. Contact the review host to restart it.', 'error');
  } finally {
    button.hidden = true;
    el('review-title').focus();
  }
});

const repoForm = el('repo-form');
repoForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const input = el('repo-url');
  const url = input.value.trim();
  if (!url) {
    input.setAttribute('aria-invalid', 'true');
    renderStatus(el('status'), 'Enter a public GitHub repository URL, for example https://github.com/sindresorhus/ky.', 'error');
    input.focus();
    return;
  }
  input.removeAttribute('aria-invalid');
  if (!operation) void analyseRepository(url);
});
syncActions();
// Without a deployed evaluation.json there is nothing to open: hide the playback entry points instead of showing an error page.
fetch(new URL('evaluation.json', window.location.href), { method: 'HEAD', redirect: 'error' })
  .then((response) => { if (!response.ok || !/json/i.test(response.headers.get('content-type') ?? '')) document.documentElement.classList.add('dg-no-recording'); })
  .catch(() => document.documentElement.classList.add('dg-no-recording'));
if (new URLSearchParams(window.location.search).get('review') === '1') {
  el('main').dataset.view = 'review';
  void openRecordedEvaluation();
}
void showPreview();
