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

const texts = (list) => Array.isArray(list) && list.every((one) => typeof one === 'string');

function reviewOf(text) {
  const one = JSON.parse(text);
  const right =
    typeof one.complete === 'boolean' &&
    typeof one.missing === 'string' &&
    [one.fixed, one.open, one.followed].every(texts) &&
    one.findings.every(
      ({ path, line, severity, problem, example, fix }) =>
        Number.isInteger(line) && severity in LABELS && texts([path, problem, example, fix]),
    );
  if (!right) throw new Error(`Not a review: ${text}`);
  return one;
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

// Code as it is: a fence, or a run of backticks up to the same run in one paragraph.
const CODE =
  /```[\s\S]*?```|(?<!`)(`+)(?:(?!\1(?!`)|\n[ \t]*(?:\n|[-*+>#]|\d+[.)]))[\s\S])+\1(?!`)/;
const CODE_OR_NAME = new RegExp(`${CODE.source}|@(?=\\w)`, 'g');
// Outside code, @objc or @property would call the person with that name.
const quiet = (text) =>
  text
    .replace(/sk-ant-[\w-]+/g, '[removed]')
    .replace(CODE_OR_NAME, (part) => (part === '@' ? '@<!-- -->' : part));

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
const whereOf = ({ path, line }) =>
  shown.has(path)
    ? `\`${path}:${line}\`, where GitHub takes no comment`
    : `\`${path}:${line}\`, not in this diff`;
const body = [
  `Read ${from.slice(0, 7)} to ${head.slice(0, 7)}. ${outcome}`,
  complete ? '' : `**This review is not complete.** ${quiet(missing)}`,
  result === 'failure' && complete ? '**The run failed after this review.**' : '',
  ...outside.map((one) => `${whereOf(one)}\n\n${textOf(one)}`),
  listOf('Still there from an earlier review:', open),
  listOf('Fixed since an earlier review:', fixed),
  listOf('Followed through the code and found right:', followed),
]
  .filter(Boolean)
  .join('\n\n');

const request = {
  commit_id: head,
  event: 'COMMENT',
  // GitHub refuses a longer one, and the comments with it.
  body: body.length > MOST ? `${body.slice(0, MOST)}\n\nThe rest did not fit.` : body,
  comments: inDiff.map((one) => ({
    path: one.path,
    line: one.line,
    side: 'RIGHT',
    body: textOf(one),
  })),
};

if (process.argv.includes('--print')) console.log(JSON.stringify(request, null, 2));
else console.log((await github(`pulls/${pr}/reviews`, request)).html_url);
