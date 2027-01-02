// Posts the findings of a review as one pull request review. --print shows the request and sends nothing.
import process from 'node:process';

const {
  GITHUB_REPOSITORY: repo,
  GITHUB_TOKEN: token,
  PR: pr,
  HEAD: head,
  FROM: from,
  REVIEW: review,
  RESULT: result,
} = process.env;
const MOST = 60000;
const LABELS = { important: 'Important', pre_existing: 'Older than this change', nit: 'Nit' };

// A model does not always answer as asked. What is not in its place is posted as it is, and never left out without a word.
const textIn = (one) => (typeof one === 'string' ? one : one == null ? '' : JSON.stringify(one));
const listIn = (list) =>
  (Array.isArray(list) ? list : [list]).map(textIn).filter((one) => one.trim());

function findingIn(one) {
  const { path, line, severity, problem, example, fix } = Object(one);
  const named = textIn(severity)
    .toLowerCase()
    .replace(/[^a-z]+/g, '_')
    .replace(/^_|_$/g, '');
  const asked = typeof problem === 'string';
  return {
    path: textIn(path),
    line: Number(textIn(line).match(/\d+/)?.[0] ?? 0),
    severity: named in LABELS ? named : 'important',
    problem: asked ? problem : textIn(one),
    example: asked ? textIn(example) : '',
    fix: asked ? textIn(fix) : '',
  };
}

function reviewOf(text) {
  const one = JSON.parse(text);
  // Without a list of findings nobody knows if there are any.
  if (one.complete !== true && one.complete !== false) throw new Error(`Not a review: ${text}`);
  if (!Array.isArray(one.findings)) throw new Error(`Not a review: ${text}`);
  // The model can copy the empty finding of the form.
  const findings = one.findings
    .map(findingIn)
    .filter(({ path, problem }) => path || problem.trim());
  return {
    complete: one.complete,
    missing: textIn(one.missing),
    findings,
    fixed: listIn(one.fixed),
    open: listIn(one.open),
    followed: listIn(one.followed),
  };
}

async function github(path, body) {
  const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      accept: 'application/vnd.github+json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body && JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return response.json();
}

// GitHub takes a comment only on a line that the diff shows.
function linesOf(patch) {
  const lines = new Set();
  let line = 0;
  for (const text of patch.split('\n')) {
    const hunk = text.match(/^@@ -\S+ \+(\d+)/);
    if (hunk) line = Number(hunk[1]);
    else if (text.startsWith('+') || text.startsWith(' ')) lines.add(line++);
  }
  return lines;
}

async function shownLines() {
  const shown = new Map();
  for (let page = 1; ; page++) {
    const files = await github(`pulls/${pr}/files?per_page=100&page=${page}`);
    for (const file of files) shown.set(file.filename, file.patch && linesOf(file.patch));
    if (files.length < 100) return shown;
  }
}

// As it is: a fence, a run of backticks up to the same run in one paragraph, and a link.
const AS_IS =
  /```[\s\S]*?```|(?<!`)(`+)(?!`)(?:(?!(?<!`)\1(?!`)|\n[ \t]*(?:\n|[-*+>#]|\d+[.)]))[\s\S])+(?<!`)\1(?!`)|https?:\/\/[^\s<>()`]+/;
const AS_IS_OR_NAME = new RegExp(`${AS_IS.source}|@(?=\\w)`, 'g');
// Anywhere else, @objc or @property would call the person with that name.
const quiet = (text) =>
  text
    .replace(/sk-ant-[\w-]+/g, '[removed]')
    .replace(AS_IS_OR_NAME, (part) => (part === '@' ? '@<!-- -->' : part));

// Each part on its own, as a backtick without a partner ends with its paragraph.
const textOf = ({ severity, problem, example, fix }) =>
  [`**${LABELS[severity]}.** ${quiet(problem)}`, quiet(example), fix && `Fix: ${quiet(fix)}`]
    .filter(Boolean)
    .join('\n\n');
const listOf = (title, items) =>
  items.length ? `${title}\n\n${items.map((item) => `- ${quiet(item)}`).join('\n')}` : '';

const { complete, missing, findings, fixed, open, followed } = reviewOf(review);
const shown = await shownLines();
const inDiff = findings.filter(({ path, line }) => shown.get(path)?.has(line));
const outside = findings.filter((finding) => !inDiff.includes(finding));
const count = Object.entries(LABELS)
  .map(([severity, label]) => [
    findings.filter((one) => one.severity === severity).length,
    label.toLowerCase(),
  ])
  .filter(([many]) => many > 0)
  .map(([many, label]) => `${many} ${label}`)
  .join(', ');

const news = open.length > 0 ? 'Found nothing new' : 'Found no problem';
const outcome = count ? `Found: ${count}.` : complete ? `${news}.` : `${news} in what it read.`;
const whereOf = ({ path, line }) => {
  const place = `\`${path || 'no file'}${line > 0 ? `:${line}` : ''}\``;
  return shown.has(path) ? `${place}, where GitHub takes no comment` : `${place}, not in this diff`;
};
const parts = [
  `Read ${from.slice(0, 7)} to ${head.slice(0, 7)}. ${outcome}`,
  complete ? '' : `**This review is not complete.** ${quiet(missing)}`,
  result === 'failure' && complete ? '**The run failed after this review.**' : '',
  ...outside.map((one) => `${whereOf(one)}\n\n${textOf(one)}`),
  listOf('Still there from an earlier review:', open),
  listOf('Fixed since an earlier review:', fixed),
  listOf('Followed through the code and found right:', followed),
].filter(Boolean);
// GitHub refuses a longer text, and the comments with it.
const fits = [];
for (const part of parts) {
  if (fits.join('\n\n').length + part.length < MOST) fits.push(part);
}
if (fits.length < parts.length) fits.push(`${parts.length - fits.length} more parts did not fit.`);

const request = {
  commit_id: head,
  event: 'COMMENT',
  body: fits.join('\n\n'),
  comments: inDiff.map((one) => ({
    path: one.path,
    line: one.line,
    side: 'RIGHT',
    body: textOf(one),
  })),
};

if (process.argv.includes('--print')) console.log(JSON.stringify(request, null, 2));
else console.log((await github(`pulls/${pr}/reviews`, request)).html_url);
